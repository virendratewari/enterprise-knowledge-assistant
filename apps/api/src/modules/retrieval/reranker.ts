import type { RetrievedChunkDto } from "@eka/shared";

const STOPWORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "that",
  "this",
  "from",
  "what",
  "when",
  "where",
  "which",
  "how",
  "are",
  "was",
  "were",
  "our",
  "your",
  "does",
  "can",
]);

function extractTerms(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9_-]+/)
    .filter((token) => token.length >= 2 && !STOPWORDS.has(token));
}

function normalizeScore(chunk: RetrievedChunkDto, maxHybrid: number): number {
  if (chunk.hybridScore !== undefined && maxHybrid > 0) {
    return chunk.hybridScore / maxHybrid;
  }
  if (chunk.similarity > 0) {
    return Math.min(1, Math.max(0, chunk.similarity));
  }
  return chunk.keywordScore !== undefined ? Math.min(1, chunk.keywordScore) : 0;
}

/**
 * Deterministic lightweight lexical reranker that boosts chunks matching exact query tokens,
 * identifiers, and contiguous query bigrams on top of base vector/RRF scores.
 */
export function rerankRetrievedChunks(
  query: string,
  chunks: readonly RetrievedChunkDto[],
  topK?: number,
): RetrievedChunkDto[] {
  if (chunks.length <= 1) {
    return topK !== undefined ? chunks.slice(0, topK) : [...chunks];
  }

  const queryTerms = Array.from(new Set(extractTerms(query)));
  const bigrams: string[] = [];
  for (let i = 0; i < queryTerms.length - 1; i += 1) {
    bigrams.push(`${queryTerms[i]} ${queryTerms[i + 1]}`);
  }

  const maxHybrid = chunks.reduce((max, c) => Math.max(max, c.hybridScore ?? 0), 0);

  const scored = chunks.map((chunk, originalIndex) => {
    const baseScore = normalizeScore(chunk, maxHybrid);
    const titleAndBody = `${chunk.documentTitle} ${chunk.content}`.toLowerCase();

    let termHits = 0;
    for (const term of queryTerms) {
      if (titleAndBody.includes(term)) {
        termHits += 1;
      }
    }
    const termCoverage = queryTerms.length > 0 ? termHits / queryTerms.length : 0;

    let bigramHits = 0;
    for (const bigram of bigrams) {
      if (titleAndBody.includes(bigram)) {
        bigramHits += 1;
      }
    }
    const bigramCoverage = bigrams.length > 0 ? bigramHits / bigrams.length : 0;

    // Preserve semantic ranking while breaking near-ties cleanly with exact phrase & token matches
    const combinedScore = baseScore * 0.65 + termCoverage * 0.25 + bigramCoverage * 0.1;

    return {
      chunk,
      combinedScore,
      originalIndex,
    };
  });

  scored.sort((a, b) => {
    if (b.combinedScore !== a.combinedScore) {
      return b.combinedScore - a.combinedScore;
    }
    return a.originalIndex - b.originalIndex;
  });

  const sliced = topK !== undefined ? scored.slice(0, topK) : scored;
  return sliced.map((entry) => entry.chunk);
}
