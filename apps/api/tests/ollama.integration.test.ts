import { describe, expect, it } from "vitest";
import { getEnv } from "../src/config/env.js";
import { createOllamaEmbeddingProvider } from "../src/modules/embeddings/embedding.service.js";

function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    const va = a[i] ?? 0;
    const vb = b[i] ?? 0;
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

describe("Ollama embedding live integration", () => {
  it("generates consistent 768-dim embeddings with expected semantic ordering", async () => {
    const env = getEnv();
    const provider = createOllamaEmbeddingProvider({
      baseUrl: env.OLLAMA_BASE_URL,
      modelName: env.OLLAMA_EMBED_MODEL,
      expectedDimension: env.OLLAMA_EMBED_DIMENSION,
      timeoutMs: Math.max(env.OLLAMA_TIMEOUT_MS, 20_000),
      batchSize: 2,
      maxRetries: 1,
      retryDelayMs: 250,
    });

    const [docRelated, docUnrelated] = await provider.embedBatch([
      "PostgreSQL with pgvector stores 768-dimensional vector embeddings for similarity search.",
      "Preheat the oven to 350 degrees and whisk flour with cocoa powder for chocolate cake.",
    ]);
    const queryVec = await provider.embedQuery("How does pgvector store document embeddings?");

    expect(docRelated).toHaveLength(env.OLLAMA_EMBED_DIMENSION);
    expect(docUnrelated).toHaveLength(env.OLLAMA_EMBED_DIMENSION);
    expect(queryVec).toHaveLength(env.OLLAMA_EMBED_DIMENSION);

    const simRelated = cosineSimilarity(queryVec, docRelated!);
    const simUnrelated = cosineSimilarity(queryVec, docUnrelated!);
    expect(simRelated).toBeGreaterThan(simUnrelated);
  }, 30_000);
});
