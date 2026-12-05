import { EmbeddingError } from "../../shared/errors.js";
import { normalizeExtractedText } from "../ingestion/textNormalizer.js";

export interface EmbeddingProvider {
  readonly modelName: string;
  readonly dimension: number;
  embedQuery(text: string): Promise<number[]>;
  embedBatch(texts: readonly string[]): Promise<number[][]>;
}

export interface OllamaEmbeddingConfig {
  baseUrl: string;
  modelName: string;
  expectedDimension: number;
  timeoutMs: number;
  batchSize: number;
  maxRetries: number;
  retryDelayMs: number;
}

interface OllamaEmbedApiResponse {
  embeddings?: unknown;
  error?: string;
}

class NonRetryableEmbeddingError extends EmbeddingError {}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function validateEmbeddingVector(raw: unknown, expectedDimension: number, index: number): number[] {
  if (!Array.isArray(raw)) {
    throw new NonRetryableEmbeddingError(
      `Invalid embedding response at index ${index}: expected array`,
    );
  }

  if (raw.length !== expectedDimension) {
    throw new NonRetryableEmbeddingError(
      `Embedding dimension mismatch: expected ${expectedDimension}, received ${raw.length}`,
    );
  }

  const result: number[] = new Array(expectedDimension);
  for (let i = 0; i < expectedDimension; i += 1) {
    const val = raw[i];
    if (typeof val !== "number" || !Number.isFinite(val)) {
      throw new NonRetryableEmbeddingError(`Invalid embedding element at vector[${index}][${i}]`);
    }
    result[i] = val;
  }

  return result;
}

function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

export function createOllamaEmbeddingProvider(config: OllamaEmbeddingConfig): EmbeddingProvider {
  const baseUrl = config.baseUrl.replace(/\/+$/, "");

  async function requestBatchEmbeddings(batch: readonly string[]): Promise<number[][]> {
    const response = await fetch(`${baseUrl}/api/embed`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: config.modelName,
        input: batch,
      }),
      signal: AbortSignal.timeout(config.timeoutMs),
    });

    if (!response.ok) {
      let detail = `HTTP ${response.status}`;
      try {
        const body = (await response.json()) as OllamaEmbedApiResponse;
        if (body.error) {
          detail = body.error;
        }
      } catch {
        // Ignore non-JSON error bodies
      }

      const errorMessage = `Ollama embed request failed (${response.status}): ${detail}`;
      if (isRetryableStatus(response.status)) {
        throw new EmbeddingError(errorMessage);
      }
      throw new NonRetryableEmbeddingError(errorMessage);
    }

    const payload = (await response.json()) as OllamaEmbedApiResponse;
    if (!Array.isArray(payload.embeddings)) {
      throw new NonRetryableEmbeddingError("Ollama embed response missing embeddings array");
    }

    if (payload.embeddings.length !== batch.length) {
      throw new NonRetryableEmbeddingError(
        `Ollama embed count mismatch: expected ${batch.length}, received ${payload.embeddings.length}`,
      );
    }

    return payload.embeddings.map((vec, index) =>
      validateEmbeddingVector(vec, config.expectedDimension, index),
    );
  }

  async function requestBatchWithRetry(batch: readonly string[]): Promise<number[][]> {
    let attempt = 0;
    while (true) {
      try {
        return await requestBatchEmbeddings(batch);
      } catch (error) {
        if (error instanceof NonRetryableEmbeddingError || attempt >= config.maxRetries) {
          if (error instanceof EmbeddingError) {
            throw error;
          }
          throw new EmbeddingError(
            error instanceof Error ? error.message : "Failed to generate embeddings from Ollama",
          );
        }

        const backoffMs = config.retryDelayMs * 2 ** attempt;
        attempt += 1;
        await sleep(backoffMs);
      }
    }
  }

  return {
    modelName: config.modelName,
    dimension: config.expectedDimension,

    async embedQuery(text: string): Promise<number[]> {
      const normalized = normalizeExtractedText(text);
      if (normalized.length === 0) {
        throw new NonRetryableEmbeddingError("Cannot embed an empty query");
      }
      const [embedding] = await requestBatchWithRetry([normalized]);
      if (!embedding) {
        throw new EmbeddingError("Ollama did not return a query embedding");
      }
      return embedding;
    },

    async embedBatch(texts: readonly string[]): Promise<number[][]> {
      if (texts.length === 0) {
        return [];
      }

      const sanitized = texts.map((item, idx) => {
        const trimmed = item.trim();
        if (trimmed.length === 0) {
          throw new NonRetryableEmbeddingError(
            `Cannot generate embedding for empty chunk text at index ${idx}`,
          );
        }
        return trimmed;
      });

      const allEmbeddings: number[][] = [];
      for (let start = 0; start < sanitized.length; start += config.batchSize) {
        const batch = sanitized.slice(start, start + config.batchSize);
        const batchEmbeddings = await requestBatchWithRetry(batch);
        allEmbeddings.push(...batchEmbeddings);
      }
      return allEmbeddings;
    },
  };
}
