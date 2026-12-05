import type { RetrievalSearchRequestDto, RetrievalSearchResponseData } from "@eka/shared";
import type { RequestAuthContext } from "../../middleware/requestContext.js";
import { ValidationError } from "../../shared/errors.js";
import type { EmbeddingProvider } from "../embeddings/embedding.service.js";
import { normalizeExtractedText } from "../ingestion/textNormalizer.js";
import type { ChunkVectorRepository } from "./chunkVector.repository.js";

export interface RetrievalServiceConfig {
  defaultTopK: number;
  maxTopK: number;
  defaultMinSimilarity: number;
}

export interface RetrievalServiceDeps {
  embeddingProvider: Pick<EmbeddingProvider, "embedQuery">;
  chunkVectorRepo: Pick<ChunkVectorRepository, "searchSimilarChunks">;
  config: RetrievalServiceConfig;
}

export function createRetrievalService(deps: RetrievalServiceDeps) {
  const { embeddingProvider, chunkVectorRepo, config } = deps;

  return {
    async searchSemantic(
      auth: RequestAuthContext,
      input: RetrievalSearchRequestDto,
    ): Promise<RetrievalSearchResponseData> {
      const normalizedQuery = normalizeExtractedText(input.query);
      if (normalizedQuery.length === 0) {
        throw new ValidationError("Search query must not be empty");
      }

      const requestedTopK = input.topK ?? config.defaultTopK;
      const topK = Math.max(1, Math.min(config.maxTopK, Math.floor(requestedTopK)));
      const minSimilarity = input.minSimilarity ?? config.defaultMinSimilarity;

      const start = performance.now();
      const queryEmbedding = await embeddingProvider.embedQuery(normalizedQuery);
      const rows = await chunkVectorRepo.searchSimilarChunks({
        organizationId: auth.organizationId,
        userId: auth.userId,
        queryEmbedding,
        topK,
        minSimilarity,
        documentIds: input.documentIds,
      });
      const latencyMs = Math.round(performance.now() - start);

      return {
        query: normalizedQuery,
        topK,
        minSimilarity,
        latencyMs,
        results: rows.map((row) => ({
          chunkId: row.chunkId,
          documentId: row.documentId,
          documentTitle: row.documentTitle,
          documentOriginalName: row.documentOriginalName,
          chunkIndex: row.chunkIndex,
          content: row.content,
          tokenCount: row.tokenCount,
          similarity: row.similarity,
          metadata: row.metadata,
        })),
      };
    },
  };
}

export type RetrievalService = ReturnType<typeof createRetrievalService>;
