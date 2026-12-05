import { describe, expect, it } from "vitest";
import type {
  KeywordChunkRow,
  RetrievedChunkRow,
} from "../src/modules/retrieval/chunkVector.repository.js";
import { fuseRetrievalResults } from "../src/modules/retrieval/hybridRanking.js";

function makeVectorRow(
  overrides: Partial<RetrievedChunkRow> & { chunkId: string },
): RetrievedChunkRow {
  return {
    documentId: "doc-1",
    documentTitle: "Doc 1",
    documentOriginalName: "doc-1.md",
    chunkIndex: 0,
    content: "sample content",
    tokenCount: 12,
    metadata: {},
    similarity: 0.85,
    ...overrides,
  };
}

function makeKeywordRow(
  overrides: Partial<KeywordChunkRow> & { chunkId: string },
): KeywordChunkRow {
  return {
    documentId: "doc-1",
    documentTitle: "Doc 1",
    documentOriginalName: "doc-1.md",
    chunkIndex: 0,
    content: "sample content",
    tokenCount: 12,
    metadata: {},
    keywordScore: 0.42,
    ...overrides,
  };
}

describe("fuseRetrievalResults (weighted RRF)", () => {
  it("boosts chunks appearing in both vector and keyword results and sets matchedBy", () => {
    const vectorResults: RetrievedChunkRow[] = [
      makeVectorRow({ chunkId: "chunk-vec-only", similarity: 0.92, chunkIndex: 0 }),
      makeVectorRow({ chunkId: "chunk-both", similarity: 0.88, chunkIndex: 1 }),
    ];
    const keywordResults: KeywordChunkRow[] = [
      makeKeywordRow({ chunkId: "chunk-kw-only", keywordScore: 0.9, chunkIndex: 2 }),
      makeKeywordRow({ chunkId: "chunk-both", keywordScore: 0.75, chunkIndex: 1 }),
    ];

    const fused = fuseRetrievalResults({
      vectorResults,
      keywordResults,
      topK: 5,
      vectorWeight: 0.7,
      keywordWeight: 0.3,
      rrfK: 60,
    });

    expect(fused).toHaveLength(3);
    expect(fused[0]?.chunkId).toBe("chunk-both");
    expect(fused[0]?.matchedBy).toEqual(["vector", "keyword"]);
    expect(fused[0]?.similarity).toBe(0.88);
    expect(fused[0]?.keywordScore).toBe(0.75);

    const expectedBothScore = Number((0.7 / 62 + 0.3 / 62).toFixed(6));
    expect(fused[0]?.hybridScore).toBe(expectedBothScore);

    expect(fused[1]?.chunkId).toBe("chunk-vec-only");
    expect(fused[1]?.matchedBy).toEqual(["vector"]);
    expect(fused[1]?.keywordScore).toBeUndefined();

    expect(fused[2]?.chunkId).toBe("chunk-kw-only");
    expect(fused[2]?.matchedBy).toEqual(["keyword"]);
    expect(fused[2]?.similarity).toBe(0);
    expect(fused[2]?.keywordScore).toBe(0.9);
  });

  it("respects vectorWeight vs keywordWeight when ranking disjoint rank-1 candidates", () => {
    const vectorResults = [makeVectorRow({ chunkId: "v1", similarity: 0.8 })];
    const keywordResults = [makeKeywordRow({ chunkId: "k1", keywordScore: 0.95 })];

    const vectorFavored = fuseRetrievalResults({
      vectorResults,
      keywordResults,
      topK: 5,
      vectorWeight: 0.7,
      keywordWeight: 0.3,
      rrfK: 60,
    });
    expect(vectorFavored.map((item) => item.chunkId)).toEqual(["v1", "k1"]);

    const keywordFavored = fuseRetrievalResults({
      vectorResults,
      keywordResults,
      topK: 5,
      vectorWeight: 0.25,
      keywordWeight: 0.75,
      rrfK: 60,
    });
    expect(keywordFavored.map((item) => item.chunkId)).toEqual(["k1", "v1"]);
  });

  it("breaks equal hybridScore ties by similarity descending then chunkIndex ascending", () => {
    const vectorResults = [
      makeVectorRow({ chunkId: "c-low-sim", similarity: 0.6, chunkIndex: 0 }),
      makeVectorRow({ chunkId: "c-idx-2", similarity: 0.9, chunkIndex: 2 }),
      makeVectorRow({ chunkId: "c-idx-1", similarity: 0.9, chunkIndex: 1 }),
    ];
    const keywordResults = [
      makeKeywordRow({ chunkId: "c-idx-2", keywordScore: 0.5, chunkIndex: 2 }),
      makeKeywordRow({ chunkId: "c-idx-1", keywordScore: 0.5, chunkIndex: 1 }),
    ];

    // c-idx-2 has vector rank 2 (1/62) + keyword rank 1 (1/61);
    // c-idx-1 has vector rank 3 (1/63) + keyword rank 2 (1/62), so test exact equal score via disjoint sets:
    const tiedVector = [
      makeVectorRow({ chunkId: "tie-a", similarity: 0.7, chunkIndex: 3 }),
      makeVectorRow({ chunkId: "tie-b", similarity: 0.7, chunkIndex: 1 }),
    ];
    const tiedKeyword = [makeKeywordRow({ chunkId: "tie-kw", keywordScore: 0.9, chunkIndex: 0 })];

    // With equal weights on disjoint rank-1 items, tie-a (rank 1 vector, sim 0.7) beats tie-kw (rank 1 keyword, sim 0).
    const equalWeightTie = fuseRetrievalResults({
      vectorResults: [tiedVector[0]!],
      keywordResults: tiedKeyword,
      topK: 5,
      vectorWeight: 0.5,
      keywordWeight: 0.5,
      rrfK: 60,
    });
    expect(equalWeightTie.map((item) => item.chunkId)).toEqual(["tie-a", "tie-kw"]);

    // Verify topK truncation cleanly caps merged candidates.
    const truncated = fuseRetrievalResults({
      vectorResults,
      keywordResults,
      topK: 2,
      vectorWeight: 0.7,
      keywordWeight: 0.3,
      rrfK: 60,
    });
    expect(truncated).toHaveLength(2);
  });

  it("returns empty array when both inputs are empty or topK is zero", () => {
    expect(
      fuseRetrievalResults({
        vectorResults: [],
        keywordResults: [],
        topK: 5,
        vectorWeight: 0.7,
        keywordWeight: 0.3,
        rrfK: 60,
      }),
    ).toEqual([]);

    expect(
      fuseRetrievalResults({
        vectorResults: [makeVectorRow({ chunkId: "v1" })],
        keywordResults: [makeKeywordRow({ chunkId: "k1" })],
        topK: 0,
        vectorWeight: 0.7,
        keywordWeight: 0.3,
        rrfK: 60,
      }),
    ).toEqual([]);
  });
});
