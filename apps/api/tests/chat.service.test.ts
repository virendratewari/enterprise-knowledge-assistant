import type { RetrievedChunkDto } from "@eka/shared";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import type { ChatMessage, ChatSession } from "../src/generated/prisma/client.js";
import type { RequestAuthContext } from "../src/middleware/requestContext.js";
import type { ChatRepository } from "../src/modules/chat/chat.repository.js";
import { createChatService } from "../src/modules/chat/chat.service.js";
import type { LlmChatMessage, LlmProvider } from "../src/modules/rag/llmProvider.js";
import { createRagService } from "../src/modules/rag/rag.service.js";
import { LlmGenerationError, UnauthorizedError } from "../src/shared/errors.js";

const AUTH: RequestAuthContext = {
  userId: "11111111-1111-4111-8111-111111111111",
  organizationId: "22222222-2222-4222-8222-222222222222",
  roles: ["MEMBER"],
};

const SESSION_ID = "44444444-4444-4444-8444-444444444444";

function makeChunk(): RetrievedChunkDto {
  return {
    chunkId: "chunk-1",
    documentId: "33333333-3333-4333-8333-333333333333",
    documentTitle: "Employee Handbook",
    documentOriginalName: "handbook.txt",
    chunkIndex: 0,
    content: "Employees may work remotely up to 3 days per week.",
    tokenCount: 12,
    similarity: 0.91,
    hybridScore: 0.016,
    matchedBy: ["vector", "keyword"],
    metadata: {},
  };
}

function createInMemoryChatRepo(): ChatRepository {
  const sessions = new Map<string, ChatSession>();
  const messages = new Map<string, ChatMessage[]>();
  let seq = 1;

  return {
    async createSession(input) {
      const now = new Date(1_700_000_000_000 + seq * 1000);
      seq += 1;
      const session: ChatSession = {
        id: SESSION_ID,
        organizationId: input.organizationId,
        userId: input.userId,
        title: input.title,
        createdAt: now,
        updatedAt: now,
      };
      sessions.set(session.id, session);
      messages.set(session.id, []);
      return session;
    },

    async listSessionsForUser(organizationId, userId) {
      return Array.from(sessions.values()).filter(
        (s) => s.organizationId === organizationId && s.userId === userId,
      );
    },

    async listSessionsWithCountsForUser(organizationId, userId) {
      return Array.from(sessions.values())
        .filter((s) => s.organizationId === organizationId && s.userId === userId)
        .map((s) => ({
          ...s,
          _count: { messages: (messages.get(s.id) ?? []).length },
        }));
    },

    async findSessionForUser(sessionId, organizationId, userId) {
      const session = sessions.get(sessionId);
      if (!session || session.organizationId !== organizationId || session.userId !== userId) {
        return null;
      }
      return session;
    },

    async appendMessage(input) {
      const now = new Date(1_700_000_000_000 + seq * 1000);
      seq += 1;
      const msg: ChatMessage = {
        id: `msg-${seq}`,
        sessionId: input.sessionId,
        role: input.role,
        content: input.content,
        citations: (input.citations ?? null) as ChatMessage["citations"],
        tokenUsage: (input.tokenUsage ?? null) as ChatMessage["tokenUsage"],
        createdAt: now,
      };
      const existing = messages.get(input.sessionId) ?? [];
      existing.push(msg);
      messages.set(input.sessionId, existing);
      return msg;
    },

    async appendExchange(input) {
      const session = sessions.get(input.sessionId);
      if (
        !session ||
        session.organizationId !== input.organizationId ||
        session.userId !== input.userId
      ) {
        return null;
      }
      const t1 = new Date(1_700_000_000_000 + seq * 1000);
      seq += 1;
      const t2 = new Date(t1.getTime() + 1);
      const userMessage: ChatMessage = {
        id: `00000000-0000-4000-8000-000000000${seq}1`.slice(0, 36),
        sessionId: input.sessionId,
        role: "USER",
        content: input.userContent,
        citations: null,
        tokenUsage: null,
        createdAt: t1,
      };
      const assistantMessage: ChatMessage = {
        id: `00000000-0000-4000-8000-000000000${seq}2`.slice(0, 36),
        sessionId: input.sessionId,
        role: "ASSISTANT",
        content: input.assistantContent,
        citations: (input.citations ?? null) as ChatMessage["citations"],
        tokenUsage: (input.tokenUsage ?? null) as ChatMessage["tokenUsage"],
        createdAt: t2,
      };
      const existing = messages.get(input.sessionId) ?? [];
      existing.push(userMessage, assistantMessage);
      messages.set(input.sessionId, existing);
      session.updatedAt = t2;
      return { userMessage, assistantMessage };
    },

    async deleteSessionForUser(sessionId, organizationId, userId) {
      const session = sessions.get(sessionId);
      if (!session || session.organizationId !== organizationId || session.userId !== userId) {
        return false;
      }
      sessions.delete(sessionId);
      messages.delete(sessionId);
      return true;
    },

    async listMessages(sessionId) {
      return [...(messages.get(sessionId) ?? [])];
    },
  };
}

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

