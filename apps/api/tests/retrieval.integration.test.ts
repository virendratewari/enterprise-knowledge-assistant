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
import { createMembershipContextResolver } from "../src/middleware/requestContext.js";
import { createDocumentRepository } from "../src/modules/documents/document.repository.js";
import { createDocumentService } from "../src/modules/documents/document.service.js";
import { createOllamaEmbeddingProvider } from "../src/modules/embeddings/embedding.service.js";
import { createIngestionService } from "../src/modules/ingestion/ingestion.service.js";
import { createDocumentTextExtractor } from "../src/modules/ingestion/textExtractor.js";
import { createOrganizationRepository } from "../src/modules/organizations/organization.repository.js";
import { createChunkVectorRepository } from "../src/modules/retrieval/chunkVector.repository.js";
import { createRetrievalService } from "../src/modules/retrieval/retrieval.service.js";
import { createUserRepository } from "../src/modules/users/user.repository.js";

describe("Semantic retrieval API integration (pgvector + Ollama)", () => {
  const runId = randomUUID().slice(0, 8);
  let tempUploadDir: string;
  let pool: Pool;
  let prisma: PrismaClient;
  let app: Express;

  let orgAId: string;
  let orgBId: string;
  let aliceId: string;
  let bobId: string;
  let outsiderId: string;

  let remotePolicyDocId: string;
  let expenseDocId: string;
  let restrictedIncidentDocId: string;

  beforeAll(async () => {
    const env = getEnv();
    tempUploadDir = await mkdtemp(path.join(os.tmpdir(), "eka-retrieval-api-"));
    pool = createDatabasePool(env.DATABASE_URL);
    prisma = createPrismaClient(pool);

    const orgRepo = createOrganizationRepository(prisma);
    const userRepo = createUserRepository(prisma);
    const documentRepo = createDocumentRepository(prisma);
    const chunkVectorRepo = createChunkVectorRepository(pool, env.OLLAMA_EMBED_DIMENSION);
    const fileStorage = createLocalFileStorage(tempUploadDir);
    const textExtractor = createDocumentTextExtractor();

    const embeddingProvider = createOllamaEmbeddingProvider({
      baseUrl: env.OLLAMA_BASE_URL,
      modelName: env.OLLAMA_EMBED_MODEL,
      expectedDimension: env.OLLAMA_EMBED_DIMENSION,
      timeoutMs: Math.max(env.OLLAMA_TIMEOUT_MS, 20_000),
      batchSize: 8,
      maxRetries: 1,
      retryDelayMs: 250,
    });

    const documentService = createDocumentService(documentRepo, fileStorage, {
      maxUploadBytes: 1024 * 1024,
    });
    const ingestionService = createIngestionService({
      documentRepo,
      chunkVectorRepo,
      fileStorage,
      textExtractor,
      embeddingProvider,
      config: {
        chunkSize: 800,
        chunkOverlap: 100,
        embedBatchSize: 8,
      },
    });
    const retrievalService = createRetrievalService({
      embeddingProvider,
      chunkVectorRepo,
      config: {
        defaultMode: "hybrid",
        defaultTopK: 5,
        maxTopK: 20,
        defaultMinSimilarity: -1,
        hybridVectorWeight: 0.7,
        hybridKeywordWeight: 0.3,
        rrfK: 60,
        hnswEfSearch: 64,
      },
    });
    const resolveAuthContext = createMembershipContextResolver(orgRepo);

    app = createApp({
      environment: "test",
      corsOrigin: "http://localhost:5173",
      checkDatabase: async () => ({ status: "up", latencyMs: 1 }),
      checkOllama: async () => ({ status: "up", latencyMs: 1 }),
      documents: {
        documentService,
        ingestionService,
        resolveAuthContext,
        maxUploadBytes: 1024 * 1024,
      },
      retrieval: {
        retrievalService,
        resolveAuthContext,
      },
    });

    const orgA = await orgRepo.createOrganization({
      name: `Retrieval Org A ${runId}`,
      slug: `retrieval-org-a-${runId}`,
    });
    const orgB = await orgRepo.createOrganization({
      name: `Retrieval Org B ${runId}`,
      slug: `retrieval-org-b-${runId}`,
    });
    orgAId = orgA.id;
    orgBId = orgB.id;

    const alice = await userRepo.createUser({
      email: `alice-ret-${runId}@example.test`,
      name: "Alice Retrieval",
      passwordHash: "test_hash",
    });
    const bob = await userRepo.createUser({
      email: `bob-ret-${runId}@example.test`,
      name: "Bob Retrieval",
      passwordHash: "test_hash",
    });
    const outsider = await userRepo.createUser({
      email: `outsider-ret-${runId}@example.test`,
      name: "Outsider Retrieval",
      passwordHash: "test_hash",
    });
    aliceId = alice.id;
    bobId = bob.id;
    outsiderId = outsider.id;

    await orgRepo.ensureMembership(aliceId, orgAId);
    await orgRepo.ensureMembership(bobId, orgAId);
    await orgRepo.ensureMembership(outsiderId, orgBId);

    async function uploadAndIngest(
      userId: string,
      organizationId: string,
      title: string,
      filename: string,
      content: string,
      isRestricted = false,
    ): Promise<string> {
      const upload = await request(app)
        .post("/api/documents/upload")
        .set("x-user-id", userId)
        .set("x-organization-id", organizationId)
        .field("title", title)
        .field("isRestricted", isRestricted ? "true" : "false")
        .attach("file", Buffer.from(content, "utf8"), {
          filename,
          contentType: "text/plain",
        });
      expect(upload.status).toBe(201);
      const docId = upload.body.data.document.id as string;

      const ingest = await request(app)
        .post(`/api/documents/${docId}/ingest`)
        .set("x-user-id", userId)
        .set("x-organization-id", organizationId);
      expect(ingest.status).toBe(200);
      return docId;
    }

    remotePolicyDocId = await uploadAndIngest(
      aliceId,
      orgAId,
      "Remote Work Policy",
      "remote-work-policy.txt",
      "Employees at Acme Corp may work remotely up to 3 days per week with manager pre-approval. Core collaboration hours are 10:00 AM to 3:00 PM local time.",
    );

    expenseDocId = await uploadAndIngest(
      aliceId,
      orgAId,
      "Travel & Expense Guide",
      "travel-expense.txt",
      "Submit hotel, flight, and meal receipts within 14 business days through the corporate finance portal for reimbursement approval.",
    );

    restrictedIncidentDocId = await uploadAndIngest(
      aliceId,
      orgAId,
      "Restricted Security Incident Runbook",
      "security-incident-runbook.txt",
      "For P1 security breaches or credential leaks, immediately rotate API keys, isolate compromised hosts, and page the Security Incident Commander.",
      true,
    );

    await uploadAndIngest(
      outsiderId,
      orgBId,
      "Org B Confidential Roadmap",
      "org-b-roadmap.txt",
      "Org B employees can work remotely 5 days per week from any timezone.",
    );
  }, 45_000);

  afterAll(async () => {
    const orgIds = [orgAId, orgBId].filter(Boolean);
    const userIds = [aliceId, bobId, outsiderId].filter(Boolean);
    if (orgIds.length > 0) {
      await prisma.organization.deleteMany({ where: { id: { in: orgIds } } });
    }
    if (userIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    }
    await prisma.$disconnect();
    await pool.end();
    await rm(tempUploadDir, { recursive: true, force: true });
  });

  it("retrieves relevant authorized chunks ordered by semantic similarity and enforces tenant + document permissions", async () => {
    // 1. Semantic relevance check for Bob in Org A
    const remoteSearch = await request(app)
      .post("/api/retrieval/search")
      .set("x-user-id", bobId)
      .set("x-organization-id", orgAId)
      .send({
        query: "How many days per week can employees work remotely?",
        topK: 5,
      });

    expect(remoteSearch.status).toBe(200);
    const remoteResults = remoteSearch.body.data.results as Array<{
      documentId: string;
      documentTitle: string;
      documentOriginalName: string;
      similarity: number;
    }>;
    expect(remoteResults.length).toBeGreaterThanOrEqual(2);
    expect(remoteResults[0]?.documentId).toBe(remotePolicyDocId);
    expect(remoteResults[0]?.documentTitle).toBe("Remote Work Policy");
    expect(remoteResults[0]?.documentOriginalName).toBe("remote-work-policy.txt");
    expect(remoteResults.some((r) => r.documentTitle === "Org B Confidential Roadmap")).toBe(false);

    // 2. Restricted document is hidden from Bob before permission grant
    const securityBeforeGrant = await request(app)
      .post("/api/retrieval/search")
      .set("x-user-id", bobId)
      .set("x-organization-id", orgAId)
      .send({
        query: "What should we do for a P1 security breach or credential leak?",
        topK: 5,
      });

    expect(securityBeforeGrant.status).toBe(200);
    const idsBefore = (securityBeforeGrant.body.data.results as Array<{ documentId: string }>).map(
      (r) => r.documentId,
    );
    expect(idsBefore).not.toContain(restrictedIncidentDocId);

    // 3. Grant Bob explicit READ access -> restricted document now ranks #1
    const docRepo = createDocumentRepository(prisma);
    await docRepo.grantPermission({
      documentId: restrictedIncidentDocId,
      organizationId: orgAId,
      userId: bobId,
      accessLevel: "READ",
    });

    const securityAfterGrant = await request(app)
      .post("/api/retrieval/search")
      .set("x-user-id", bobId)
      .set("x-organization-id", orgAId)
      .send({
        query: "What should we do for a P1 security breach or credential leak?",
        topK: 5,
      });

    expect(securityAfterGrant.status).toBe(200);
    const afterResults = securityAfterGrant.body.data.results as Array<{ documentId: string }>;
    expect(afterResults[0]?.documentId).toBe(restrictedIncidentDocId);

    // 4. documentIds filter narrows search strictly to expenseDocId
    const scopedSearch = await request(app)
      .post("/api/retrieval/search")
      .set("x-user-id", bobId)
      .set("x-organization-id", orgAId)
      .send({
        query: "remote work policy",
        documentIds: [expenseDocId],
      });
    expect(scopedSearch.status).toBe(200);
    expect(scopedSearch.body.data.results).toHaveLength(1);
    expect(scopedSearch.body.data.results[0]?.documentId).toBe(expenseDocId);

    // 5. Cross-tenant outsider cannot query Org A and never sees Org A docs in Org B
    const crossTenantRes = await request(app)
      .post("/api/retrieval/search")
      .set("x-user-id", outsiderId)
      .set("x-organization-id", orgAId)
      .send({ query: "remote work" });
    expect(crossTenantRes.status).toBe(403);

    const orgBSearch = await request(app)
      .post("/api/retrieval/search")
      .set("x-user-id", outsiderId)
      .set("x-organization-id", orgBId)
      .send({ query: "P1 security breach remote work" });
    expect(orgBSearch.status).toBe(200);
    const orgBIds = (orgBSearch.body.data.results as Array<{ documentId: string }>).map(
      (r) => r.documentId,
    );
    expect(orgBIds).not.toContain(remotePolicyDocId);
    expect(orgBIds).not.toContain(restrictedIncidentDocId);
  }, 30_000);

  it("validates search payloads cleanly", async () => {
    const emptyRes = await request(app)
      .post("/api/retrieval/search")
      .set("x-user-id", aliceId)
      .set("x-organization-id", orgAId)
      .send({ query: "   " });
    expect(emptyRes.status).toBe(400);

    const badDocIdRes = await request(app)
      .post("/api/retrieval/search")
      .set("x-user-id", aliceId)
      .set("x-organization-id", orgAId)
      .send({ query: "policy", documentIds: ["not-a-uuid"] });
    expect(badDocIdRes.status).toBe(400);
  });
});
