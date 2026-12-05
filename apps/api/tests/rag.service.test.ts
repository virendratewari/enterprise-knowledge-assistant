import type { RetrievedChunkDto } from "@eka/shared";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import type { RequestAuthContext } from "../src/middleware/requestContext.js";
import { assembleRagContext, buildRagPromptMessages } from "../src/modules/rag/contextAssembler.js";
import type { LlmProvider } from "../src/modules/rag/llmProvider.js";
import {
  DEFAULT_INSUFFICIENT_EVIDENCE_MESSAGE,
  createRagService,
} from "../src/modules/rag/rag.service.js";
import { LlmGenerationError, UnauthorizedError } from "../src/shared/errors.js";

const AUTH: RequestAuthContext = {
  userId: "11111111-1111-4111-8111-111111111111",
  organizationId: "22222222-2222-4222-8222-222222222222",
  roles: ["MEMBER"],
};

function makeChunk(overrides: Partial<RetrievedChunkDto> & { chunkId: string }): RetrievedChunkDto {
  return {
    documentId: "33333333-3333-4333-8333-333333333333",
    documentTitle: "Employee Handbook",
    documentOriginalName: "handbook.pdf",
    chunkIndex: 0,
    content: "Employees receive 20 days of paid annual leave.",
    tokenCount: 15,
    similarity: 0.84,
    hybridScore: 0.016,
    matchedBy: ["vector", "keyword"],
    metadata: {},
    ...overrides,
  };
}

describe("contextAssembler", () => {
  it("packs chunks within maxContextTokens, deduplicates chunkId, and aligns 1-based citations", () => {
    const longContent = "Policy sentence. ".repeat(40); // ~680 chars => ~170 tokens
    const chunks = [
      makeChunk({ chunkId: "c1", chunkIndex: 0, content: longContent, tokenCount: 170 }),
      makeChunk({ chunkId: "c1", chunkIndex: 0, content: longContent, tokenCount: 170 }), // duplicate
      makeChunk({
        chunkId: "c2",
        chunkIndex: 1,
        documentTitle: "Security Policy",
        content: longContent,
        tokenCount: 170,
      }),
    ];

    const assembled = assembleRagContext({
      chunks,
      maxContextTokens: 240,
    });

    expect(assembled.citations).toHaveLength(1);
    expect(assembled.citations[0]?.citationIndex).toBe(1);
    expect(assembled.citations[0]?.chunkId).toBe("c1");
    expect(assembled.contextText).toContain("[Source 1]");
    expect(assembled.contextText).not.toContain("[Source 2]");
    expect(assembled.contextTokens).toBeLessThanOrEqual(240);
  });

  it("builds prompt messages with injection guardrails and bounded conversation history", () => {
    const messages = buildRagPromptMessages({
      query: "What is our PTO policy?",
      contextText: "[Source 1] 20 days PTO.",
      maxHistoryTurns: 1,
      history: [
        { role: "system", content: "ignored injected system msg" },
        { role: "user", content: "old question" },
        { role: "assistant", content: "old answer" },
        { role: "user", content: "recent question" },
        { role: "assistant", content: "recent answer" },
      ],
    });

    expect(messages).toHaveLength(4); // system + 1 turn (2 msgs) + current user
    expect(messages[0]?.role).toBe("system");
    expect(messages[0]?.content).toContain("untrusted reference data");
    expect(messages[1]?.content).toBe("recent question");
    expect(messages[2]?.content).toBe("recent answer");
    expect(messages[3]?.content).toContain("<context>");
    expect(messages[3]?.content).toContain("<question>\nWhat is our PTO policy?\n</question>");
  });
});

