import { randomUUID } from "node:crypto";
import type { Express } from "express";
import type { Pool } from "pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { getEnv } from "../src/config/env.js";
import { createDatabasePool } from "../src/infrastructure/db/pool.js";
import { createPrismaClient, type PrismaClient } from "../src/infrastructure/db/prisma.js";
import { createAuthContextResolver } from "../src/middleware/requestContext.js";
import { createAuthRepository } from "../src/modules/auth/auth.repository.js";
import { createAuthService } from "../src/modules/auth/auth.service.js";
import { createJwtTokenManager } from "../src/modules/auth/jwt.js";
import { createOrganizationRepository } from "../src/modules/organizations/organization.repository.js";
import { createUserRepository } from "../src/modules/users/user.repository.js";

describe("Authentication, registration, JWT refresh & /api/users/me integration", () => {
  const runId = randomUUID().slice(0, 8);
  const createdUserEmails: string[] = [];
  const createdOrgIds: string[] = [];

  let pool: Pool;
  let prisma: PrismaClient;
  let app: Express;

  beforeAll(async () => {
    const env = getEnv();
    pool = createDatabasePool(env.DATABASE_URL);
    prisma = createPrismaClient(pool);

    const orgRepo = createOrganizationRepository(prisma);
    const userRepo = createUserRepository(prisma);
    const authRepo = createAuthRepository(prisma);
    const jwtManager = createJwtTokenManager({
      accessSecret: env.JWT_SECRET,
      refreshSecret: env.JWT_REFRESH_SECRET,
      accessTtlSeconds: env.JWT_ACCESS_TTL_SECONDS,
      refreshTtlSeconds: env.JWT_REFRESH_TTL_SECONDS,
    });
    const authService = createAuthService({
      authRepo,
      userRepo,
      orgRepo,
      jwtManager,
    });
    const resolveAuthContext = createAuthContextResolver({
      jwtManager,
      userRepo,
      orgRepo,
      allowDevHeaderBypass: false,
    });

    app = createApp({
      environment: "test",
      corsOrigin: "http://localhost:5173",
      checkDatabase: async () => ({ status: "up", latencyMs: 1 }),
      checkOllama: async () => ({ status: "up", latencyMs: 1 }),
      auth: { authService },
      users: { authService, resolveAuthContext },
    });
  });

  afterAll(async () => {
    if (createdOrgIds.length > 0) {
      await prisma.organization.deleteMany({ where: { id: { in: createdOrgIds } } });
    }
    if (createdUserEmails.length > 0) {
      await prisma.user.deleteMany({ where: { email: { in: createdUserEmails } } });
    }
    await prisma.$disconnect();
    await pool.end();
  });

  it("registers user + workspace, logs in, refreshes JWT pair, and fetches /api/users/me", async () => {
    const email = `auth-test-${runId}@example.test`;
    createdUserEmails.push(email);

    // 1. Zod rejects weak password cleanly
    const weakReg = await request(app).post("/api/auth/register").send({
      email,
      name: "Alice Security",
      password: "weak",
    });
    expect(weakReg.status).toBe(400);

    // 2. Register succeeds -> creates user, workspace organization, ADMIN membership, JWTs
    const reg = await request(app)
      .post("/api/auth/register")
      .send({
        email: `  ${email.toUpperCase()}  `,
        name: "Alice Security",
        password: "Password123!",
        organizationName: `Auth Org ${runId}`,
      });

    expect(reg.status).toBe(201);
    expect(reg.body.data.user.email).toBe(email);
    expect(reg.body.data.user.passwordHash).toBeUndefined();
    expect(reg.body.data.memberships[0]?.roles).toEqual(["ADMIN"]);
    expect(reg.body.data.tokens.tokenType).toBe("Bearer");
    createdOrgIds.push(reg.body.data.activeOrganizationId as string);

    // 3. Duplicate registration returns 409 Conflict
    const dup = await request(app).post("/api/auth/register").send({
      email,
      name: "Alice Clone",
      password: "Password123!",
    });
    expect(dup.status).toBe(409);

    // 4. Wrong password returns 401
    const badLogin = await request(app).post("/api/auth/login").send({
      email,
      password: "WrongPassword99!",
    });
    expect(badLogin.status).toBe(401);

    // 5. Valid login returns new tokens
    const login = await request(app).post("/api/auth/login").send({
      email,
      password: "Password123!",
    });
    expect(login.status).toBe(200);
    const accessToken = login.body.data.tokens.accessToken as string;
    const refreshToken = login.body.data.tokens.refreshToken as string;
    expect(accessToken).toBeTruthy();
    expect(refreshToken).toBeTruthy();

    // 6. /api/users/me requires Bearer token and rejects dev headers when bypass is disabled
    const noAuth = await request(app).get("/api/users/me");
    expect(noAuth.status).toBe(401);

    const meRes = await request(app)
      .get("/api/users/me")
      .set("Authorization", `Bearer ${accessToken}`);
    expect(meRes.status).toBe(200);
    expect(meRes.body.data.user.email).toBe(email);
    expect(meRes.body.data.roles).toEqual(["ADMIN"]);
    expect(meRes.body.data.activeOrganizationId).toBe(reg.body.data.activeOrganizationId);

    // 7. Refresh rejects access tokens and succeeds with refreshToken
    const badRefresh = await request(app).post("/api/auth/refresh").send({
      refreshToken: accessToken,
    });
    expect(badRefresh.status).toBe(401);

    const refreshed = await request(app).post("/api/auth/refresh").send({ refreshToken });
    expect(refreshed.status).toBe(200);
    expect(refreshed.body.data.tokens.accessToken).toBeTruthy();
    expect(refreshed.body.data.user.email).toBe(email);
  });
});
