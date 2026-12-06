import type {
  RetrievalMode,
  RetrievalSearchRequestDto,
  RetrievalSearchResponseData,
} from "@eka/shared";
import type { RequestAuthContext } from "../../middleware/requestContext.js";
import { ValidationError } from "../../shared/errors.js";
import type { EmbeddingProvider } from "../embeddings/embedding.service.js";
import { normalizeExtractedText } from "../ingestion/textNormalizer.js";
import type { ChunkVectorRepository } from "./chunkVector.repository.js";
import { fuseRetrievalResults } from "./hybridRanking.js";
import { rerankRetrievedChunks } from "./reranker.js";

export interface RetrievalServiceConfig {
  defaultMode: RetrievalMode;
  defaultTopK: number;
  maxTopK: number;
  defaultMinSimilarity: number;
  hybridVectorWeight: number;
  hybridKeywordWeight: number;
  rrfK: number;
  hnswEfSearch?: number | undefined;
  defaultRerank?: boolean | undefined;
}

export interface RetrievalServiceDeps {
  embeddingProvider: Pick<EmbeddingProvider, "embedQuery">;
  chunkVectorRepo: Pick<ChunkVectorRepository, "searchSimilarChunks" | "searchKeywordChunks">;
  config: RetrievalServiceConfig;
}

export function createRetrievalService(deps: RetrievalServiceDeps) {
  const { embeddingProvider, chunkVectorRepo, config } = deps;

  return {
    async search(
      auth: RequestAuthContext,
      input: RetrievalSearchRequestDto,
    ): Promise<RetrievalSearchResponseData> {
      const normalizedQuery = normalizeExtractedText(input.query);
      if (normalizedQuery.length === 0) {
        throw new ValidationError("Search query must not be empty");
      }

      const mode = input.mode ?? config.defaultMode;
      const requestedTopK = input.topK ?? config.defaultTopK;
      const topK = Math.max(1, Math.min(config.maxTopK, Math.floor(requestedTopK)));
      const minSimilarity = input.minSimilarity ?? config.defaultMinSimilarity;
      const shouldRerank = input.rerank ?? config.defaultRerank ?? false;
      const fetchTopK = shouldRerank ? Math.min(100, Math.max(topK * 3, topK)) : topK;

      const start = performance.now();

      if (mode === "keyword") {
        const keywordRows = await chunkVectorRepo.searchKeywordChunks({
          organizationId: auth.organizationId,
          userId: auth.userId,
          queryText: normalizedQuery,
          topK: fetchTopK,
          documentIds: input.documentIds,
        });
        const rawResults = keywordRows.map((row) => ({
          chunkId: row.chunkId,
          documentId: row.documentId,
          documentTitle: row.documentTitle,
          documentOriginalName: row.documentOriginalName,
          chunkIndex: row.chunkIndex,
          content: row.content,
          tokenCount: row.tokenCount,
          similarity: 0,
          keywordScore: row.keywordScore,
          matchedBy: ["keyword"] as Array<"vector" | "keyword">,
          metadata: row.metadata,
        }));
        const results = shouldRerank
          ? rerankRetrievedChunks(normalizedQuery, rawResults, topK)
          : rawResults;
        const latencyMs = Math.round(performance.now() - start);
        return {
          query: normalizedQuery,
          mode,
          topK,
          minSimilarity,
          latencyMs,
          results,
        };
      }

      if (mode === "semantic") {
        const queryEmbedding = await embeddingProvider.embedQuery(normalizedQuery);
        const rows = await chunkVectorRepo.searchSimilarChunks({
          organizationId: auth.organizationId,
          userId: auth.userId,
          queryEmbedding,
          topK: fetchTopK,
          minSimilarity,
          documentIds: input.documentIds,
          hnswEfSearch: config.hnswEfSearch,
        });
        const rawResults = rows.map((row) => ({
          chunkId: row.chunkId,
          documentId: row.documentId,
          documentTitle: row.documentTitle,
          documentOriginalName: row.documentOriginalName,
          chunkIndex: row.chunkIndex,
          content: row.content,
          tokenCount: row.tokenCount,
          similarity: row.similarity,
          matchedBy: ["vector"] as Array<"vector" | "keyword">,
          metadata: row.metadata,
        }));
        const results = shouldRerank
          ? rerankRetrievedChunks(normalizedQuery, rawResults, topK)
          : rawResults;
        const latencyMs = Math.round(performance.now() - start);
        return {
          query: normalizedQuery,
          mode,
          topK,
          minSimilarity,
          latencyMs,
          results,
        };
      }

      // Hybrid mode: gather wider candidate pools from both vector and keyword indices and fuse via RRF
      const candidateTopK = Math.min(100, Math.max(topK * 3, topK));
      const queryEmbedding = await embeddingProvider.embedQuery(normalizedQuery);

      const [vectorResults, keywordResults] = await Promise.all([
        chunkVectorRepo.searchSimilarChunks({
          organizationId: auth.organizationId,
          userId: auth.userId,
          queryEmbedding,
          topK: candidateTopK,
          minSimilarity,
          documentIds: input.documentIds,
          hnswEfSearch: config.hnswEfSearch,
        }),
        chunkVectorRepo.searchKeywordChunks({
          organizationId: auth.organizationId,
          userId: auth.userId,
          queryText: normalizedQuery,
          topK: candidateTopK,
          documentIds: input.documentIds,
        }),
      ]);

      const fused = fuseRetrievalResults({
        vectorResults,
        keywordResults,
        topK: fetchTopK,
        vectorWeight: config.hybridVectorWeight,
        keywordWeight: config.hybridKeywordWeight,
        rrfK: config.rrfK,
      });

      const results = shouldRerank
        ? rerankRetrievedChunks(normalizedQuery, fused, topK)
        : fused.slice(0, topK);

      const latencyMs = Math.round(performance.now() - start);
      return {
        query: normalizedQuery,
        mode,
        topK,
        minSimilarity,
        latencyMs,
        results,
      };
    },
  };
}

export type RetrievalService = ReturnType<typeof createRetrievalService>;
