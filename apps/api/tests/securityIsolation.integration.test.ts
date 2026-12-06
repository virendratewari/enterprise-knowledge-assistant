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
import { DEFAULT_EMBEDDING_DIMENSION } from "../src/infrastructure/db/vector.js";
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
import type { EmbeddingProvider } from "../src/modules/embeddings/embedding.service.js";
import { createIngestionService } from "../src/modules/ingestion/ingestion.service.js";
import { createDocumentTextExtractor } from "../src/modules/ingestion/textExtractor.js";
import { createOrganizationRepository } from "../src/modules/organizations/organization.repository.js";
import { createOrganizationService } from "../src/modules/organizations/organization.service.js";
import { createRagService } from "../src/modules/rag/rag.service.js";
import { createChunkVectorRepository } from "../src/modules/retrieval/chunkVector.repository.js";
import { createRetrievalService } from "../src/modules/retrieval/retrieval.service.js";
import { createUserRepository } from "../src/modules/users/user.repository.js";

function deterministicEmbedding(): number[] {
  const vec = new Array<number>(DEFAULT_EMBEDDING_DIMENSION).fill(0);
  vec[0] = 1;
  return vec;
}

describe("Live Security Isolation: Cross-Tenant Retrieval, Document ACLs & SQL Injection Resistance", () => {
  const runId = randomUUID().slice(0, 8);
  const createdEmails: string[] = [];
  const createdOrgIds: string[] = [];

  let tempUploadDir: string;
  let pool: Pool;
  let prisma: PrismaClient;
  let app: Express;

  beforeAll(async () => {
    const env = getEnv();
    tempUploadDir = await mkdtemp(path.join(os.tmpdir(), "eka-sec-iso-"));
    pool = createDatabasePool(env.DATABASE_URL);
    prisma = createPrismaClient(pool);

    const orgRepo = createOrganizationRepository(prisma);
    const userRepo = createUserRepository(prisma);
    const auditRepo = createAuditRepository(prisma);
    const auditService = createAuditService(auditRepo);
    const authRepo = createAuthRepository(prisma);
    const documentRepo = createDocumentRepository(prisma);
    const chunkVectorRepo = createChunkVectorRepository(pool, DEFAULT_EMBEDDING_DIMENSION);
    const chatRepo = createChatRepository(prisma);
    const fileStorage = createLocalFileStorage(tempUploadDir);

    const deterministicEmbedder: EmbeddingProvider = {
      modelName: "deterministic-sec-test",
      dimension: DEFAULT_EMBEDDING_DIMENSION,
      embedQuery: async () => deterministicEmbedding(),
      embedBatch: async (texts) => texts.map(() => deterministicEmbedding()),
    };

    const ingestionService = createIngestionService({
      documentRepo,
      chunkVectorRepo,
      fileStorage,
      textExtractor: createDocumentTextExtractor(),
      embeddingProvider: deterministicEmbedder,
      config: {
        chunkSize: 1200,
        chunkOverlap: 100,
        embedBatchSize: 16,
      },
    });

    const retrievalService = createRetrievalService({
      chunkVectorRepo,
      embeddingProvider: deterministicEmbedder,
      config: {
        defaultMode: "hybrid",
        defaultTopK: 5,
        maxTopK: 20,
        defaultMinSimilarity: 0,
        hybridVectorWeight: 0.7,
        hybridKeywordWeight: 0.3,
        rrfK: 60,
        hnswEfSearch: 64,
      },
    });

    const ragService = createRagService({
      retrievalService,
      llmProvider: {
        modelName: "mock-llm",
        generateAnswer: async (messages) => ({
          content: `Grounded summary: ${messages[messages.length - 1]?.content.slice(0, 40) ?? ""}`,
          promptTokens: 20,
          completionTokens: 10,
          totalTokens: 30,
        }),
        async *streamAnswer() {
          yield "Grounded ";
        },
      },
      config: {
        maxContextTokens: 2000,
        maxHistoryTurns: 4,
        minEvidenceScore: 0.1,
        temperature: 0,
      },
    });

    const chatService = createChatService({ chatRepo, ragService });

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

    const resolveAuthContext = createAuthContextResolver({
      jwtManager,
      userRepo,
      orgRepo,
      allowDevHeaderBypass: false,
    });

    app = createApp({
      environment: "production",
      corsOrigin: "http://localhost:5173",
      checkDatabase: async () => ({ status: "up", latencyMs: 1 }),
      checkOllama: async () => ({ status: "up", latencyMs: 1 }),
      auth: { authService },
      users: { authService, resolveAuthContext },
      organizations: { organizationService, resolveAuthContext },
      audit: { auditService, resolveAuthContext },
      documents: {
        documentService,
        ingestionService,
        resolveAuthContext,
        maxUploadBytes: 1024 * 1024,
      },
      retrieval: { retrievalService, resolveAuthContext },
      rag: { ragService, resolveAuthContext },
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

  it("isolates cross-organization retrieval/RAG, enforces restricted document ACLs, and resists SQL injection safely", async () => {
    const adminAEmail = `iso-admin-a-${runId}@example.test`;
    const memberAEmail = `iso-member-a-${runId}@example.test`;
    const adminBEmail = `iso-admin-b-${runId}@example.test`;
    createdEmails.push(adminAEmail, memberAEmail, adminBEmail);

    async function register(email: string, name: string, orgName: string) {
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
        token: res.body.data.tokens.accessToken as string,
      };
    }

    const adminA = await register(adminAEmail, "Admin A", `Tenant Alpha ${runId}`);
    const memberA = await register(memberAEmail, "Member A", `Member Temp ${runId}`);
    const adminB = await register(adminBEmail, "Admin B", `Tenant Beta ${runId}`);

    // Add Member A into Tenant Alpha as MEMBER
    const addMemberRes = await request(app)
      .post("/api/organizations/members")
      .set("Authorization", `Bearer ${adminA.token}`)
      .send({ email: memberAEmail, roleNames: ["MEMBER"] });
    expect(addMemberRes.status).toBe(201);

    // Log in Member A scoped to Tenant Alpha
    const memberALoginRes = await request(app).post("/api/auth/login").send({
      email: memberAEmail,
      password: "Password123!",
      organizationId: adminA.orgId,
    });
    expect(memberALoginRes.status).toBe(200);
    const memberAToken = memberALoginRes.body.data.tokens.accessToken as string;

    // 1. Admin A uploads & ingests a PUBLIC org doc + a RESTRICTED doc in Tenant Alpha
    const secretToken = `TOPSECRET_PROJECT_ORION_${runId}`;
    const publicUploadRes = await request(app)
      .post("/api/documents/upload")
      .set("Authorization", `Bearer ${adminA.token}`)
      .field("title", `Alpha Public ${runId}`)
      .field("isRestricted", "false")
      .attach(
        "file",
        Buffer.from(`Alpha public engineering handbook ${secretToken}_PUBLIC.`, "utf8"),
        { filename: "alpha-public.txt", contentType: "text/plain" },
      );
    expect(publicUploadRes.status).toBe(201);
    const publicDocId = publicUploadRes.body.data.document.id as string;

    const publicIngestRes = await request(app)
      .post(`/api/documents/${publicDocId}/ingest`)
      .set("Authorization", `Bearer ${adminA.token}`)
      .send({ force: true });
    expect(publicIngestRes.status).toBe(200);

    const restrictedUploadRes = await request(app)
      .post("/api/documents/upload")
      .set("Authorization", `Bearer ${adminA.token}`)
      .field("title", `Alpha Secret ${runId}`)
      .field("isRestricted", "true")
      .attach(
        "file",
        Buffer.from(
          `Executive M&A dossier ${secretToken}_RESTRICTED only for authorized staff.`,
          "utf8",
        ),
        { filename: "alpha-secret.txt", contentType: "text/plain" },
      );
    expect(restrictedUploadRes.status).toBe(201);
    const restrictedDocId = restrictedUploadRes.body.data.document.id as string;

    const restrictedIngestRes = await request(app)
      .post(`/api/documents/${restrictedDocId}/ingest`)
      .set("Authorization", `Bearer ${adminA.token}`)
      .send({ force: true });
    expect(restrictedIngestRes.status).toBe(200);

    // 2. Cross-tenant isolation: Tenant B receives ZERO chunks across semantic, keyword, and hybrid
    for (const mode of ["semantic", "keyword", "hybrid"] as const) {
      const tenantBSearch = await request(app)
        .post("/api/retrieval/search")
        .set("Authorization", `Bearer ${adminB.token}`)
        .send({ query: secretToken, mode, topK: 10 });
      expect(tenantBSearch.status).toBe(200);
      expect(tenantBSearch.body.data.results).toEqual([]);
    }

    const tenantBRag = await request(app)
      .post("/api/rag/ask")
      .set("Authorization", `Bearer ${adminB.token}`)
      .send({ query: secretToken, mode: "hybrid" });
    expect(tenantBRag.status).toBe(200);
    expect(tenantBRag.body.data.insufficientEvidence).toBe(true);
    expect(tenantBRag.body.data.citations).toEqual([]);

    // Tenant B gets 404 trying to inspect, ingest, or delete Tenant A's document
    expect(
      (
        await request(app)
          .get(`/api/documents/${publicDocId}`)
          .set("Authorization", `Bearer ${adminB.token}`)
      ).status,
    ).toBe(404);
    expect(
      (
        await request(app)
          .get(`/api/documents/${publicDocId}/status`)
          .set("Authorization", `Bearer ${adminB.token}`)
      ).status,
    ).toBe(404);
    expect(
      (
        await request(app)
          .delete(`/api/documents/${publicDocId}`)
          .set("Authorization", `Bearer ${adminB.token}`)
      ).status,
    ).toBe(404);

    // 3. Cross-tenant chat session isolation
    const alphaSessionRes = await request(app)
      .post("/api/chat/sessions")
      .set("Authorization", `Bearer ${adminA.token}`)
      .send({ title: "Alpha Private Chat" });
    expect(alphaSessionRes.status).toBe(201);
    const alphaSessionId = alphaSessionRes.body.data.session.id as string;

    expect(
      (
        await request(app)
          .get(`/api/chat/${alphaSessionId}/messages`)
          .set("Authorization", `Bearer ${adminB.token}`)
      ).status,
    ).toBe(404);
    expect(
      (
        await request(app)
          .delete(`/api/chat/sessions/${alphaSessionId}`)
          .set("Authorization", `Bearer ${adminB.token}`)
      ).status,
    ).toBe(404);

    // 4. Restricted document ACL enforcement within Tenant Alpha
    for (const mode of ["semantic", "keyword", "hybrid"] as const) {
      const memberBeforeSearch = await request(app)
        .post("/api/retrieval/search")
        .set("Authorization", `Bearer ${memberAToken}`)
        .send({ query: `${secretToken}_RESTRICTED`, mode, topK: 10 });
      expect(memberBeforeSearch.status).toBe(200);
      expect(
        memberBeforeSearch.body.data.results.some(
          (r: { documentId: string }) => r.documentId === restrictedDocId,
        ),
      ).toBe(false);
    }

    // Grant READ permission to Member A -> Member A retrieves restricted doc cleanly
    const grantRes = await request(app)
      .post(`/api/documents/${restrictedDocId}/permissions`)
      .set("Authorization", `Bearer ${adminA.token}`)
      .send({ userId: memberA.userId, accessLevel: "READ" });
    expect(grantRes.status).toBe(201);
    const permId = grantRes.body.data.permission.id as string;

    const memberAfterSearch = await request(app)
      .post("/api/retrieval/search")
      .set("Authorization", `Bearer ${memberAToken}`)
      .send({ query: `${secretToken}_RESTRICTED`, mode: "hybrid", topK: 10 });
    expect(memberAfterSearch.status).toBe(200);
    expect(
      memberAfterSearch.body.data.results.some(
        (r: { documentId: string }) => r.documentId === restrictedDocId,
      ),
    ).toBe(true);

    // Revoke permission -> restricted document immediately vanishes again
    const revokeRes = await request(app)
      .delete(`/api/documents/${restrictedDocId}/permissions/${permId}`)
      .set("Authorization", `Bearer ${adminA.token}`);
    expect(revokeRes.status).toBe(200);

    const memberRevokedSearch = await request(app)
      .post("/api/retrieval/search")
      .set("Authorization", `Bearer ${memberAToken}`)
      .send({ query: `${secretToken}_RESTRICTED`, mode: "hybrid", topK: 10 });
    expect(memberRevokedSearch.status).toBe(200);
    expect(
      memberRevokedSearch.body.data.results.some(
        (r: { documentId: string }) => r.documentId === restrictedDocId,
      ),
    ).toBe(false);

    // 5. Parameterized SQL injection resistance on retrieval, RAG, and audit endpoints
    const sqlPayloads = [
      "'; DROP TABLE document_chunks; --",
      "' OR 1=1 --",
      "' UNION SELECT id::text, email, password_hash FROM users --",
    ];
    for (const payload of sqlPayloads) {
      const sqliRetrieval = await request(app)
        .post("/api/retrieval/search")
        .set("Authorization", `Bearer ${adminB.token}`)
        .send({ query: payload, mode: "hybrid", topK: 5 });
      expect(sqliRetrieval.status).toBe(200);
      expect(sqliRetrieval.body.data.results).toEqual([]);

      const sqliAudit = await request(app)
        .get(`/api/audit-logs?action=${encodeURIComponent(payload)}`)
        .set("Authorization", `Bearer ${adminB.token}`);
      expect(sqliAudit.status).toBe(200);
      expect(sqliAudit.body.data.logs).toEqual([]);
    }

    // Verify document_chunks table and Tenant Alpha chunks remain completely intact
    const intactChunks = await prisma.documentChunk.count({
      where: { organizationId: adminA.orgId },
    });
    expect(intactChunks).toBeGreaterThanOrEqual(2);
  });
});
