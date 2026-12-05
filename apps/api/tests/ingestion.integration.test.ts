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
import { createMembershipContextResolver } from "../src/middleware/requestContext.js";
import { createDocumentRepository } from "../src/modules/documents/document.repository.js";
import { createDocumentService } from "../src/modules/documents/document.service.js";
import type { EmbeddingProvider } from "../src/modules/embeddings/embedding.service.js";
import { createIngestionService } from "../src/modules/ingestion/ingestion.service.js";
import { createDocumentTextExtractor } from "../src/modules/ingestion/textExtractor.js";
import { createOrganizationRepository } from "../src/modules/organizations/organization.repository.js";
import { createChunkVectorRepository } from "../src/modules/retrieval/chunkVector.repository.js";
import { createUserRepository } from "../src/modules/users/user.repository.js";
import { EmbeddingError } from "../src/shared/errors.js";

function makeDeterministicVector(
  seedIndex: number,
  dimension = DEFAULT_EMBEDDING_DIMENSION,
): number[] {
  const vec = new Array<number>(dimension).fill(0);
  vec[seedIndex % dimension] = 1;
  return vec;
}

describe("Ingestion pipeline API integration", () => {
  const runId = randomUUID().slice(0, 8);
  let tempUploadDir: string;
  let pool: Pool;
  let prisma: PrismaClient;
  let app: Express;
  let orgId: string;
  let userId: string;
  let failSecondBatchOnce = false;
  let embeddedBatchCalls = 0;

  beforeAll(async () => {
    const env = getEnv();
    tempUploadDir = await mkdtemp(path.join(os.tmpdir(), "eka-ingest-api-"));
    pool = createDatabasePool(env.DATABASE_URL);
    prisma = createPrismaClient(pool);

    const orgRepo = createOrganizationRepository(prisma);
    const userRepo = createUserRepository(prisma);
    const documentRepo = createDocumentRepository(prisma);
    const chunkVectorRepo = createChunkVectorRepository(pool, DEFAULT_EMBEDDING_DIMENSION);
    const fileStorage = createLocalFileStorage(tempUploadDir);
    const textExtractor = createDocumentTextExtractor();

    const stubEmbeddingProvider: EmbeddingProvider = {
      modelName: "test-stub-embed",
      dimension: DEFAULT_EMBEDDING_DIMENSION,
      async embedQuery() {
        return makeDeterministicVector(0);
      },
      async embedBatch(texts) {
        embeddedBatchCalls += 1;
        if (failSecondBatchOnce && embeddedBatchCalls === 2) {
          failSecondBatchOnce = false;
          throw new EmbeddingError("Simulated transient Ollama outage on batch 2");
        }
        return texts.map((_, idx) => makeDeterministicVector(idx + embeddedBatchCalls));
      },
    };

    const documentService = createDocumentService(documentRepo, fileStorage, {
      maxUploadBytes: 1024 * 1024,
    });
    const ingestionService = createIngestionService({
      documentRepo,
      chunkVectorRepo,
      fileStorage,
      textExtractor,
      embeddingProvider: stubEmbeddingProvider,
      config: {
        chunkSize: 120,
        chunkOverlap: 20,
        embedBatchSize: 2,
      },
    });

    app = createApp({
      environment: "test",
      corsOrigin: "http://localhost:5173",
      checkDatabase: async () => ({ status: "up", latencyMs: 1 }),
      checkOllama: async () => ({ status: "up", latencyMs: 1 }),
      documents: {
        documentService,
        ingestionService,
        resolveAuthContext: createMembershipContextResolver(orgRepo),
        maxUploadBytes: 1024 * 1024,
      },
    });

    const org = await orgRepo.createOrganization({
      name: `Ingest Org ${runId}`,
      slug: `ingest-org-${runId}`,
    });
    orgId = org.id;

    const user = await userRepo.createUser({
      email: `ingest-${runId}@example.test`,
      name: "Ingest Tester",
      passwordHash: "test_hash",
    });
    userId = user.id;

    await orgRepo.ensureMembership(userId, orgId);
  });

  afterAll(async () => {
    const orgIds = [orgId].filter(Boolean);
    const userIds = [userId].filter(Boolean);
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

  it("extracts, chunks, embeds, persists vectors, and keeps repeated ingestion idempotent", async () => {
    embeddedBatchCalls = 0;
    const content = [
      "Section 1: Overview. Enterprise Knowledge Assistant uses PostgreSQL 17 with pgvector.",
      "Section 2: Chunking splits normalized documents with configurable overlap and metadata.",
      "Section 3: Repeated ingestion checks status to avoid duplicate chunks or jobs.",
    ].join("\n\n");

    const uploadRes = await request(app)
      .post("/api/documents/upload")
      .set("x-user-id", userId)
      .set("x-organization-id", orgId)
      .field("title", "Ingestion Guide")
      .attach("file", Buffer.from(content, "utf8"), {
        filename: "ingestion-guide.txt",
        contentType: "text/plain",
      });

    expect(uploadRes.status).toBe(201);
    const documentId = uploadRes.body.data.document.id as string;

    const firstIngest = await request(app)
      .post(`/api/documents/${documentId}/ingest`)
      .set("x-user-id", userId)
      .set("x-organization-id", orgId);

    expect(firstIngest.status).toBe(200);
    expect(firstIngest.body.data).toMatchObject({
      documentId,
      status: "READY",
      skipped: false,
      errorMessage: null,
    });
    const chunkCount = firstIngest.body.data.chunkCount as number;
    expect(chunkCount).toBeGreaterThanOrEqual(2);
    expect(firstIngest.body.data.embeddedChunkCount).toBe(chunkCount);

    const chunkVectorRepo = createChunkVectorRepository(pool, DEFAULT_EMBEDDING_DIMENSION);
    expect(await chunkVectorRepo.countUnembeddedChunks(documentId, orgId)).toBe(0);

    // Repeat without force -> idempotent skip, no duplicate chunks or extra jobs
    const secondIngest = await request(app)
      .post(`/api/documents/${documentId}/ingest`)
      .set("x-user-id", userId)
      .set("x-organization-id", orgId);

    expect(secondIngest.status).toBe(200);
    expect(secondIngest.body.data).toMatchObject({
      documentId,
      status: "READY",
      chunkCount,
      embeddedChunkCount: chunkCount,
      skipped: true,
    });

    const dbChunkCount = await prisma.documentChunk.count({ where: { documentId } });
    const dbJobCount = await prisma.ingestionJob.count({ where: { documentId } });
    expect(dbChunkCount).toBe(chunkCount);
    expect(dbJobCount).toBe(1);

    // Force re-ingestion replaces chunks cleanly without duplicating rows
    const forcedIngest = await request(app)
      .post(`/api/documents/${documentId}/ingest`)
      .set("x-user-id", userId)
      .set("x-organization-id", orgId)
      .send({ force: true });

    expect(forcedIngest.status).toBe(200);
    expect(forcedIngest.body.data.skipped).toBe(false);
    expect(await prisma.documentChunk.count({ where: { documentId } })).toBe(chunkCount);
    expect(await prisma.ingestionJob.count({ where: { documentId } })).toBe(2);

    const statusRes = await request(app)
      .get(`/api/documents/${documentId}/status`)
      .set("x-user-id", userId)
      .set("x-organization-id", orgId);

    expect(statusRes.status).toBe(200);
    expect(statusRes.body.data).toMatchObject({
      documentId,
      status: "READY",
      latestJob: {
        status: "COMPLETED",
        attempts: 1,
      },
    });
  });

  it("preserves partial embedding progress across batch failures and resumes cleanly on retry", async () => {
    embeddedBatchCalls = 0;
    failSecondBatchOnce = true;

    const multiBatchContent = [
      "Batch 1 Chunk A discusses document upload validation and security checks.",
      "Batch 1 Chunk B explains PostgreSQL 17 relational schema constraints.",
      "Batch 2 Chunk C covers Ollama nomic-embed-text 768-dimension embedding batches.",
      "Batch 2 Chunk D describes HNSW cosine similarity retrieval and citations.",
    ].join("\n\n");

    const uploadRes = await request(app)
      .post("/api/documents/upload")
      .set("x-user-id", userId)
      .set("x-organization-id", orgId)
      .field("title", "Partial Recovery Doc")
      .attach("file", Buffer.from(multiBatchContent, "utf8"), {
        filename: "partial-recovery.txt",
        contentType: "text/plain",
      });

    expect(uploadRes.status).toBe(201);
    const documentId = uploadRes.body.data.document.id as string;

    const failedRes = await request(app)
      .post(`/api/documents/${documentId}/ingest`)
      .set("x-user-id", userId)
      .set("x-organization-id", orgId);

    expect(failedRes.status).toBe(502);
    expect(failedRes.body.error.code).toBe("EMBEDDING_FAILED");

    const chunkVectorRepo = createChunkVectorRepository(pool, DEFAULT_EMBEDDING_DIMENSION);
    const totalChunks = await prisma.documentChunk.count({ where: { documentId } });
    const unembeddedAfterFail = await chunkVectorRepo.countUnembeddedChunks(documentId, orgId);
    // Batch 1 (2 chunks) was persisted before Batch 2 failed
    expect(totalChunks).toBeGreaterThanOrEqual(3);
    expect(unembeddedAfterFail).toBe(totalChunks - 2);

    // Retry resumes ONLY the unembedded chunks (one more batch call) and finishes READY
    const callsBeforeRetry = embeddedBatchCalls;
    const retryRes = await request(app)
      .post(`/api/documents/${documentId}/ingest`)
      .set("x-user-id", userId)
      .set("x-organization-id", orgId);

    expect(retryRes.status).toBe(200);
    expect(retryRes.body.data).toMatchObject({
      documentId,
      status: "READY",
      chunkCount: totalChunks,
      embeddedChunkCount: totalChunks,
      skipped: false,
    });
    expect(embeddedBatchCalls).toBe(callsBeforeRetry + 1);
    expect(await chunkVectorRepo.countUnembeddedChunks(documentId, orgId)).toBe(0);
  });

  it("persists FAILED status and errorMessage when extraction fails", async () => {
    const uploadRes = await request(app)
      .post("/api/documents/upload")
      .set("x-user-id", userId)
      .set("x-organization-id", orgId)
      .attach("file", Buffer.from("%PDF-1.4\ncorrupted-pdf-stream", "ascii"), {
        filename: "corrupted.pdf",
        contentType: "application/pdf",
      });

    expect(uploadRes.status).toBe(201);
    const documentId = uploadRes.body.data.document.id as string;

    const ingestRes = await request(app)
      .post(`/api/documents/${documentId}/ingest`)
      .set("x-user-id", userId)
      .set("x-organization-id", orgId);

    expect(ingestRes.status).toBe(422);
    expect(ingestRes.body.error.code).toBe("DOCUMENT_EXTRACTION_FAILED");

    const statusRes = await request(app)
      .get(`/api/documents/${documentId}/status`)
      .set("x-user-id", userId)
      .set("x-organization-id", orgId);

    expect(statusRes.status).toBe(200);
    expect(statusRes.body.data.status).toBe("FAILED");
    expect(statusRes.body.data.errorMessage).toContain("Failed to parse PDF document");
    expect(statusRes.body.data.latestJob.status).toBe("FAILED");
  });
});
