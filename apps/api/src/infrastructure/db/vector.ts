export const DEFAULT_EMBEDDING_DIMENSION = 768;

/**
 * Formats and validates an embedding vector as a pgvector literal string (e.g. "[0.1,0.2,...]").
 * Always pass the returned string as a bound parameter ($1::vector), never string-interpolated into SQL.
 */
export function formatPgVectorLiteral(
  embedding: readonly number[],
  expectedDimension = DEFAULT_EMBEDDING_DIMENSION,
): string {
  if (embedding.length !== expectedDimension) {
    throw new Error(
      `Embedding dimension mismatch: expected ${expectedDimension}, received ${embedding.length}`,
    );
  }

  const values: string[] = new Array(embedding.length);
  for (let i = 0; i < embedding.length; i += 1) {
    const value = embedding[i];
    if (value === undefined || !Number.isFinite(value)) {
      throw new Error(`Invalid embedding value at index ${i}: expected finite number`);
    }
    values[i] = String(value);
  }

  return `[${values.join(",")}]`;
}
