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
import { createOllamaLlmProvider } from "../src/modules/rag/llmProvider.js";
import { createRagService } from "../src/modules/rag/rag.service.js";
import { createChunkVectorRepository } from "../src/modules/retrieval/chunkVector.repository.js";
import { createRetrievalService } from "../src/modules/retrieval/retrieval.service.js";
import { createUserRepository } from "../src/modules/users/user.repository.js";

describe("RAG Q&A API integration (pgvector + Ollama qwen2.5-coder:14b)", () => {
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
  let restrictedVaultDocId: string;

  beforeAll(async () => {
    const env = getEnv();
    tempUploadDir = await mkdtemp(path.join(os.tmpdir(), "eka-rag-api-"));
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
        defaultTopK: 4,
        maxTopK: 20,
        defaultMinSimilarity: 0,
        hybridVectorWeight: 0.7,
        hybridKeywordWeight: 0.3,
        rrfK: 60,
        hnswEfSearch: 64,
      },
    });
    const llmProvider = createOllamaLlmProvider({
      baseUrl: env.OLLAMA_BASE_URL,
      modelName: env.OLLAMA_CHAT_MODEL,
      timeoutMs: Math.max(env.OLLAMA_CHAT_TIMEOUT_MS, 90_000),
      defaultTemperature: 0.1,
    });
    const ragService = createRagService({
      retrievalService,
      llmProvider,
      config: {
        maxContextTokens: 3000,
        maxHistoryTurns: 6,
        minEvidenceScore: 0.15,
        temperature: 0.1,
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
      rag: {
        ragService,
        resolveAuthContext,
      },
    });

    const orgA = await orgRepo.createOrganization({
      name: `RAG Org A ${runId}`,
      slug: `rag-org-a-${runId}`,
    });
    const orgB = await orgRepo.createOrganization({
      name: `RAG Org B ${runId}`,
      slug: `rag-org-b-${runId}`,
    });
    orgAId = orgA.id;
    orgBId = orgB.id;

    const alice = await userRepo.createUser({
      email: `alice-rag-${runId}@example.test`,
      name: "Alice RAG",
      passwordHash: "test_hash",
    });
    const bob = await userRepo.createUser({
      email: `bob-rag-${runId}@example.test`,
      name: "Bob RAG",
      passwordHash: "test_hash",
    });
    const outsider = await userRepo.createUser({
      email: `outsider-rag-${runId}@example.test`,
      name: "Outsider RAG",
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
      "remote-policy.txt",
      "Employees may work remotely up to 3 days per week with manager approval. Core collaboration hours are 10:00 AM to 3:00 PM local time.",
    );

    restrictedVaultDocId = await uploadAndIngest(
      aliceId,
      orgAId,
      "Restricted Vault Rotation Standard",
      "vault-rotation.txt",
      "Control VAULT-ROTATION-99 mandates automated root token rotation every 30 days in production HSM clusters.",
      true,
    );

    await uploadAndIngest(
      outsiderId,
      orgBId,
      "Org B Mars Cafeteria",
      "org-b-mars.txt",
      "Org B Tokyo moonbase cafeteria Wi-Fi passphrase is MOON-BASE-42.",
    );
  }, 60_000);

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

  it("generates a grounded Qwen 2.5 Coder 14B answer with chunk citations", async () => {
    const res = await request(app)
      .post("/api/rag/ask")
      .set("x-user-id", bobId)
      .set("x-organization-id", orgAId)
      .send({
        query: "How many days per week can employees work remotely and what are the core hours?",
        mode: "hybrid",
        topK: 3,
      });

    expect(res.status).toBe(200);
    const data = res.body.data as {
      answer: string;
      insufficientEvidence: boolean;
      model: string;
      citations: Array<{ citationIndex: number; documentId: string; documentTitle: string }>;
      tokenUsage: { promptTokens: number; completionTokens: number; totalTokens: number };
      latencyMs: { retrievalMs: number; generationMs: number; totalMs: number };
    };

    expect(data.insufficientEvidence).toBe(false);
    expect(data.model).toContain("qwen2.5-coder");
    expect(data.answer).toMatch(/3\s*days/i);
    expect(data.citations.length).toBeGreaterThanOrEqual(1);
    expect(data.citations[0]?.citationIndex).toBe(1);
    expect(data.citations[0]?.documentId).toBe(remotePolicyDocId);
    expect(data.citations[0]?.documentTitle).toBe("Remote Work Policy");
    expect(data.tokenUsage.totalTokens).toBeGreaterThan(0);
    expect(data.latencyMs.totalMs).toBeGreaterThanOrEqual(data.latencyMs.generationMs);
  }, 90_000);

  it("blocks unauthorized restricted and cross-tenant facts with insufficientEvidence", async () => {
    const restrictedRes = await request(app)
      .post("/api/rag/ask")
      .set("x-user-id", bobId)
      .set("x-organization-id", orgAId)
      .send({
        query: "VAULT-ROTATION-99",
        mode: "keyword",
        topK: 3,
      });

    expect(restrictedRes.status).toBe(200);
    expect(restrictedRes.body.data.insufficientEvidence).toBe(true);
    expect(restrictedRes.body.data.citations).toEqual([]);

    const crossTenantRes = await request(app)
      .post("/api/rag/ask")
      .set("x-user-id", bobId)
      .set("x-organization-id", orgAId)
      .send({
        query: "Tokyo moonbase cafeteria Wi-Fi passphrase",
        mode: "hybrid",
        minSimilarity: 0.85,
        topK: 3,
      });

    expect(crossTenantRes.status).toBe(200);
    expect(crossTenantRes.body.data.insufficientEvidence).toBe(true);
    expect(crossTenantRes.body.data.answer).not.toContain("MOON-BASE-42");
    expect(
      (crossTenantRes.body.data.citations as Array<{ documentId: string }>).map(
        (c) => c.documentId,
      ),
    ).not.toContain(restrictedVaultDocId);
  }, 90_000);
});
