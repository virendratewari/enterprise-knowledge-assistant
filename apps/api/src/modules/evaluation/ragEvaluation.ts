import type {
  RagEvalCaseMetricsDto,
  RagEvalDatasetCaseDto,
  RagEvalLatencySummaryDto,
  RagEvalReportDto,
  RagEvalTokenSummaryDto,
  RetrievalMode,
  RunRagEvaluationRequestDto,
} from "@eka/shared";
import type { RequestAuthContext } from "../../middleware/requestContext.js";
import { chunkText } from "../ingestion/textChunker.js";
import type { RagService } from "../rag/rag.service.js";
import type { RetrievalService } from "../retrieval/retrieval.service.js";

/**
 * Computes Recall@K over unique retrieved document IDs against expected document IDs.
 * For unanswerable / negative cases (`expectedDocIds.length === 0`), returns 1 when no results
 * are retrieved above threshold and 0 otherwise.
 */
export function computeRecallAtK(
  retrievedDocIds: readonly string[],
  expectedDocIds: readonly string[],
  k: number,
  expectInsufficientEvidence = false,
): number {
  const uniqueTopK = Array.from(new Set(retrievedDocIds)).slice(0, Math.max(1, k));
  if (expectedDocIds.length === 0) {
    if (expectInsufficientEvidence) {
      return uniqueTopK.length === 0 ? 1 : 0;
    }
    return 1;
  }

  const expectedSet = new Set(expectedDocIds);
  let hits = 0;
  for (const docId of uniqueTopK) {
    if (expectedSet.has(docId)) {
      hits += 1;
    }
  }
  return hits / expectedDocIds.length;
}

/**
 * Computes Precision@K across unique document IDs in the top-K slice (`hits / topKDocs.length`).
 */
export function computePrecisionAtK(
  retrievedDocIds: readonly string[],
  expectedDocIds: readonly string[],
  k: number,
  expectInsufficientEvidence = false,
): number {
  const uniqueTopK = Array.from(new Set(retrievedDocIds)).slice(0, Math.max(1, k));
  if (expectedDocIds.length === 0) {
    return expectInsufficientEvidence ? (uniqueTopK.length === 0 ? 1 : 0) : 1;
  }
  if (uniqueTopK.length === 0) {
    return 0;
  }

  const expectedSet = new Set(expectedDocIds);
  let hits = 0;
  for (const docId of uniqueTopK) {
    if (expectedSet.has(docId)) {
      hits += 1;
    }
  }
  return hits / uniqueTopK.length;
}

/**
 * Computes Reciprocal Rank (`1 / rank`) of the first expected document in the ranked document list.
 */
export function computeReciprocalRank(
  retrievedDocIds: readonly string[],
  expectedDocIds: readonly string[],
): number {
  if (expectedDocIds.length === 0) {
    return 0;
  }
  const uniqueRanked = Array.from(new Set(retrievedDocIds));
  const expectedSet = new Set(expectedDocIds);

  for (let i = 0; i < uniqueRanked.length; i += 1) {
    const docId = uniqueRanked[i];
    if (docId !== undefined && expectedSet.has(docId)) {
      return 1 / (i + 1);
    }
  }
  return 0;
}

