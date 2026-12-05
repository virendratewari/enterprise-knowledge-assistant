import { describe, expect, it, vi } from "vitest";
import { createRetrievalService } from "../src/modules/retrieval/retrieval.service.js";
import { ValidationError } from "../src/shared/errors.js";

describe("createRetrievalService", () => {
  const sampleRow = {
    chunkId: "chunk-1",
    documentId: "doc-1",
    documentTitle: "Remote Policy",
    documentOriginalName: "remote-policy.pdf",
    chunkIndex: 0,
    content: "Employees may work remotely up to 3 days per week.",
    tokenCount: 11,
    metadata: { pageNumbers: [1] },
  };

  it("normalizes queries, clamps topK, and forwards tenant/auth filters in semantic mode", async () => {
    const embedQuery = vi.fn().mockResolvedValue([0.1, 0.2, 0.3]);
    const searchSimilarChunks = vi.fn().mockResolvedValue([{ ...sampleRow, similarity: 0.91 }]);
    const searchKeywordChunks = vi.fn();

    const service = createRetrievalService({
      embeddingProvider: { embedQuery },
      chunkVectorRepo: { searchSimilarChunks, searchKeywordChunks },
      config: {
        defaultMode: "semantic",
        defaultTopK: 5,
        maxTopK: 10,
        defaultMinSimilarity: 0.25,
        hybridVectorWeight: 0.7,
        hybridKeywordWeight: 0.3,
        rrfK: 60,
        hnswEfSearch: 64,
      },
    });

    const response = await service.search(
      { userId: "user-1", organizationId: "org-1" },
      {
        query: "  Conﬁgurable   remote\r\npolicy  ",
        topK: 50,
        documentIds: ["doc-1"],
      },
    );

    expect(embedQuery).toHaveBeenCalledWith("Configurable remote\npolicy");
    expect(searchSimilarChunks).toHaveBeenCalledWith({
      organizationId: "org-1",
      userId: "user-1",
      queryEmbedding: [0.1, 0.2, 0.3],
      topK: 10,
      minSimilarity: 0.25,
      documentIds: ["doc-1"],
      hnswEfSearch: 64,
    });
    expect(searchKeywordChunks).not.toHaveBeenCalled();
    expect(response.mode).toBe("semantic");
    expect(response.topK).toBe(10);
    expect(response.results[0]?.documentOriginalName).toBe("remote-policy.pdf");
  });

  it("supports keyword mode without calling embedding provider", async () => {
    const embedQuery = vi.fn();
    const searchSimilarChunks = vi.fn();
    const searchKeywordChunks = vi.fn().mockResolvedValue([{ ...sampleRow, keywordScore: 0.85 }]);

    const service = createRetrievalService({
      embeddingProvider: { embedQuery },
      chunkVectorRepo: { searchSimilarChunks, searchKeywordChunks },
      config: {
        defaultMode: "hybrid",
        defaultTopK: 5,
        maxTopK: 20,
        defaultMinSimilarity: 0,
        hybridVectorWeight: 0.7,
        hybridKeywordWeight: 0.3,
        rrfK: 60,
      },
    });

    const response = await service.search(
      { userId: "user-1", organizationId: "org-1" },
      { query: "remote policy", mode: "keyword" },
    );

    expect(embedQuery).not.toHaveBeenCalled();
    expect(searchKeywordChunks).toHaveBeenCalledTimes(1);
    expect(response.mode).toBe("keyword");
    expect(response.results[0]?.keywordScore).toBe(0.85);
    expect(response.results[0]?.matchedBy).toEqual(["keyword"]);
  });

  it("rejects empty or whitespace-only search queries", async () => {
    const service = createRetrievalService({
      embeddingProvider: { embedQuery: vi.fn() },
      chunkVectorRepo: { searchSimilarChunks: vi.fn(), searchKeywordChunks: vi.fn() },
      config: {
        defaultMode: "hybrid",
        defaultTopK: 5,
        maxTopK: 20,
        defaultMinSimilarity: 0,
        hybridVectorWeight: 0.7,
        hybridKeywordWeight: 0.3,
        rrfK: 60,
      },
    });

    await expect(
      service.search({ userId: "u", organizationId: "o" }, { query: "  \n\t " }),
    ).rejects.toThrow(ValidationError);
  });
});
