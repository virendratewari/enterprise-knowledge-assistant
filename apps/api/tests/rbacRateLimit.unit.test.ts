import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { createRateLimiter } from "../src/middleware/rateLimit.js";
import {
  canWriteContent,
  isAdmin,
  requireContentWritePermission,
  requireRoles,
} from "../src/middleware/rbac.js";
import { createAuditService } from "../src/modules/audit/audit.service.js";
import { ForbiddenError } from "../src/shared/errors.js";

describe("RBAC helpers & middleware", () => {
  it("enforces role hierarchy accurately", async () => {
    expect(isAdmin({ roles: ["ADMIN"] })).toBe(true);
    expect(isAdmin({ roles: ["MEMBER"] })).toBe(false);

    expect(canWriteContent({ roles: ["ADMIN"] })).toBe(true);
    expect(canWriteContent({ roles: ["MEMBER"] })).toBe(true);
    expect(canWriteContent({ roles: ["VIEWER"] })).toBe(false);
    expect(canWriteContent({ roles: [] })).toBe(true);

    const runMiddleware = (mw: express.RequestHandler, roles: string[]) => {
      const res = {
        locals: {
          authContext: {
            userId: "11111111-1111-4111-8111-111111111111",
            organizationId: "22222222-2222-4222-8222-222222222222",
            roles,
          },
        },
      };
      let nextErr: unknown;
      mw({} as never, res as never, (err?: unknown) => {
        nextErr = err;
      });
      return nextErr;
    };

    expect(runMiddleware(requireRoles("ADMIN"), ["ADMIN"])).toBeUndefined();
    expect(runMiddleware(requireRoles("ADMIN"), ["MEMBER"])).toBeInstanceOf(ForbiddenError);
    expect(runMiddleware(requireRoles("ADMIN"), [])).toBeInstanceOf(ForbiddenError);
    expect(runMiddleware(requireContentWritePermission, ["VIEWER"])).toBeInstanceOf(ForbiddenError);
    expect(runMiddleware(requireContentWritePermission, ["MEMBER"])).toBeUndefined();
  });
});

describe("Rate limiting & Helmet security headers", () => {
  it("applies security headers and throttles bursts above configured maxRequests", async () => {
    const app = createApp({
      environment: "test",
      corsOrigin: "http://localhost:5173",
      checkDatabase: async () => ({ status: "up", latencyMs: 1 }),
      checkOllama: async () => ({ status: "up", latencyMs: 1 }),
      rateLimit: {
        windowMs: 60_000,
        maxApiRequests: 3,
        maxAuthRequests: 2,
      },
    });

    // /api/health skips global limiter and exposes hardened security headers
    for (let i = 0; i < 4; i += 1) {
      const h = await request(app).get("/api/health");
      expect(h.status).toBe(200);
      expect(h.headers["x-powered-by"]).toBeUndefined();
      expect(h.headers["x-frame-options"]).toBe("DENY");
      expect(h.headers["x-content-type-options"]).toBe("nosniff");
      expect(h.headers["referrer-policy"]).toBe("no-referrer");
    }

    // Separate standalone rate limiter test verifies 429 + Retry-After behavior
    const miniApp = express();
    miniApp.use(
      "/limited",
      createRateLimiter({
        windowMs: 60_000,
        maxRequests: 2,
        keyPrefix: "test-limiter",
        keyGenerator: () => "same-client",
      }),
      (_req, res) => {
        res.status(200).json({ ok: true });
      },
    );
    miniApp.use(
      (
        err: { statusCode?: number; code?: string },
        _req: express.Request,
        res: express.Response,
        _next: express.NextFunction,
      ) => {
        res.status(err.statusCode ?? 500).json({ code: err.code ?? "ERR" });
      },
    );

    const r1 = await request(miniApp).get("/limited");
    expect(r1.status).toBe(200);
    expect(r1.headers["x-ratelimit-remaining"]).toBe("1");

    const r2 = await request(miniApp).get("/limited");
    expect(r2.status).toBe(200);
    expect(r2.headers["x-ratelimit-remaining"]).toBe("0");

    const r3 = await request(miniApp).get("/limited");
    expect(r3.status).toBe(429);
    expect(r3.headers["retry-after"]).toBeTruthy();
    expect(r3.body.code).toBe("RATE_LIMIT_EXCEEDED");
  });
});

describe("Audit service sanitization", () => {
  it("strips sensitive credential fields before storing audit metadata", async () => {
    const record = vi.fn(async () => ({}) as never);
    const auditService = createAuditService({
      record,
      listForOrganization: vi.fn(async () => []),
    });

    await auditService.recordEvent({
      organizationId: "org-1",
      userId: "user-1",
      action: "AUTH_LOGIN",
      resourceType: "user",
      resourceId: "user-1",
      metadata: {
        email: "alice@example.test",
        password: "should-be-stripped",
        accessToken: "secret-jwt",
        roles: ["ADMIN"],
      },
    });

    expect(record).toHaveBeenCalledTimes(1);
    const saved = record.mock.calls[0]?.[0] as unknown as { metadata: Record<string, unknown> };
    expect(saved.metadata).toEqual({
      email: "alice@example.test",
      roles: ["ADMIN"],
    });
  });
});