export function computePercentile(values: readonly number[], percentile: number): number {
  if (values.length === 0) {
    return 0;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const clamped = Math.min(100, Math.max(0, percentile));
  const index = Math.ceil((clamped / 100) * sorted.length) - 1;
  return sorted[Math.max(0, index)] ?? 0;
}

function roundMetric(val: number): number {
  return Number(val.toFixed(4));
}

function computeKeywordMatchRatio(
  answer: string,
  expectedKeywords?: readonly string[],
): number | undefined {
  if (!expectedKeywords || expectedKeywords.length === 0) {
    return undefined;
  }
  const lower = answer.toLowerCase();
  let matched = 0;
  for (const kw of expectedKeywords) {
    if (lower.includes(kw.toLowerCase())) {
      matched += 1;
    }
  }
  return roundMetric(matched / expectedKeywords.length);
}

export interface ChunkingTradeoffSample {
  chunkSize: number;
  chunkOverlap: number;
  totalChunks: number;
  avgChunkTokens: number;
  minChunkTokens: number;
  maxChunkTokens: number;
}

/**
 * Evaluates chunk count and token-distribution trade-offs across candidate `(chunkSize, chunkOverlap)`
 * configurations over a sample corpus.
 */
export function evaluateChunkingTradeoffs(
  documents: readonly { title: string; content: string }[],
  configs: readonly { chunkSize: number; chunkOverlap: number }[],
): ChunkingTradeoffSample[] {
  return configs.map((cfg) => {
    const tokenCounts: number[] = [];
    for (const doc of documents) {
      const chunks = chunkText(doc.content, {
        chunkSize: cfg.chunkSize,
        chunkOverlap: cfg.chunkOverlap,
        documentTitle: doc.title,
        mimeType: "text/plain",
      });
      for (const chunk of chunks) {
        tokenCounts.push(chunk.tokenCount);
      }
    }

    const totalChunks = tokenCounts.length;
    const sumTokens = tokenCounts.reduce((acc, n) => acc + n, 0);
    return {
      chunkSize: cfg.chunkSize,
      chunkOverlap: cfg.chunkOverlap,
      totalChunks,
      avgChunkTokens: totalChunks > 0 ? Math.round(sumTokens / totalChunks) : 0,
      minChunkTokens: totalChunks > 0 ? Math.min(...tokenCounts) : 0,
      maxChunkTokens: totalChunks > 0 ? Math.max(...tokenCounts) : 0,
    };
  });
}

export interface RagEvaluationDeps {
  retrievalService: Pick<RetrievalService, "search">;
  ragService?: Pick<RagService, "answerQuestion">;
}

export async function evaluateRagPipeline(
  deps: RagEvaluationDeps,
  auth: RequestAuthContext,
  input: RunRagEvaluationRequestDto,
): Promise<RagEvalReportDto> {
  const mode: RetrievalMode = input.mode ?? "hybrid";
  const k = Math.max(1, Math.min(20, input.topK ?? 3));
  const rerank = input.rerank ?? false;
  const includeGeneration = Boolean(input.includeGeneration && deps.ragService);

  const caseMetrics: RagEvalCaseMetricsDto[] = [];
  const retrievalLatencies: number[] = [];
  const generationLatencies: number[] = [];
  const totalLatencies: number[] = [];

  let totalPromptTokens = 0;
  let totalCompletionTokens = 0;
  let totalTokens = 0;

  let mrrCount = 0;
  let mrrSum = 0;

  for (const item of input.cases as readonly RagEvalDatasetCaseDto[]) {
    const searchRes = await deps.retrievalService.search(auth, {
      query: item.query,
      mode,
      topK: k,
      rerank,
    });

    const retrievedDocIds = searchRes.results.map((r) => r.documentId);
    const recallAtK = roundMetric(
      computeRecallAtK(
        retrievedDocIds,
        item.expectedDocumentIds,
        k,
        item.expectInsufficientEvidence,
      ),
    );
    const precisionAtK = roundMetric(
      computePrecisionAtK(
        retrievedDocIds,
        item.expectedDocumentIds,
        k,
        item.expectInsufficientEvidence,
      ),
    );
    const reciprocalRank = roundMetric(
      computeReciprocalRank(retrievedDocIds, item.expectedDocumentIds),
    );

    if (item.expectedDocumentIds.length > 0) {
      mrrCount += 1;
      mrrSum += reciprocalRank;
    }

    let generationMs: number | undefined;
    let totalMs: number | undefined;
    let promptTokens: number | undefined;
    let completionTokens: number | undefined;
    let caseTotalTokens: number | undefined;
    let insufficientEvidence: boolean | undefined;
    let keywordMatchRatio: number | undefined;

    if (includeGeneration && deps.ragService) {
      const ragRes = await deps.ragService.answerQuestion(auth, {
        query: item.query,
        mode,
        topK: k,
      });
      generationMs = ragRes.latencyMs.generationMs;
      totalMs = searchRes.latencyMs + generationMs;
      promptTokens = ragRes.tokenUsage.promptTokens;
      completionTokens = ragRes.tokenUsage.completionTokens;
      caseTotalTokens = ragRes.tokenUsage.totalTokens;
      insufficientEvidence = ragRes.insufficientEvidence;
      keywordMatchRatio = computeKeywordMatchRatio(ragRes.answer, item.expectedKeywords);

      generationLatencies.push(generationMs);
      totalLatencies.push(totalMs);
      totalPromptTokens += promptTokens;
      totalCompletionTokens += completionTokens;
      totalTokens += caseTotalTokens;
    } else {
      totalLatencies.push(searchRes.latencyMs);
    }

    retrievalLatencies.push(searchRes.latencyMs);

    caseMetrics.push({
      caseId: item.id,
      query: item.query,
      mode,
      reranked: rerank,
      retrievedDocumentIds: Array.from(new Set(retrievedDocIds)),
      recallAtK,
      precisionAtK,
      reciprocalRank,
      retrievalMs: searchRes.latencyMs,
      ...(generationMs !== undefined ? { generationMs } : {}),
      ...(totalMs !== undefined ? { totalMs } : {}),
      ...(promptTokens !== undefined ? { promptTokens } : {}),
      ...(completionTokens !== undefined ? { completionTokens } : {}),
      ...(caseTotalTokens !== undefined ? { totalTokens: caseTotalTokens } : {}),
      ...(insufficientEvidence !== undefined ? { insufficientEvidence } : {}),
      ...(keywordMatchRatio !== undefined ? { keywordMatchRatio } : {}),
    });
  }

  const caseCount = caseMetrics.length;
  const avg = (arr: readonly number[]) =>
    arr.length > 0 ? Math.round(arr.reduce((s, v) => s + v, 0) / arr.length) : 0;

  const latency: RagEvalLatencySummaryDto = {
    avgRetrievalMs: avg(retrievalLatencies),
    p95RetrievalMs: computePercentile(retrievalLatencies, 95),
    avgGenerationMs: avg(generationLatencies),
    p95GenerationMs: computePercentile(generationLatencies, 95),
    avgTotalMs: avg(totalLatencies),
    p95TotalMs: computePercentile(totalLatencies, 95),
  };

  const tokens: RagEvalTokenSummaryDto = {
    totalPromptTokens,
    totalCompletionTokens,
    totalTokens,
    avgTokensPerQuery: caseCount > 0 ? Math.round(totalTokens / caseCount) : 0,
  };

  const avgRecall =
    caseCount > 0 ? roundMetric(caseMetrics.reduce((s, c) => s + c.recallAtK, 0) / caseCount) : 0;
  const avgPrecision =
    caseCount > 0
      ? roundMetric(caseMetrics.reduce((s, c) => s + c.precisionAtK, 0) / caseCount)
      : 0;
  const mrr = mrrCount > 0 ? roundMetric(mrrSum / mrrCount) : 0;

  return {
    k,
    mode,
    rerank,
    includeGeneration,
    caseCount,
    recallAtK: avgRecall,
    precisionAtK: avgPrecision,
    mrr,
    latency,
    tokens,
    cases: caseMetrics,
  };
}
