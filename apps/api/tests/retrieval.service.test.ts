import { describe, expect, it, vi } from "vitest";
import { createRetrievalService } from "../src/modules/retrieval/retrieval.service.js";
import { ValidationError } from "../src/shared/errors.js";

describe("createRetrievalService", () => {
  it("normalizes queries, clamps topK, and forwards tenant/auth filters", async () => {
    const embedQuery = vi.fn().mockResolvedValue([0.1, 0.2, 0.3]);
    const searchSimilarChunks = vi.fn().mockResolvedValue([
      {
        chunkId: "chunk-1",
        documentId: "doc-1",
        documentTitle: "Remote Policy",
        documentOriginalName: "remote-policy.pdf",
        chunkIndex: 0,
        content: "Employees may work remotely up to 3 days per week.",
        tokenCount: 11,
        metadata: { pageNumbers: [1] },
        similarity: 0.91,
      },
    ]);

    const service = createRetrievalService({
      embeddingProvider: { embedQuery },
      chunkVectorRepo: { searchSimilarChunks },
      config: {
        defaultTopK: 5,
        maxTopK: 10,
        defaultMinSimilarity: 0.25,
      },
    });

    const response = await service.searchSemantic(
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
    });
    expect(response.topK).toBe(10);
    expect(response.minSimilarity).toBe(0.25);
    expect(response.results).toHaveLength(1);
    expect(response.results[0]?.documentOriginalName).toBe("remote-policy.pdf");
  });

  it("rejects empty or whitespace-only search queries", async () => {
    const service = createRetrievalService({
      embeddingProvider: { embedQuery: vi.fn() },
      chunkVectorRepo: { searchSimilarChunks: vi.fn() },
      config: {
        defaultTopK: 5,
        maxTopK: 20,
        defaultMinSimilarity: 0,
      },
    });

    await expect(
      service.searchSemantic({ userId: "u", organizationId: "o" }, { query: "  \n\t " }),
    ).rejects.toThrow(ValidationError);
  });
});
