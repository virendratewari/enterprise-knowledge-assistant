import { describe, expect, it } from "vitest";
import {
  DEFAULT_EMBEDDING_DIMENSION,
  formatPgVectorLiteral,
} from "../src/infrastructure/db/vector.js";

describe("formatPgVectorLiteral", () => {
  it("formats a finite vector matching the expected dimension", () => {
    const vector = [0.25, -0.5, 0.75];
    expect(formatPgVectorLiteral(vector, 3)).toBe("[0.25,-0.5,0.75]");
  });

  it("throws when vector length does not match expected dimension", () => {
    expect(() => formatPgVectorLiteral([0.1, 0.2], DEFAULT_EMBEDDING_DIMENSION)).toThrow(
      /Embedding dimension mismatch/,
    );
  });

  it("throws on non-finite values", () => {
    expect(() => formatPgVectorLiteral([0.1, Number.NaN, 0.3], 3)).toThrow(
      /Invalid embedding value at index 1/,
    );
    expect(() => formatPgVectorLiteral([0.1, Number.POSITIVE_INFINITY, 0.3], 3)).toThrow(
      /Invalid embedding value at index 1/,
    );
  });
});
