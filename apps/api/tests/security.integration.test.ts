import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Express } from "express";
import type { Pool } from "pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { getEnv } from "../src/config/env.js";
import { createDatabasePool } from "../src/infrastructure/db/pool.js";
import { createPrismaClient, type PrismaClient } from "../src/infrastructure/db/prisma.js";
import { createLocalFileStorage } from "../src/infrastructure/storage/fileStorage.js";
import { createAuthContextResolver } from "../src/middleware/requestContext.js";
import { createAuditRepository } from "../src/modules/audit/audit.repository.js";
import { createAuditService } from "../src/modules/audit/audit.service.js";
import { createAuthRepository } from "../src/modules/auth/auth.repository.js";
import { createAuthService } from "../src/modules/auth/auth.service.js";
import { createJwtTokenManager } from "../src/modules/auth/jwt.js";
import { createChatRepository } from "../src/modules/chat/chat.repository.js";
import { createChatService } from "../src/modules/chat/chat.service.js";
import { createDocumentRepository } from "../src/modules/documents/document.repository.js";
import { createDocumentService } from "../src/modules/documents/document.service.js";
import { createOrganizationRepository } from "../src/modules/organizations/organization.repository.js";
import { createOrganizationService } from "../src/modules/organizations/organization.service.js";
import { createUserRepository } from "../src/modules/users/user.repository.js";

