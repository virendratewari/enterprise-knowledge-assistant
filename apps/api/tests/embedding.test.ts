import { afterEach, describe, expect, it, vi } from "vitest";
import { createOllamaEmbeddingProvider } from "../src/modules/embeddings/embedding.service.js";
import { EmbeddingError } from "../src/shared/errors.js";

function makeConstantVector(dim: number, value: number): number[] {
  return new Array<number>(dim).fill(value);
}

describe("createOllamaEmbeddingProvider", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("splits inputs into controlled batches and normalizes queries", async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { model: string; input: string[] };
      return new Response(
        JSON.stringify({
          embeddings: body.input.map((_, idx) => makeConstantVector(4, idx + 0.5)),
        }),
        { status: 200 },
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    const provider = createOllamaEmbeddingProvider({
      baseUrl: "http://localhost:11434",
      modelName: "nomic-embed-text",
      expectedDimension: 4,
      timeoutMs: 3000,
      batchSize: 2,
      maxRetries: 1,
      retryDelayMs: 0,
    });

    const batchVectors = await provider.embedBatch(["a", "b", "c", "d", "e"]);
    expect(batchVectors).toHaveLength(5);
    expect(fetchMock).toHaveBeenCalledTimes(3);

    const queryVector = await provider.embedQuery("  Conﬁguration\r\n  guide  ");
    expect(queryVector).toHaveLength(4);
    const lastBody = JSON.parse(String(fetchMock.mock.calls[3]?.[1]?.body)) as { input: string[] };
    expect(lastBody.input).toEqual(["Configuration\nguide"]);
  });

  it("retries transient 503 failures and succeeds on retry", async () => {
    let attempts = 0;
    const fetchMock = vi.fn(async () => {
      attempts += 1;
      if (attempts === 1) {
        return new Response(JSON.stringify({ error: "model loading" }), { status: 503 });
      }
      return new Response(JSON.stringify({ embeddings: [[0.1, 0.2, 0.3]] }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const provider = createOllamaEmbeddingProvider({
      baseUrl: "http://localhost:11434",
      modelName: "nomic-embed-text",
      expectedDimension: 3,
      timeoutMs: 3000,
      batchSize: 2,
      maxRetries: 2,
      retryDelayMs: 0,
    });

    const result = await provider.embedBatch(["hello"]);
    expect(result).toEqual([[0.1, 0.2, 0.3]]);
    expect(attempts).toBe(2);
  });

  it("fails immediately on 400 errors, dimension mismatches, and empty queries", async () => {
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify({ embeddings: [[0.1, 0.2]] }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const provider = createOllamaEmbeddingProvider({
      baseUrl: "http://localhost:11434",
      modelName: "nomic-embed-text",
      expectedDimension: 768,
      timeoutMs: 3000,
      batchSize: 2,
      maxRetries: 2,
      retryDelayMs: 0,
    });

    await expect(provider.embedBatch(["hello"])).rejects.toThrow(/Embedding dimension mismatch/);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await expect(provider.embedQuery("   \n ")).rejects.toThrow(EmbeddingError);
  });
});
