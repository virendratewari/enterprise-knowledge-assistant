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
import { createChatRepository } from "../src/modules/chat/chat.repository.js";
import { createChatService } from "../src/modules/chat/chat.service.js";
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

function parseSseFrames(rawBody: string): Array<{ event: string; data: Record<string, unknown> }> {
  return rawBody
    .trim()
    .split("\n\n")
    .filter((frame) => frame.trim().length > 0)
    .map((frame) => {
      const lines = frame.split("\n");
      const eventLine = lines.find((l) => l.startsWith("event:")) ?? "event: message";
      const dataLine = lines.find((l) => l.startsWith("data:")) ?? "data: {}";
      return {
        event: eventLine.slice("event:".length).trim(),
        data: JSON.parse(dataLine.slice("data:".length).trim()) as Record<string, unknown>,
      };
    });
}

describe("Chat sessions, atomic persistence & SSE streaming integration (PostgreSQL + Ollama)", () => {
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

  beforeAll(async () => {
    const env = getEnv();
    tempUploadDir = await mkdtemp(path.join(os.tmpdir(), "eka-chat-api-"));
    pool = createDatabasePool(env.DATABASE_URL);
    prisma = createPrismaClient(pool);

    const orgRepo = createOrganizationRepository(prisma);
    const userRepo = createUserRepository(prisma);
    const documentRepo = createDocumentRepository(prisma);
    const chatRepo = createChatRepository(prisma);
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
    const chatService = createChatService({ chatRepo, ragService });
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
      chat: {
        chatService,
        resolveAuthContext,
      },
    });

    const orgA = await orgRepo.createOrganization({
      name: `Chat Org A ${runId}`,
      slug: `chat-org-a-${runId}`,
    });
    const orgB = await orgRepo.createOrganization({
      name: `Chat Org B ${runId}`,
      slug: `chat-org-b-${runId}`,
    });
    orgAId = orgA.id;
    orgBId = orgB.id;

    const alice = await userRepo.createUser({
      email: `alice-chat-${runId}@example.test`,
      name: "Alice Chat",
      passwordHash: "test_hash",
    });
    const bob = await userRepo.createUser({
      email: `bob-chat-${runId}@example.test`,
      name: "Bob Chat",
      passwordHash: "test_hash",
    });
    const outsider = await userRepo.createUser({
      email: `outsider-chat-${runId}@example.test`,
      name: "Outsider Chat",
      passwordHash: "test_hash",
    });
    aliceId = alice.id;
    bobId = bob.id;
    outsiderId = outsider.id;

    await orgRepo.ensureMembership(aliceId, orgAId);
    await orgRepo.ensureMembership(bobId, orgAId);
    await orgRepo.ensureMembership(outsiderId, orgBId);

    const upload = await request(app)
      .post("/api/documents/upload")
      .set("x-user-id", aliceId)
      .set("x-organization-id", orgAId)
      .field("title", "Expense Reimbursement Policy")
      .field("isRestricted", "false")
      .attach(
        "file",
        Buffer.from(
          "Submit hotel, flight, and meal receipts within 14 business days through the corporate finance portal. Daily meal stipend cap is $75.",
          "utf8",
        ),
        { filename: "expense-policy.txt", contentType: "text/plain" },
      );
    expect(upload.status).toBe(201);
    const docId = upload.body.data.document.id as string;

    const ingest = await request(app)
      .post(`/api/documents/${docId}/ingest`)
      .set("x-user-id", aliceId)
      .set("x-organization-id", orgAId);
    expect(ingest.status).toBe(200);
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

  it("creates sessions, persists JSON and SSE exchanges, isolates tenant/user access, and deletes sessions", async () => {
    // 1. Create & list session for Bob
    const createRes = await request(app)
      .post("/api/chat/sessions")
      .set("x-user-id", bobId)
      .set("x-organization-id", orgAId)
      .send({ title: "Expense Questions" });

    expect(createRes.status).toBe(201);
    const sessionId = createRes.body.data.session.id as string;
    expect(createRes.body.data.session.messageCount).toBe(0);

    const listRes = await request(app)
      .get("/api/chat/sessions")
      .set("x-user-id", bobId)
      .set("x-organization-id", orgAId);
    expect(listRes.status).toBe(200);
    expect(listRes.body.data.sessions).toHaveLength(1);

    // 2. JSON turn persists USER + ASSISTANT messages atomically
    const turn1 = await request(app)
      .post(`/api/chat/${sessionId}/messages`)
      .set("x-user-id", bobId)
      .set("x-organization-id", orgAId)
      .send({
        query: "Within how many business days must receipts be submitted?",
        mode: "hybrid",
      });

    expect(turn1.status).toBe(200);
    expect(turn1.body.data.assistantMessage.content).toMatch(/14/);
    expect(turn1.body.data.citations[0]?.documentTitle).toBe("Expense Reimbursement Policy");

    // 3. Streaming SSE turn against live Ollama Qwen 2.5 Coder 14B
    const sseTurn = await request(app)
      .post(`/api/chat/${sessionId}/messages`)
      .set("x-user-id", bobId)
      .set("x-organization-id", orgAId)
      .set("Accept", "text/event-stream")
      .send({
        query: "What is the daily meal stipend cap?",
        mode: "hybrid",
        stream: true,
      });

    expect(sseTurn.status).toBe(200);
    expect(sseTurn.headers["content-type"]).toContain("text/event-stream");
    const frames = parseSseFrames(sseTurn.text);
    const events = frames.map((f) => f.event);
    expect(events[0]).toBe("meta");
    expect(events).toContain("token");
    expect(events[events.length - 1]).toBe("done");

    const doneFrame = frames[frames.length - 1]!;
    expect((doneFrame.data["assistantMessage"] as { content: string }).content).toMatch(/75/);

    // 4. Persisted message history has 4 chronological messages (USER, ASSISTANT, USER, ASSISTANT)
    const historyRes = await request(app)
      .get(`/api/chat/${sessionId}/messages`)
      .set("x-user-id", bobId)
      .set("x-organization-id", orgAId);
    expect(historyRes.status).toBe(200);
    const persisted = historyRes.body.data.messages as Array<{ role: string }>;
    expect(persisted.map((m) => m.role)).toEqual(["USER", "ASSISTANT", "USER", "ASSISTANT"]);

    // 5. Same-org peer (Alice) & cross-tenant user (Outsider) cannot access Bob's session
    for (const [otherUser, otherOrg] of [
      [aliceId, orgAId],
      [outsiderId, orgBId],
    ] as const) {
      const deniedGet = await request(app)
        .get(`/api/chat/${sessionId}/messages`)
        .set("x-user-id", otherUser)
        .set("x-organization-id", otherOrg);
      expect(deniedGet.status).toBe(404);

      const deniedPost = await request(app)
        .post(`/api/chat/${sessionId}/messages`)
        .set("x-user-id", otherUser)
        .set("x-organization-id", otherOrg)
        .send({ query: "hijack session" });
      expect(deniedPost.status).toBe(404);
    }

    // 6. Owner deletes session cleanly
    const delRes = await request(app)
      .delete(`/api/chat/sessions/${sessionId}`)
      .set("x-user-id", bobId)
      .set("x-organization-id", orgAId);
    expect(delRes.status).toBe(200);
    expect(delRes.body.data.deleted).toBe(true);
  }, 120_000);
});
