import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { RagEvalReportDto } from "@eka/shared";
import type { Express } from "express";
import type { Pool } from "pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { getEnv } from "../src/config/env.js";
import { createDatabasePool } from "../src/infrastructure/db/pool.js";
import { createPrismaClient, type PrismaClient } from "../src/infrastructure/db/prisma.js";
import { createOllamaClient } from "../src/infrastructure/ollama/client.js";
import { createLocalFileStorage } from "../src/infrastructure/storage/fileStorage.js";
import { createMembershipContextResolver } from "../src/middleware/requestContext.js";
import { createDocumentRepository } from "../src/modules/documents/document.repository.js";
import { createDocumentService } from "../src/modules/documents/document.service.js";
import { createOllamaEmbeddingProvider } from "../src/modules/embeddings/embedding.service.js";
import { createIngestionService } from "../src/modules/ingestion/ingestion.service.js";
import { createDocumentTextExtractor } from "../src/modules/ingestion/textExtractor.js";
import { createOrganizationRepository } from "../src/modules/organizations/organization.repository.js";
import { createRagService } from "../src/modules/rag/rag.service.js";
import { createChunkVectorRepository } from "../src/modules/retrieval/chunkVector.repository.js";
import { createRetrievalService } from "../src/modules/retrieval/retrieval.service.js";
import { createUserRepository } from "../src/modules/users/user.repository.js";
import { ENTERPRISE_EVAL_CORPUS, ENTERPRISE_EVAL_QUERIES } from "./fixtures/ragEvalDataset.js";

