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

interface SearchResultItem {
  chunkId: string;
  documentId: string;
  documentTitle: string;
  similarity: number;
  keywordScore?: number;
  hybridScore?: number;
  matchedBy?: Array<"vector" | "keyword">;
}

describe("Hybrid retrieval, full-text GIN search, HNSW tuning & evaluation", () => {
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

  let pgvectorErrorDocId: string;
  let billingRetryDocId: string;
  let ptoDocId: string;
  let deploymentDocId: string;
  let restrictedComplianceDocId: string;

  beforeAll(async () => {
    const env = getEnv();
    tempUploadDir = await mkdtemp(path.join(os.tmpdir(), "eka-hybrid-ret-"));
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
      name: `Hybrid Org A ${runId}`,
      slug: `hybrid-org-a-${runId}`,
    });
    const orgB = await orgRepo.createOrganization({
      name: `Hybrid Org B ${runId}`,
      slug: `hybrid-org-b-${runId}`,
    });
    orgAId = orgA.id;
    orgBId = orgB.id;

    const alice = await userRepo.createUser({
      email: `alice-hyb-${runId}@example.test`,
      name: "Alice Hybrid",
      passwordHash: "test_hash",
    });
    const bob = await userRepo.createUser({
      email: `bob-hyb-${runId}@example.test`,
      name: "Bob Hybrid",
      passwordHash: "test_hash",
    });
    const outsider = await userRepo.createUser({
      email: `outsider-hyb-${runId}@example.test`,
      name: "Outsider Hybrid",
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

    pgvectorErrorDocId = await uploadAndIngest(
      aliceId,
      orgAId,
      "Vector Ingestion Troubleshooting",
      "vector-troubleshooting.txt",
      "If ingestion aborts with error code ERR_PGVECTOR_768_MISMATCH, verify that OLLAMA_EMBED_MODEL produces 768 dimensions matching vector(768) in PostgreSQL.",
    );

    billingRetryDocId = await uploadAndIngest(
      aliceId,
      orgAId,
      "Billing Webhook Retry Policy",
      "billing-webhooks.txt",
      "Stripe invoice webhook deliveries retry with exponential backoff up to 72 hours. Inspect dead-letter events marked DLQ-INV-900 in the billing console.",
    );

    ptoDocId = await uploadAndIngest(
      aliceId,
      orgAId,
      "Annual Leave & Holiday Policy",
      "annual-leave.txt",
      "Full-time staff accrue 20 days of paid vacation annually plus 10 regional public holidays. Unused vacation carries over up to 5 days into Q1.",
    );

    deploymentDocId = await uploadAndIngest(
      aliceId,
      orgAId,
      "Blue-Green Production Deployment Runbook",
      "deployment-runbook.txt",
      "Before shifting production load balancer traffic to the green pool, run smoke probes against /api/health and verify database migration checksums.",
    );

    restrictedComplianceDocId = await uploadAndIngest(
      aliceId,
      orgAId,
      "Restricted SOC2 Audit Controls",
      "soc2-controls.txt",
      "Control identifier SOC2-CTRL-42 requires quarterly privileged access reviews and immutable encryption key rotation evidence stored in Vault.",
      true,
    );

    // Same exact error code in Org B to prove cross-tenant isolation in keyword and hybrid modes
    await uploadAndIngest(
      outsiderId,
      orgBId,
      "Org B Vector Notes",
      "org-b-vector.txt",
      "Org B internal note mentioning ERR_PGVECTOR_768_MISMATCH and SOC2-CTRL-42.",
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

  it("finds exact technical codes reliably in keyword and hybrid modes while blocking cross-tenant docs", async () => {
    const keywordResp = await request(app)
      .post("/api/retrieval/search")
      .set("x-user-id", bobId)
      .set("x-organization-id", orgAId)
      .send({
        query: "ERR_PGVECTOR_768_MISMATCH",
        mode: "keyword",
        topK: 5,
      });

    expect(keywordResp.status).toBe(200);
    expect(keywordResp.body.data.mode).toBe("keyword");
    const keywordResults = keywordResp.body.data.results as SearchResultItem[];
    expect(keywordResults.length).toBe(1);
    expect(keywordResults[0]?.documentId).toBe(pgvectorErrorDocId);
    expect(keywordResults[0]?.matchedBy).toEqual(["keyword"]);
    expect(keywordResults[0]?.keywordScore).toBeGreaterThan(0);

    const hybridResp = await request(app)
      .post("/api/retrieval/search")
      .set("x-user-id", bobId)
      .set("x-organization-id", orgAId)
      .send({
        query: "ERR_PGVECTOR_768_MISMATCH",
        mode: "hybrid",
        topK: 5,
      });

    expect(hybridResp.status).toBe(200);
    expect(hybridResp.body.data.mode).toBe("hybrid");
    const hybridResults = hybridResp.body.data.results as SearchResultItem[];
    expect(hybridResults.length).toBeGreaterThanOrEqual(1);
    expect(hybridResults[0]?.documentId).toBe(pgvectorErrorDocId);
    expect(hybridResults[0]?.matchedBy).toContain("keyword");
    expect(hybridResults[0]?.hybridScore).toBeGreaterThan(0);
    expect(hybridResults.some((item) => item.documentTitle === "Org B Vector Notes")).toBe(false);
  });

  it("enforces restricted document permissions across keyword and hybrid modes", async () => {
    for (const mode of ["keyword", "hybrid"] as const) {
      const denied = await request(app)
        .post("/api/retrieval/search")
        .set("x-user-id", bobId)
        .set("x-organization-id", orgAId)
        .send({
          query: "SOC2-CTRL-42",
          mode,
          topK: 5,
        });

      expect(denied.status).toBe(200);
      const idsDenied = (denied.body.data.results as SearchResultItem[]).map((r) => r.documentId);
      expect(idsDenied).not.toContain(restrictedComplianceDocId);
    }

    const docRepo = createDocumentRepository(prisma);
    await docRepo.grantPermission({
      documentId: restrictedComplianceDocId,
      organizationId: orgAId,
      userId: bobId,
      accessLevel: "READ",
    });

    for (const mode of ["keyword", "hybrid"] as const) {
      const granted = await request(app)
        .post("/api/retrieval/search")
        .set("x-user-id", bobId)
        .set("x-organization-id", orgAId)
        .send({
          query: "SOC2-CTRL-42",
          mode,
          topK: 5,
        });

      expect(granted.status).toBe(200);
      const grantedResults = granted.body.data.results as SearchResultItem[];
      expect(grantedResults[0]?.documentId).toBe(restrictedComplianceDocId);
    }
  });

  it("achieves high Recall@3 and MRR across semantic paraphrases and exact identifiers in hybrid mode", async () => {
    const evaluationSet = [
      {
        query: "How many paid time off days do employees get per year?",
        expectedDocumentId: ptoDocId,
      },
      {
        query: "Steps before switching traffic in a zero-downtime rollout",
        expectedDocumentId: deploymentDocId,
      },
      {
        query: "Troubleshooting ERR_PGVECTOR_768_MISMATCH dimension error",
        expectedDocumentId: pgvectorErrorDocId,
      },
      {
        query: "DLQ-INV-900 dead letter retry schedule",
        expectedDocumentId: billingRetryDocId,
      },
    ];

    let recallHits = 0;
    let reciprocalRankSum = 0;

    for (const testCase of evaluationSet) {
      const res = await request(app)
        .post("/api/retrieval/search")
        .set("x-user-id", aliceId)
        .set("x-organization-id", orgAId)
        .send({
          query: testCase.query,
          mode: "hybrid",
          topK: 3,
        });

      expect(res.status).toBe(200);
      const docIds = (res.body.data.results as SearchResultItem[]).map((r) => r.documentId);
      const rankIndex = docIds.indexOf(testCase.expectedDocumentId);
      if (rankIndex !== -1) {
        recallHits += 1;
        reciprocalRankSum += 1 / (rankIndex + 1);
      }
    }

    const recallAt3 = recallHits / evaluationSet.length;
    const mrr = reciprocalRankSum / evaluationSet.length;

    expect(recallAt3).toBe(1);
    expect(mrr).toBeGreaterThanOrEqual(0.8);
  });

  it("confirms GIN FTS index, HNSW vector index, and SET LOCAL hnsw.ef_search execution", async () => {
    const indexes = await pool.query<{ indexname: string; indexdef: string }>(
      `SELECT indexname, indexdef
       FROM pg_indexes
       WHERE tablename = 'document_chunks'`,
    );

    const indexNames = indexes.rows.map((row) => row.indexname);
    expect(indexNames).toContain("document_chunks_embedding_hnsw_idx");
    expect(indexNames).toContain("document_chunks_content_fts_gin_idx");

    const ginIndex = indexes.rows.find(
      (row) => row.indexname === "document_chunks_content_fts_gin_idx",
    );
    expect(ginIndex?.indexdef.toLowerCase()).toContain("using gin");

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL hnsw.ef_search = 64");
      const efSearchSetting = await client.query<{ hnsw_ef_search: string }>(
        "SELECT current_setting('hnsw.ef_search') AS hnsw_ef_search",
      );
      expect(efSearchSetting.rows[0]?.hnsw_ef_search).toBe("64");

      const ftsExplain = await client.query<{ "QUERY PLAN": string }>(
        `EXPLAIN SELECT id
         FROM document_chunks
         WHERE organization_id = $1
           AND to_tsvector('english', content) @@ websearch_to_tsquery('english', $2)`,
        [orgAId, "ERR_PGVECTOR_768_MISMATCH"],
      );
      expect(ftsExplain.rows.length).toBeGreaterThan(0);
      await client.query("COMMIT");
    } finally {
      client.release();
    }
  });
});