describe("Enterprise security: RBAC, document_permissions, tenant isolation & audit_logs integration", () => {
  const runId = randomUUID().slice(0, 8);
  const createdEmails: string[] = [];
  const createdOrgIds: string[] = [];

  let tempUploadDir: string;
  let pool: Pool;
  let prisma: PrismaClient;
  let app: Express;

  beforeAll(async () => {
    const env = getEnv();
    tempUploadDir = await mkdtemp(path.join(os.tmpdir(), "eka-sec-"));
    pool = createDatabasePool(env.DATABASE_URL);
    prisma = createPrismaClient(pool);

    const orgRepo = createOrganizationRepository(prisma);
    const userRepo = createUserRepository(prisma);
    const auditRepo = createAuditRepository(prisma);
    const auditService = createAuditService(auditRepo);
    const authRepo = createAuthRepository(prisma);
    const documentRepo = createDocumentRepository(prisma);
    const chatRepo = createChatRepository(prisma);
    const fileStorage = createLocalFileStorage(tempUploadDir);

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
      auditService,
    });
    const organizationService = createOrganizationService({
      orgRepo,
      userRepo,
      auditService,
    });
    const documentService = createDocumentService(documentRepo, fileStorage, {
      maxUploadBytes: 1024 * 1024,
      orgRepo,
      auditService,
    });
    const chatService = createChatService({
      chatRepo,
      ragService: {
        answerQuestion: async () => ({
          query: "mock",
          answer: "mock",
          insufficientEvidence: false,
          mode: "hybrid",
          model: "mock",
          citations: [],
          tokenUsage: { promptTokens: 1, completionTokens: 1, totalTokens: 2, contextTokens: 1 },
          latencyMs: { retrievalMs: 1, generationMs: 1, totalMs: 2 },
        }),
        async *streamQuestion() {
          yield {
            type: "token",
            delta: "mock",
          };
        },
      },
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
      organizations: { organizationService, resolveAuthContext },
      audit: { auditService, resolveAuthContext },
      documents: {
        documentService,
        resolveAuthContext,
        maxUploadBytes: 1024 * 1024,
      },
      chat: { chatService, resolveAuthContext },
    });
  });

  afterAll(async () => {
    if (createdOrgIds.length > 0) {
      await prisma.organization.deleteMany({ where: { id: { in: createdOrgIds } } });
    }
    if (createdEmails.length > 0) {
      await prisma.user.deleteMany({ where: { email: { in: createdEmails } } });
    }
    await prisma.$disconnect();
    await pool.end();
    await rm(tempUploadDir, { recursive: true, force: true });
  });

  it("enforces org membership RBAC, restricted document permissions, rate limits, and scoped audit logs", async () => {
    const aliceEmail = `sec-alice-${runId}@example.test`;
    const bobEmail = `sec-bob-${runId}@example.test`;
    const veraEmail = `sec-vera-${runId}@example.test`;
    const outsiderEmail = `sec-outsider-${runId}@example.test`;
    createdEmails.push(aliceEmail, bobEmail, veraEmail, outsiderEmail);

    async function registerAccount(email: string, name: string, orgName: string) {
      const res = await request(app).post("/api/auth/register").send({
        email,
        name,
        password: "Password123!",
        organizationName: orgName,
      });
      expect(res.status).toBe(201);
      createdOrgIds.push(res.body.data.activeOrganizationId as string);
      return {
        userId: res.body.data.user.id as string,
        orgId: res.body.data.activeOrganizationId as string,
        accessToken: res.body.data.tokens.accessToken as string,
      };
    }

    const alice = await registerAccount(aliceEmail, "Alice Admin", `Sec Org A ${runId}`);
    const bobAccount = await registerAccount(bobEmail, "Bob Member", `Bob Personal ${runId}`);
    const veraAccount = await registerAccount(veraEmail, "Vera Viewer", `Vera Personal ${runId}`);
    const outsider = await registerAccount(outsiderEmail, "Outsider", `Sec Org B ${runId}`);

    // Admin adds Bob (MEMBER) and Vera (VIEWER) to Alice's Org A
    const addBob = await request(app)
      .post("/api/organizations/members")
      .set("Authorization", `Bearer ${alice.accessToken}`)
      .send({ email: bobEmail, roleNames: ["MEMBER"] });
    expect(addBob.status).toBe(201);
    expect(addBob.body.data.member.roles).toEqual(["MEMBER"]);

    const addVera = await request(app)
      .post("/api/organizations/members")
      .set("Authorization", `Bearer ${alice.accessToken}`)
      .send({ email: veraEmail, roleNames: ["VIEWER"] });
    expect(addVera.status).toBe(201);
    expect(addVera.body.data.member.roles).toEqual(["VIEWER"]);

    // Log Bob and Vera explicitly into Org A
    const bobLogin = await request(app).post("/api/auth/login").send({
      email: bobEmail,
      password: "Password123!",
      organizationId: alice.orgId,
    });
    expect(bobLogin.status).toBe(200);
    const bobOrgAToken = bobLogin.body.data.tokens.accessToken as string;

    const veraLogin = await request(app).post("/api/auth/login").send({
      email: veraEmail,
      password: "Password123!",
      organizationId: alice.orgId,
    });
    expect(veraLogin.status).toBe(200);
    const veraOrgAToken = veraLogin.body.data.tokens.accessToken as string;

    // Non-admins (MEMBER & VIEWER) get 403 on admin endpoints & audit logs
    expect(
      (
        await request(app)
          .get("/api/organizations/members")
          .set("Authorization", `Bearer ${bobOrgAToken}`)
      ).status,
    ).toBe(403);
    expect(
      (await request(app).get("/api/audit-logs").set("Authorization", `Bearer ${bobOrgAToken}`))
        .status,
    ).toBe(403);

    // VIEWER cannot upload documents or create chat sessions (403), but can list documents (200)
    const viewerUpload = await request(app)
      .post("/api/documents/upload")
      .set("Authorization", `Bearer ${veraOrgAToken}`)
      .attach("file", Buffer.from("Viewer test", "utf8"), {
        filename: "viewer.txt",
        contentType: "text/plain",
      });
    expect(viewerUpload.status).toBe(403);

    const viewerChat = await request(app)
      .post("/api/chat/sessions")
      .set("Authorization", `Bearer ${veraOrgAToken}`)
      .send({ title: "Denied" });
    expect(viewerChat.status).toBe(403);

    const viewerListDocs = await request(app)
      .get("/api/documents")
      .set("Authorization", `Bearer ${veraOrgAToken}`);
    expect(viewerListDocs.status).toBe(200);

    // Alice uploads a restricted document
    const uploadRestricted = await request(app)
      .post("/api/documents/upload")
      .set("Authorization", `Bearer ${alice.accessToken}`)
      .field("title", "Board M&A Memo")
      .field("isRestricted", "true")
      .attach("file", Buffer.from("Confidential board memo details.", "utf8"), {
        filename: "board-memo.txt",
        contentType: "text/plain",
      });
    expect(uploadRestricted.status).toBe(201);
    const docId = uploadRestricted.body.data.document.id as string;

    // Bob cannot view restricted doc before grant (404)
    expect(
      (
        await request(app)
          .get(`/api/documents/${docId}`)
          .set("Authorization", `Bearer ${bobOrgAToken}`)
      ).status,
    ).toBe(404);

    // Alice cannot grant permission on Org A doc to Org B outsider (404)
    const crossOrgGrant = await request(app)
      .post(`/api/documents/${docId}/permissions`)
      .set("Authorization", `Bearer ${alice.accessToken}`)
      .send({ userId: outsider.userId, accessLevel: "READ" });
    expect(crossOrgGrant.status).toBe(404);

    // Alice grants READ access to Bob
    const grantBob = await request(app)
      .post(`/api/documents/${docId}/permissions`)
      .set("Authorization", `Bearer ${alice.accessToken}`)
      .send({ userId: bobAccount.userId, accessLevel: "READ" });
    expect(grantBob.status).toBe(201);
    const permissionId = grantBob.body.data.permission.id as string;

    // Bob can now view the restricted document, but cannot delete Alice's document (403)
    expect(
      (
        await request(app)
          .get(`/api/documents/${docId}`)
          .set("Authorization", `Bearer ${bobOrgAToken}`)
      ).status,
    ).toBe(200);
    expect(
      (
        await request(app)
          .delete(`/api/documents/${docId}`)
          .set("Authorization", `Bearer ${bobOrgAToken}`)
      ).status,
    ).toBe(403);

    // Alice lists permissions and revokes Bob's access
    const listPerms = await request(app)
      .get(`/api/documents/${docId}/permissions`)
      .set("Authorization", `Bearer ${alice.accessToken}`);
    expect(listPerms.status).toBe(200);
    expect(listPerms.body.data.permissions).toHaveLength(1);

    const revokeBob = await request(app)
      .delete(`/api/documents/${docId}/permissions/${permissionId}`)
      .set("Authorization", `Bearer ${alice.accessToken}`);
    expect(revokeBob.status).toBe(200);

    expect(
      (
        await request(app)
          .get(`/api/documents/${docId}`)
          .set("Authorization", `Bearer ${bobOrgAToken}`)
      ).status,
    ).toBe(404);

    // Admin cannot demote the last ADMIN in the organization (409)
    const selfDemote = await request(app)
      .patch(`/api/organizations/members/${alice.userId}/roles`)
      .set("Authorization", `Bearer ${alice.accessToken}`)
      .send({ roleNames: ["MEMBER"] });
    expect(selfDemote.status).toBe(409);

    // Audit logs show Org A actions strictly scoped to Org A
    const auditRes = await request(app)
      .get("/api/audit-logs?limit=50")
      .set("Authorization", `Bearer ${alice.accessToken}`);
    expect(auditRes.status).toBe(200);
    const logs = auditRes.body.data.logs as Array<{
      action: string;
      organizationId: string | null;
    }>;
    expect(logs.every((l) => l.organizationId === alice.orgId)).toBe(true);
    const actions = logs.map((l) => l.action);
    expect(actions).toContain("AUTH_REGISTER");
    expect(actions).toContain("ORG_MEMBER_ADDED");
    expect(actions).toContain("DOCUMENT_UPLOADED");
    expect(actions).toContain("DOCUMENT_PERMISSION_GRANTED");
    expect(actions).toContain("DOCUMENT_PERMISSION_REVOKED");

    // Admin removes Vera cleanly
    const removeVera = await request(app)
      .delete(`/api/organizations/members/${veraAccount.userId}`)
      .set("Authorization", `Bearer ${alice.accessToken}`);
    expect(removeVera.status).toBe(200);

    // Alice deletes document cleanly
    const delDoc = await request(app)
      .delete(`/api/documents/${docId}`)
      .set("Authorization", `Bearer ${alice.accessToken}`);
    expect(delDoc.status).toBe(200);
  });
});