describe("Live RAG Evaluation Harness API integration (pgvector + Ollama)", () => {
  const runId = randomUUID().slice(0, 8);
  const docIdByKey = new Map<string, string>();
  let tempUploadDir: string;
  let pool: Pool;
  let prisma: PrismaClient;
  let app: Express;
  let orgId: string | undefined;
  let userId: string | undefined;

  beforeAll(async () => {
    const env = getEnv();
    tempUploadDir = await mkdtemp(path.join(os.tmpdir(), "eka-eval-int-"));
    pool = createDatabasePool(env.DATABASE_URL);
    prisma = createPrismaClient(pool);

    const orgRepo = createOrganizationRepository(prisma);
    const userRepo = createUserRepository(prisma);
    const documentRepo = createDocumentRepository(prisma);
    const chunkVectorRepo = createChunkVectorRepository(pool, env.OLLAMA_EMBED_DIMENSION);
    const fileStorage = createLocalFileStorage(tempUploadDir);

    const ollamaClient = createOllamaClient({
      baseUrl: env.OLLAMA_BASE_URL,
      embedModel: env.OLLAMA_EMBED_MODEL,
      chatModel: env.OLLAMA_CHAT_MODEL,
      timeoutMs: env.OLLAMA_TIMEOUT_MS,
    });
    const embeddingProvider = createOllamaEmbeddingProvider({
      baseUrl: env.OLLAMA_BASE_URL,
      modelName: env.OLLAMA_EMBED_MODEL,
      expectedDimension: env.OLLAMA_EMBED_DIMENSION,
      timeoutMs: Math.max(env.OLLAMA_TIMEOUT_MS, 20_000),
      batchSize: env.OLLAMA_EMBED_BATCH_SIZE,
      maxRetries: env.OLLAMA_EMBED_MAX_RETRIES,
      retryDelayMs: env.OLLAMA_EMBED_RETRY_DELAY_MS,
    });

    const documentService = createDocumentService(documentRepo, fileStorage, {
      maxUploadBytes: 1024 * 1024,
    });
    const ingestionService = createIngestionService({
      documentRepo,
      chunkVectorRepo,
      fileStorage,
      textExtractor: createDocumentTextExtractor(),
      embeddingProvider,
      config: {
        chunkSize: env.INGESTION_CHUNK_SIZE_CHARS,
        chunkOverlap: env.INGESTION_CHUNK_OVERLAP_CHARS,
        embedBatchSize: env.OLLAMA_EMBED_BATCH_SIZE,
      },
    });
    const retrievalService = createRetrievalService({
      embeddingProvider,
      chunkVectorRepo,
      config: {
        defaultMode: env.RETRIEVAL_DEFAULT_MODE,
        defaultTopK: env.RETRIEVAL_DEFAULT_TOP_K,
        maxTopK: env.RETRIEVAL_MAX_TOP_K,
        defaultMinSimilarity: env.RETRIEVAL_MIN_SIMILARITY,
        hybridVectorWeight: env.RETRIEVAL_HYBRID_VECTOR_WEIGHT,
        hybridKeywordWeight: env.RETRIEVAL_HYBRID_KEYWORD_WEIGHT,
        rrfK: env.RETRIEVAL_RRF_K,
        hnswEfSearch: env.RETRIEVAL_HNSW_EF_SEARCH,
      },
    });
    const ragService = createRagService({
      retrievalService,
      llmProvider: {
        modelName: "eval-deterministic-llm",
        generateChat: async (messages) => ({
          content: `Grounded summary: ${messages[messages.length - 1]?.content.slice(0, 120) ?? ""}`,
          model: "eval-deterministic-llm",
          promptTokens: 80,
          completionTokens: 20,
          totalTokens: 100,
        }),
        async *streamChat() {
          yield { delta: "Grounded ", done: true, model: "eval-deterministic-llm" };
        },
      },
      config: {
        maxContextTokens: env.RAG_MAX_CONTEXT_TOKENS,
        maxHistoryTurns: 4,
        minEvidenceScore: env.RAG_MIN_EVIDENCE_SCORE,
        temperature: 0,
      },
    });

    const resolveAuthContext = createMembershipContextResolver(orgRepo);
    app = createApp({
      environment: "test",
      corsOrigin: "http://localhost:5173",
      checkDatabase: async () => ({ status: "up", latencyMs: 1 }),
      checkOllama: async () => ollamaClient.checkHealth(),
      documents: {
        documentService,
        ingestionService,
        resolveAuthContext,
        maxUploadBytes: 1024 * 1024,
      },
      retrieval: { retrievalService, resolveAuthContext },
      evaluation: { retrievalService, ragService, resolveAuthContext },
    });

    const org = await orgRepo.createOrganization({
      name: `Eval Org ${runId}`,
      slug: `eval-org-${runId}`,
    });
    orgId = org.id;

    const user = await userRepo.createUser({
      email: `eval-${runId}@example.test`,
      name: "Eval Runner",
      passwordHash: "test_hash",
    });
    userId = user.id;
    await orgRepo.ensureMembership(userId, orgId);

    for (const spec of ENTERPRISE_EVAL_CORPUS) {
      const upload = await request(app)
        .post("/api/documents/upload")
        .set("x-user-id", userId)
        .set("x-organization-id", orgId)
        .field("title", spec.title)
        .attach("file", Buffer.from(spec.content, "utf8"), {
          filename: spec.filename,
          contentType: "text/plain",
        });
      expect(upload.status).toBe(201);
      const docId = upload.body.data.document.id as string;

      const ingest = await request(app)
        .post(`/api/documents/${docId}/ingest`)
        .set("x-user-id", userId)
        .set("x-organization-id", orgId);
      expect(ingest.status).toBe(200);
      docIdByKey.set(spec.key, docId);
    }
  }, 60_000);

  afterAll(async () => {
    if (orgId) {
      await prisma.organization.deleteMany({ where: { id: orgId } });
    }
    if (userId) {
      await prisma.user.deleteMany({ where: { id: userId } });
    }
    await prisma.$disconnect();
    await pool.end();
    await rm(tempUploadDir, { recursive: true, force: true });
  });

  it("benchmarks semantic vs hybrid + rerank Recall@3, Precision@3, MRR, latency, and token metrics via /api/evaluation/run", async () => {
    const targetOrgId = orgId!;
    const targetUserId = userId!;
    const cases = ENTERPRISE_EVAL_QUERIES.map((q) => ({
      id: q.id,
      query: q.query,
      expectedDocumentIds: q.expectedDocKeys.map((key) => docIdByKey.get(key)!),
      expectedKeywords: q.expectedKeywords,
    }));

    const hybridRes = await request(app)
      .post("/api/evaluation/run")
      .set("x-user-id", targetUserId)
      .set("x-organization-id", targetOrgId)
      .send({
        mode: "hybrid",
        topK: 3,
        rerank: true,
        includeGeneration: true,
        cases,
      });

    expect(hybridRes.status).toBe(200);
    const report = hybridRes.body.data as RagEvalReportDto;
    expect(report.caseCount).toBe(ENTERPRISE_EVAL_QUERIES.length);
    expect(report.rerank).toBe(true);
    expect(report.recallAtK).toBe(1);
    expect(report.mrr).toBeGreaterThanOrEqual(0.85);
    expect(report.precisionAtK).toBeGreaterThan(0);
    expect(report.latency.p95RetrievalMs).toBeGreaterThanOrEqual(report.latency.avgRetrievalMs);
    expect(report.tokens.totalTokens).toBeGreaterThan(0);
    expect(report.cases.every((c) => typeof c.retrievalMs === "number")).toBe(true);

    // Also confirm semantic retrieval mode evaluates cleanly on the same endpoint
    const semanticRes = await request(app)
      .post("/api/evaluation/run")
      .set("x-user-id", targetUserId)
      .set("x-organization-id", targetOrgId)
      .send({
        mode: "semantic",
        topK: 3,
        rerank: false,
        includeGeneration: false,
        cases,
      });
    expect(semanticRes.status).toBe(200);
    const semReport = semanticRes.body.data as RagEvalReportDto;
    expect(semReport.recallAtK).toBeGreaterThanOrEqual(0.75);

    // Invalid empty cases rejected cleanly
    const invalidRes = await request(app)
      .post("/api/evaluation/run")
      .set("x-user-id", targetUserId)
      .set("x-organization-id", targetOrgId)
      .send({ cases: [] });
    expect(invalidRes.status).toBe(400);
  }, 30_000);
});
