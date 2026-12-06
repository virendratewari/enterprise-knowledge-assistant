import { describe, expect, it, vi } from "vitest";
import { parseEnv } from "../src/config/env.js";
import { createAuthContextResolver } from "../src/middleware/requestContext.js";
import { createJwtTokenManager } from "../src/modules/auth/jwt.js";
import { hashPassword, verifyPassword } from "../src/modules/auth/password.js";
import { ForbiddenError, UnauthorizedError } from "../src/shared/errors.js";

describe("password hashing (scrypt)", () => {
  it("generates unique salted scrypt hashes and verifies passwords in constant time", async () => {
    const hash1 = await hashPassword("Str0ngPass!99");
    const hash2 = await hashPassword("Str0ngPass!99");

    expect(hash1).not.toBe(hash2);
    expect(hash1.startsWith("scrypt$")).toBe(true);
    expect(await verifyPassword("Str0ngPass!99", hash1)).toBe(true);
    expect(await verifyPassword("WrongPass!99", hash1)).toBe(false);
    expect(await verifyPassword("Str0ngPass!99", "not-a-valid-hash")).toBe(false);
    expect(await verifyPassword("Str0ngPass!99", "DEV_SEED_PLACEHOLDER_HASH")).toBe(false);
  });
});

describe("JWT token manager (HS256)", () => {
  const manager = createJwtTokenManager({
    accessSecret: "unit_test_access_secret_minimum_32_characters",
    refreshSecret: "unit_test_refresh_secret_minimum_32_characters",
    accessTtlSeconds: 900,
    refreshTtlSeconds: 604800,
  });

  it("signs and verifies access & refresh tokens while preventing token type confusion", () => {
    const now = 1_700_000_000;
    const pair = manager.signUserTokenPair(
      {
        userId: "11111111-1111-4111-8111-111111111111",
        organizationId: "22222222-2222-4222-8222-222222222222",
        email: "alice@example.test",
      },
      now,
    );

    const accessClaims = manager.verifyAccessToken(pair.accessToken, now + 10);
    expect(accessClaims.sub).toBe("11111111-1111-4111-8111-111111111111");
    expect(accessClaims.orgId).toBe("22222222-2222-4222-8222-222222222222");
    expect(accessClaims.typ).toBe("access");

    const refreshClaims = manager.verifyRefreshToken(pair.refreshToken, now + 1000);
    expect(refreshClaims.typ).toBe("refresh");

    // Cross-type token use must fail
    expect(() => manager.verifyAccessToken(pair.refreshToken, now + 10)).toThrow(UnauthorizedError);
    expect(() => manager.verifyRefreshToken(pair.accessToken, now + 10)).toThrow(UnauthorizedError);

    // Expired access token must fail
    expect(() => manager.verifyAccessToken(pair.accessToken, now + 901)).toThrow(/expired/i);

    // Tampered token must fail
    const parts = pair.accessToken.split(".");
    const tampered = `${parts[0]}.${parts[1]}.tampered_sig`;
    expect(() => manager.verifyAccessToken(tampered, now + 10)).toThrow(UnauthorizedError);
  });
});

describe("auth environment safety rules", () => {
  it("rejects insecure production JWT secrets and dev header bypass in production", () => {
    expect(() =>
      parseEnv({
        NODE_ENV: "production",
        DATABASE_URL: "postgresql://eka_user:secret@localhost:5432/eka",
        JWT_SECRET: "dev_only_change_me_jwt_secret_minimum_32_chars",
        JWT_REFRESH_SECRET: "prod_refresh_secret_over_32_characters_long",
      }),
    ).toThrow(/JWT_SECRET/);

    expect(() =>
      parseEnv({
        NODE_ENV: "production",
        DATABASE_URL: "postgresql://eka_user:secret@localhost:5432/eka",
        JWT_SECRET: "prod_access_secret_over_32_characters_long_abc",
        JWT_REFRESH_SECRET: "prod_refresh_secret_over_32_characters_long_xyz",
        AUTH_ALLOW_DEV_HEADER_BYPASS: "true",
      }),
    ).toThrow(/AUTH_ALLOW_DEV_HEADER_BYPASS/);
  });
});

describe("createAuthContextResolver middleware", () => {
  const jwtManager = createJwtTokenManager({
    accessSecret: "unit_test_access_secret_minimum_32_characters",
    refreshSecret: "unit_test_refresh_secret_minimum_32_characters",
    accessTtlSeconds: 900,
    refreshTtlSeconds: 604800,
  });

  const userId = "11111111-1111-4111-8111-111111111111";
  const orgId = "22222222-2222-4222-8222-222222222222";
  const otherOrgId = "33333333-3333-4333-8333-333333333333";

  it("authenticates valid Bearer JWT and blocks unauthorized tenant overrides", async () => {
    const pair = jwtManager.signUserTokenPair({
      userId,
      organizationId: orgId,
      email: "alice@example.test",
    });

    const resolver = createAuthContextResolver({
      jwtManager,
      allowDevHeaderBypass: false,
      userRepo: {
        findById: vi.fn(async (id) =>
          id === userId
            ? {
                id: userId,
                email: "alice@example.test",
                name: "Alice",
                isActive: true,
                createdAt: new Date(),
                updatedAt: new Date(),
              }
            : null,
        ),
      },
      orgRepo: {
        getUserMembership: vi.fn(async (_u, o) =>
          o === orgId
            ? {
                id: "mem-1",
                userId,
                organizationId: orgId,
                createdAt: new Date(),
                membershipRoles: [
                  {
                    id: "mr-1",
                    membershipId: "mem-1",
                    roleId: "r-1",
                    assignedAt: new Date(),
                    role: { id: "r-1", name: "ADMIN", description: null, createdAt: new Date() },
                  },
                ],
              }
            : null,
        ),
      },
    });

    const run = async (headers: Record<string, string | undefined>) => {
      const res = { locals: {} } as { locals: Record<string, unknown> };
      let passedErr: unknown;
      await resolver(
        { header: (name: string) => headers[name.toLowerCase()] } as never,
        res as never,
        (err?: unknown) => {
          passedErr = err;
        },
      );
      return { res, passedErr };
    };

    const ok = await run({ authorization: `Bearer ${pair.accessToken}` });
    expect(ok.passedErr).toBeUndefined();
    expect(ok.res.locals["authContext"]).toEqual({
      userId,
      organizationId: orgId,
      roles: ["ADMIN"],
      authMethod: "jwt",
    });

    // Dev headers rejected when allowDevHeaderBypass is false
    const devRejected = await run({ "x-user-id": userId, "x-organization-id": orgId });
    expect(devRejected.passedErr).toBeInstanceOf(UnauthorizedError);

    // Tenant header for unowned org rejected cleanly with 403
    const crossTenant = await run({
      authorization: `Bearer ${pair.accessToken}`,
      "x-organization-id": otherOrgId,
    });
    expect(crossTenant.passedErr).toBeInstanceOf(ForbiddenError);
  });
});
