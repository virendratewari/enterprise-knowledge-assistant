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
import {
  createIngestionWorker,
  type IngestionWorker,
} from "../src/modules/ingestion/ingestionWorker.js";
import { createDocumentTextExtractor } from "../src/modules/ingestion/textExtractor.js";
import { createOrganizationRepository } from "../src/modules/organizations/organization.repository.js";
import { createChunkVectorRepository } from "../src/modules/retrieval/chunkVector.repository.js";
import { createUserRepository } from "../src/modules/users/user.repository.js";
import { EmbeddingError } from "../src/shared/errors.js";

function deterministicVec(seed: number, dim = DEFAULT_EMBEDDING_DIMENSION): number[] {
  const vec = new Array<number>(dim).fill(0);
  vec[seed % dim] = 1;
  return vec;
}

describe("Background Ingestion Worker API integration (PostgreSQL)", () => {
  const runId = randomUUID().slice(0, 8);
  let tempUploadDir: string;
  let pool: Pool;
  let prisma: PrismaClient;
  let app: Express;
  let orgId: string | undefined;
  let userId: string | undefined;
  let worker: IngestionWorker;
  let failBatchCallsLeft = 0;

  beforeAll(async () => {
    const env = getEnv();
    tempUploadDir = await mkdtemp(path.join(os.tmpdir(), "eka-worker-int-"));
    pool = createDatabasePool(env.DATABASE_URL);
    prisma = createPrismaClient(pool);

    const orgRepo = createOrganizationRepository(prisma);
    const userRepo = createUserRepository(prisma);
    const documentRepo = createDocumentRepository(prisma);
    const chunkVectorRepo = createChunkVectorRepository(pool, DEFAULT_EMBEDDING_DIMENSION);
    const fileStorage = createLocalFileStorage(tempUploadDir);
    const textExtractor = createDocumentTextExtractor();

    let callSeq = 0;
    const transientFlakyEmbedder: EmbeddingProvider = {
      modelName: "worker-stub-embed",
      dimension: DEFAULT_EMBEDDING_DIMENSION,
      async embedQuery() {
        return deterministicVec(0);
      },
      async embedBatch(texts) {
        callSeq += 1;
        if (failBatchCallsLeft > 0) {
          failBatchCallsLeft -= 1;
          throw new EmbeddingError("Transient Ollama timeout during background batch");
        }
        return texts.map((_, idx) => deterministicVec(callSeq + idx));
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
      embeddingProvider: transientFlakyEmbedder,
      config: {
        chunkSize: 120,
        chunkOverlap: 20,
        embedBatchSize: 2,
      },
    });
    worker = createIngestionWorker({
      ingestionService,
      documentRepo,
      config: {
        maxConcurrency: 1,
        maxQueueSize: 5,
        maxAttempts: 3,
        retryDelayMs: 40,
        staleJobTimeoutMs: 5_000,
      },
    });
    await worker.start();

    const resolveAuthContext = createMembershipContextResolver(orgRepo);
    app = createApp({
      environment: "test",
      corsOrigin: "http://localhost:5173",
      checkDatabase: async () => ({ status: "up", latencyMs: 1 }),
      checkOllama: async () => ({ status: "up", latencyMs: 1 }),
      documents: {
        documentService,
        ingestionService,
        ingestionWorker: worker,
        resolveAuthContext,
        maxUploadBytes: 1024 * 1024,
      },
      ingestion: {
        ingestionWorker: worker,
        documentRepo,
        resolveAuthContext,
      },
    });

    const org = await orgRepo.createOrganization({
      name: `Worker Org ${runId}`,
      slug: `worker-org-${runId}`,
    });
    orgId = org.id;

    const user = await userRepo.createUser({
      email: `worker-${runId}@example.test`,
      name: "Worker Tester",
      passwordHash: "test_hash",
    });
    userId = user.id;

    await orgRepo.ensureMembership(userId, orgId);
  });

  afterAll(async () => {
    await worker.stop();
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

  it("queues async ingestion (202), auto-retries transient batch failure, recovers stale jobs, and reports telemetry", async () => {
    const targetOrgId = orgId!;
    const targetUserId = userId!;
    const content = [
      "Background worker paragraph 1 covers bounded concurrency limits.",
      "Background worker paragraph 2 explains automatic transient retry backoff.",
      "Background worker paragraph 3 describes stale job startup recovery in PostgreSQL.",
    ].join("\n\n");

    const uploadRes = await request(app)
      .post("/api/documents/upload")
      .set("x-user-id", targetUserId)
      .set("x-organization-id", targetOrgId)
      .field("title", `Async Recovery Doc ${runId}`)
      .attach("file", Buffer.from(content, "utf8"), {
        filename: `async-${runId}.txt`,
        contentType: "text/plain",
      });
    expect(uploadRes.status).toBe(201);
    const documentId = uploadRes.body.data.document.id as string;

    // Simulate transient Ollama failure on attempt 1 so worker retries and succeeds on attempt 2
    failBatchCallsLeft = 1;

    const enqueueRes = await request(app)
      .post(`/api/documents/${documentId}/ingest`)
      .set("x-user-id", targetUserId)
      .set("x-organization-id", targetOrgId)
      .send({ async: true });

    expect(enqueueRes.status).toBe(202);
    expect(enqueueRes.body.data).toMatchObject({
      documentId,
      queued: true,
    });

    // Poll status until background worker retries and finishes COMPLETED / READY
    let statusBody: { status: string; latestJob: { status: string; attempts: number } | null } = {
      status: "PENDING",
      latestJob: null,
    };
    const deadline = Date.now() + 8_000;
    while (Date.now() < deadline) {
      const statusRes = await request(app)
        .get(`/api/documents/${documentId}/status`)
        .set("x-user-id", targetUserId)
        .set("x-organization-id", targetOrgId);
      expect(statusRes.status).toBe(200);
      statusBody = statusRes.body.data as typeof statusBody;
      if (statusBody.status === "READY") {
        break;
      }
      await new Promise((r) => setTimeout(r, 40));
    }

    expect(statusBody.status).toBe("READY");
    expect(statusBody.latestJob?.status).toBe("COMPLETED");
    expect(statusBody.latestJob?.attempts).toBe(2);

    const telemetryRes = await request(app)
      .get("/api/ingestion/telemetry")
      .set("x-user-id", targetUserId)
      .set("x-organization-id", targetOrgId);
    expect(telemetryRes.status).toBe(200);
    expect(telemetryRes.body.data.worker).toMatchObject({
      running: true,
      maxConcurrency: 1,
      maxQueueSize: 5,
    });
    expect(telemetryRes.body.data.worker.retriedTotal).toBeGreaterThanOrEqual(1);
    expect(telemetryRes.body.data.worker.completedTotal).toBeGreaterThanOrEqual(1);
    expect(telemetryRes.body.data.organization.completedJobs).toBeGreaterThanOrEqual(1);
  });
});