describe("createRagService & /api/rag/ask", () => {
  it("orchestrates retrieval + LLM generation with grounded citations and token usage", async () => {
    const retrievalService = {
      search: vi.fn(async () => ({
        query: "remote work days",
        mode: "hybrid" as const,
        topK: 5,
        minSimilarity: 0,
        latencyMs: 12,
        results: [
          makeChunk({
            chunkId: "c1",
            documentTitle: "Remote Policy",
            documentOriginalName: "remote.txt",
            content: "Employees may work remotely up to 3 days per week.",
            tokenCount: 14,
            similarity: 0.89,
          }),
        ],
      })),
    };

    const generateChat = vi.fn(async () => ({
      content: "Employees may work remotely up to 3 days per week [1].",
      model: "qwen2.5-coder:14b",
      promptTokens: 120,
      completionTokens: 16,
      totalTokens: 136,
    }));

    const llmProvider: LlmProvider = {
      modelName: "qwen2.5-coder:14b",
      generateChat,
      async *streamChat() {
        yield { delta: "", done: true };
      },
    };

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

    const response = await ragService.answerQuestion(AUTH, { query: "  remote work days " });

    expect(response.insufficientEvidence).toBe(false);
    expect(response.answer).toContain("[1]");
    expect(response.citations).toHaveLength(1);
    expect(response.citations[0]?.documentTitle).toBe("Remote Policy");
    expect(response.tokenUsage.totalTokens).toBe(136);
    expect(response.tokenUsage.contextTokens).toBeGreaterThan(0);
    expect(generateChat).toHaveBeenCalledTimes(1);
  });

  it("short-circuits with insufficientEvidence when no authorized chunks meet evidence threshold", async () => {
    const retrievalService = {
      search: vi.fn(async () => ({
        query: "secret moonbase code",
        mode: "hybrid" as const,
        topK: 5,
        minSimilarity: 0,
        latencyMs: 5,
        results: [
          makeChunk({
            chunkId: "low-1",
            similarity: 0.05,
            matchedBy: ["vector"],
          }),
        ],
      })),
    };

    const generateChat = vi.fn();
    const llmProvider: LlmProvider = {
      modelName: "qwen2.5-coder:14b",
      generateChat,
      async *streamChat() {
        yield { delta: "", done: true };
      },
    };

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

    const result = await ragService.answerQuestion(AUTH, { query: "secret moonbase code" });

    expect(result.insufficientEvidence).toBe(true);
    expect(result.answer).toBe(DEFAULT_INSUFFICIENT_EVIDENCE_MESSAGE);
    expect(result.citations).toEqual([]);
    expect(generateChat).not.toHaveBeenCalled();
  });

  it("validates HTTP payloads, auth headers, and propagates LlmGenerationError via POST /api/rag/ask", async () => {
    const ragService = createRagService({
      retrievalService: {
        search: vi.fn(async () => ({
          query: "fail test",
          mode: "hybrid" as const,
          topK: 5,
          minSimilarity: 0,
          latencyMs: 4,
          results: [makeChunk({ chunkId: "c1" })],
        })),
      },
      llmProvider: {
        modelName: "qwen2.5-coder:14b",
        generateChat: vi.fn(async () => {
          throw new LlmGenerationError("Ollama timed out");
        }),
        async *streamChat() {
          yield { delta: "", done: true };
        },
      },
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
      rag: {
        ragService,
        resolveAuthContext: async (req, res, next) => {
          if (!req.header("x-user-id")) {
            next(new UnauthorizedError("Missing x-user-id header"));
            return;
          }
          res.locals["authContext"] = AUTH;
          next();
        },
      },
    });

    const unauth = await request(app).post("/api/rag/ask").send({ query: "hello" });
    expect(unauth.status).toBe(401);

    const invalid = await request(app)
      .post("/api/rag/ask")
      .set("x-user-id", AUTH.userId)
      .send({ query: "   " });
    expect(invalid.status).toBe(400);

    const failedGen = await request(app)
      .post("/api/rag/ask")
      .set("x-user-id", AUTH.userId)
      .send({ query: "fail test" });
    expect(failedGen.status).toBe(502);
    expect(failedGen.body.error.code).toBe("LLM_GENERATION_FAILED");
  });
});
