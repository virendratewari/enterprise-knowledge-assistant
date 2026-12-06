import type { RetrievedChunkDto } from "@eka/shared";
import { describe, expect, it, vi } from "vitest";
import type { RequestAuthContext } from "../src/middleware/requestContext.js";
import {
  computePercentile,
  computePrecisionAtK,
  computeRecallAtK,
  computeReciprocalRank,
  evaluateChunkingTradeoffs,
  evaluateRagPipeline,
} from "../src/modules/evaluation/ragEvaluation.js";
import { rerankRetrievedChunks } from "../src/modules/retrieval/reranker.js";
import { ENTERPRISE_EVAL_CORPUS } from "./fixtures/ragEvalDataset.js";

const AUTH: RequestAuthContext = {
  userId: "11111111-1111-4111-8111-111111111111",
  organizationId: "22222222-2222-4222-8222-222222222222",
  roles: ["ADMIN"],
};

function makeChunk(overrides: Partial<RetrievedChunkDto>): RetrievedChunkDto {
  return {
    chunkId: "chunk-1",
    documentId: "doc-1",
    documentTitle: "Policy",
    documentOriginalName: "policy.txt",
    chunkIndex: 0,
    content: "General engineering handbook note.",
    tokenCount: 10,
    similarity: 0.7,
    hybridScore: 0.015,
    matchedBy: ["vector"],
    metadata: {},
    ...overrides,
  };
}

describe("IR Evaluation metrics, reranker & chunking trade-off helpers", () => {
  it("computes Recall@K, Precision@K, MRR, and percentiles accurately", () => {
    const retrieved = ["doc-a", "doc-b", "doc-b", "doc-c", "doc-d"];
    const expected = ["doc-b", "doc-d"];

    // Top 3 unique docs are [doc-a, doc-b, doc-c] => 1 of 2 expected docs hit
    expect(computeRecallAtK(retrieved, expected, 3)).toBeCloseTo(0.5);
    expect(computePrecisionAtK(retrieved, expected, 3)).toBeCloseTo(1 / 3);
    // First relevant doc (doc-b) is at unique rank 2 => MRR = 0.5
    expect(computeReciprocalRank(retrieved, expected)).toBeCloseTo(0.5);

    // Negative / insufficient-evidence case
    expect(computeRecallAtK([], [], 3, true)).toBe(1);
    expect(computeRecallAtK(["doc-a"], [], 3, true)).toBe(0);

    // Percentiles
    expect(computePercentile([10, 20, 30, 40, 100], 95)).toBe(100);
    expect(computePercentile([10, 20, 30, 40], 50)).toBe(20);
  });

  it("reranks candidate chunks cleanly using exact token and bigram overlap", () => {
    const genericHighVector = makeChunk({
      chunkId: "c-generic",
      documentId: "doc-generic",
      documentTitle: "General Notes",
      content: "Engineering teams manage database connections and alerts.",
      similarity: 0.74,
      hybridScore: 0.016,
    });
    const exactCodeMatch = makeChunk({
      chunkId: "c-exact",
      documentId: "doc-exact",
      documentTitle: "Database Incident Runbook",
      content: "Alert ERR_PG_POOL_904 triggers when PgBouncer pool connections saturate.",
      similarity: 0.71,
      hybridScore: 0.015,
    });

    const reranked = rerankRetrievedChunks(
      "Troubleshooting ERR_PG_POOL_904 PgBouncer pool connections",
      [genericHighVector, exactCodeMatch],
      2,
    );

    expect(reranked[0]?.chunkId).toBe("c-exact");
    expect(reranked[1]?.chunkId).toBe("c-generic");
  });

  it("evaluates chunk size and overlap trade-offs deterministically across corpus presets", () => {
    const samples = evaluateChunkingTradeoffs(
      ENTERPRISE_EVAL_CORPUS.map((d) => ({ title: d.title, content: d.content })),
      [
        { chunkSize: 140, chunkOverlap: 20 },
        { chunkSize: 600, chunkOverlap: 80 },
      ],
    );

    expect(samples).toHaveLength(2);
    expect(samples[0]!.totalChunks).toBeGreaterThan(samples[1]!.totalChunks);
    expect(samples[1]!.avgChunkTokens).toBeGreaterThan(samples[0]!.avgChunkTokens);
  });

  it("aggregates retrieval + generation latencies, token usage, and keyword match ratios in evaluateRagPipeline", async () => {
    const retrievalService = {
      search: vi.fn(async (_auth, input) => ({
        query: input.query,
        mode: input.mode ?? ("hybrid" as const),
        topK: input.topK ?? 3,
        minSimilarity: 0,
        latencyMs: 25,
        results: [
          makeChunk({
            documentId: "11111111-1111-4111-8111-111111111111",
            content: "Stipend is $1250 annually.",
          }),
        ],
      })),
    };

    const ragService = {
      answerQuestion: vi.fn(async (_auth, input) => ({
        query: input.query,
        answer: "Employees receive a $1250 home-office stipend [1].",
        insufficientEvidence: false,
        mode: "hybrid" as const,
        model: "mock-qwen",
        citations: [],
        tokenUsage: {
          promptTokens: 120,
          completionTokens: 25,
          totalTokens: 145,
          contextTokens: 40,
        },
        latencyMs: { retrievalMs: 25, generationMs: 180, totalMs: 205 },
      })),
    };

    const report = await evaluateRagPipeline({ retrievalService, ragService }, AUTH, {
      mode: "hybrid",
      topK: 3,
      rerank: true,
      includeGeneration: true,
      cases: [
        {
          id: "case-1",
          query: "What is the annual stipend?",
          expectedDocumentIds: ["11111111-1111-4111-8111-111111111111"],
          expectedKeywords: ["1250", "stipend"],
        },
      ],
    });

    expect(report.recallAtK).toBe(1);
    expect(report.precisionAtK).toBe(1);
    expect(report.mrr).toBe(1);
    expect(report.latency.avgRetrievalMs).toBe(25);
    expect(report.latency.avgGenerationMs).toBe(180);
    expect(report.tokens.totalTokens).toBe(145);
    expect(report.cases[0]?.keywordMatchRatio).toBe(1);
  });
});