describe("Chat API & SSE streaming (unit / route tests)", () => {
  it("persists exchanges atomically, passes multi-turn history, and isolates LLM failures", async () => {
    const chatRepo = createInMemoryChatRepo();
    let capturedHistory: readonly LlmChatMessage[] = [];
    let shouldFailGeneration = false;

    const llmProvider: LlmProvider = {
      modelName: "qwen2.5-coder:14b",
      generateChat: vi.fn(async (messages) => {
        capturedHistory = messages
          .filter((m) => m.role === "user" || m.role === "assistant")
          .slice(0, -1);
        if (shouldFailGeneration) {
          throw new LlmGenerationError("Ollama timed out after 60000ms");
        }
        return {
          content: "You can work remotely up to 3 days per week [1].",
          model: "qwen2.5-coder:14b",
          promptTokens: 100,
          completionTokens: 15,
          totalTokens: 115,
        };
      }),
      async *streamChat() {
        yield { delta: "", done: true };
      },
    };

    const ragService = createRagService({
      retrievalService: {
        search: vi.fn(async () => ({
          query: "remote work days",
          mode: "hybrid" as const,
          topK: 5,
          minSimilarity: 0,
          latencyMs: 5,
          results: [makeChunk()],
        })),
      },
      llmProvider,
      config: {
        maxContextTokens: 3000,
        maxHistoryTurns: 6,
        minEvidenceScore: 0.15,
        temperature: 0.1,
      },
    });

    const chatService = createChatService({ chatRepo, ragService });
    const app = createApp({
      environment: "test",
      corsOrigin: "http://localhost:5173",
      checkDatabase: async () => ({ status: "up", latencyMs: 1 }),
      checkOllama: async () => ({ status: "up", latencyMs: 1 }),
      chat: {
        chatService,
        resolveAuthContext: async (req, res, next) => {
          if (!req.header("x-user-id")) {
            next(new UnauthorizedError());
            return;
          }
          res.locals["authContext"] = AUTH;
          next();
        },
      },
    });

    const created = await request(app)
      .post("/api/chat/sessions")
      .set("x-user-id", AUTH.userId)
      .send({ title: "Policy Q&A" });
    expect(created.status).toBe(201);
    expect(created.body.data.session.title).toBe("Policy Q&A");

    // Turn 1 succeeds and persists USER + ASSISTANT messages atomically
    const turn1 = await request(app)
      .post(`/api/chat/${SESSION_ID}/messages`)
      .set("x-user-id", AUTH.userId)
      .send({ query: "How many remote days are allowed?" });
    expect(turn1.status).toBe(200);
    expect(turn1.body.data.userMessage.role).toBe("USER");
    expect(turn1.body.data.assistantMessage.role).toBe("ASSISTANT");
    expect(turn1.body.data.citations).toHaveLength(1);

    // Failed generation leaves message history uncorrupted (still 2 messages)
    shouldFailGeneration = true;
    const failedTurn = await request(app)
      .post(`/api/chat/${SESSION_ID}/messages`)
      .set("x-user-id", AUTH.userId)
      .send({ query: "Follow-up that times out" });
    expect(failedTurn.status).toBe(502);
    expect(failedTurn.body.error.code).toBe("LLM_GENERATION_FAILED");
    expect(capturedHistory).toHaveLength(2); // received Turn 1 history cleanly

    const historyAfterFailure = await request(app)
      .get(`/api/chat/${SESSION_ID}/messages`)
      .set("x-user-id", AUTH.userId);
    expect(historyAfterFailure.status).toBe(200);
    expect(historyAfterFailure.body.data.messages).toHaveLength(2);
  });

  it("streams SSE tokens cleanly and avoids persisting partial messages on mid-stream failure", async () => {
    const chatRepo = createInMemoryChatRepo();
    let failMidStream = false;

    const llmProvider: LlmProvider = {
      modelName: "qwen2.5-coder:14b",
      generateChat: vi.fn(),
      async *streamChat() {
        yield { delta: "Up to ", done: false };
        if (failMidStream) {
          throw new LlmGenerationError("Stream disconnected mid-response");
        }
        yield {
          delta: "3 days [1].",
          done: true,
          model: "qwen2.5-coder:14b",
          promptTokens: 80,
          completionTokens: 10,
        };
      },
    };

    const ragService = createRagService({
      retrievalService: {
        search: vi.fn(async () => ({
          query: "remote work days",
          mode: "hybrid" as const,
          topK: 5,
          minSimilarity: 0,
          latencyMs: 4,
          results: [makeChunk()],
        })),
      },
      llmProvider,
      config: {
        maxContextTokens: 3000,
        maxHistoryTurns: 6,
        minEvidenceScore: 0.15,
        temperature: 0.1,
      },
    });

    const app = createApp({
      environment: "test",
      corsOrigin: "http://localhost:5173",
      checkDatabase: async () => ({ status: "up", latencyMs: 1 }),
      checkOllama: async () => ({ status: "up", latencyMs: 1 }),
      chat: {
        chatService: createChatService({ chatRepo, ragService }),
        resolveAuthContext: async (_req, res, next) => {
          res.locals["authContext"] = AUTH;
          next();
        },
      },
    });

    await request(app).post("/api/chat/sessions").send({ title: "SSE Test" });

    // 1. Successful SSE stream emits meta -> token -> done and persists 2 messages
    const sseOk = await request(app)
      .post(`/api/chat/${SESSION_ID}/messages`)
      .set("Accept", "text/event-stream")
      .send({ query: "Remote work allowance?", stream: true });

    expect(sseOk.status).toBe(200);
    expect(sseOk.headers["content-type"]).toContain("text/event-stream");
    const frames = parseSseFrames(sseOk.text);
    expect(frames.map((f) => f.event)).toEqual(["meta", "token", "token", "done"]);
    expect(frames[1]?.data["delta"]).toBe("Up to ");
    expect(frames[2]?.data["delta"]).toBe("3 days [1].");
    const donePayload = frames[3]?.data["assistantMessage"] as { content: string } | undefined;
    expect(donePayload?.content).toBe("Up to 3 days [1].");

    // 2. Mid-stream error emits error event and leaves DB at exact 2 messages
    failMidStream = true;
    const sseErr = await request(app)
      .post(`/api/chat/${SESSION_ID}/messages`)
      .send({ query: "Broken stream question", stream: true });

    expect(sseErr.status).toBe(200);
    const errFrames = parseSseFrames(sseErr.text);
    expect(errFrames.map((f) => f.event)).toEqual(["meta", "token", "error"]);
    expect(errFrames[2]?.data["code"]).toBe("LLM_GENERATION_FAILED");

    const messagesRes = await request(app).get(`/api/chat/${SESSION_ID}/messages`);
    expect(messagesRes.status).toBe(200);
    expect(messagesRes.body.data.messages).toHaveLength(2);
  });
});
