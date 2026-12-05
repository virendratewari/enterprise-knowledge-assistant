import type { RetrievedChunkDto } from "@eka/shared";
import type { KeywordChunkRow, RetrievedChunkRow } from "./chunkVector.repository.js";

export interface HybridFusionParams {
  vectorResults: readonly RetrievedChunkRow[];
  keywordResults: readonly KeywordChunkRow[];
  topK: number;
  vectorWeight: number;
  keywordWeight: number;
  rrfK: number;
}

interface FusedAccumulator {
  chunkId: string;
  documentId: string;
  documentTitle: string;
  documentOriginalName: string;
  chunkIndex: number;
  content: string;
  tokenCount: number;
  metadata: Record<string, unknown>;
  similarity: number;
  keywordScore?: number;
  hybridScore: number;
  matchedBy: Array<"vector" | "keyword">;
}

/**
 * Combines semantic vector hits and full-text keyword hits using weighted Reciprocal Rank Fusion (RRF).
 */
export function fuseRetrievalResults(params: HybridFusionParams): RetrievedChunkDto[] {
  const { vectorResults, keywordResults, topK, vectorWeight, keywordWeight, rrfK } = params;
  const byChunkId = new Map<string, FusedAccumulator>();

  for (let i = 0; i < vectorResults.length; i += 1) {
    const row = vectorResults[i]!;
    const rankScore = vectorWeight / (rrfK + i + 1);
    byChunkId.set(row.chunkId, {
      chunkId: row.chunkId,
      documentId: row.documentId,
      documentTitle: row.documentTitle,
      documentOriginalName: row.documentOriginalName,
      chunkIndex: row.chunkIndex,
      content: row.content,
      tokenCount: row.tokenCount,
      metadata: row.metadata,
      similarity: row.similarity,
      hybridScore: rankScore,
      matchedBy: ["vector"],
    });
  }

  for (let i = 0; i < keywordResults.length; i += 1) {
    const row = keywordResults[i]!;
    const rankScore = keywordWeight / (rrfK + i + 1);
    const existing = byChunkId.get(row.chunkId);
    if (existing) {
      existing.hybridScore += rankScore;
      existing.keywordScore = row.keywordScore;
      existing.matchedBy.push("keyword");
    } else {
      byChunkId.set(row.chunkId, {
        chunkId: row.chunkId,
        documentId: row.documentId,
        documentTitle: row.documentTitle,
        documentOriginalName: row.documentOriginalName,
        chunkIndex: row.chunkIndex,
        content: row.content,
        tokenCount: row.tokenCount,
        metadata: row.metadata,
        similarity: 0,
        keywordScore: row.keywordScore,
        hybridScore: rankScore,
        matchedBy: ["keyword"],
      });
    }
  }

  return Array.from(byChunkId.values())
    .sort((a, b) => {
      if (b.hybridScore !== a.hybridScore) {
        return b.hybridScore - a.hybridScore;
      }
      if (b.similarity !== a.similarity) {
        return b.similarity - a.similarity;
      }
      return a.chunkIndex - b.chunkIndex;
    })
    .slice(0, topK)
    .map((item) => ({
      chunkId: item.chunkId,
      documentId: item.documentId,
      documentTitle: item.documentTitle,
      documentOriginalName: item.documentOriginalName,
      chunkIndex: item.chunkIndex,
      content: item.content,
      tokenCount: item.tokenCount,
      similarity: item.similarity,
      ...(item.keywordScore !== undefined ? { keywordScore: item.keywordScore } : {}),
      hybridScore: Number(item.hybridScore.toFixed(6)),
      matchedBy: item.matchedBy,
      metadata: item.metadata,
    }));
}
