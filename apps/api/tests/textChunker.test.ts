import { describe, expect, it } from "vitest";
import { chunkText, estimateTokenCount } from "../src/modules/ingestion/textChunker.js";

describe("estimateTokenCount", () => {
  it("estimates zero for blank text and positive tokens for non-empty text", () => {
    expect(estimateTokenCount("   ")).toBe(0);
    expect(estimateTokenCount("Enterprise RAG")).toBe(4);
  });
});

describe("chunkText", () => {
  it("splits text into overlapping chunks with sequential indexes and metadata", () => {
    const pages = [
      "Paragraph one introduces the Enterprise Knowledge Assistant architecture and goals.\n\nParagraph two describes PostgreSQL with pgvector storage.",
      "Page two covers Ollama embedding generation and Qwen grounded answering.",
    ];
    const fullText = pages.join("\n\n");

    const chunks = chunkText(fullText, {
      chunkSize: 110,
      chunkOverlap: 20,
      documentTitle: "Architecture Overview",
      mimeType: "application/pdf",
      pages,
    });

    expect(chunks.length).toBeGreaterThanOrEqual(2);
    for (let i = 0; i < chunks.length; i += 1) {
      const chunk = chunks[i]!;
      expect(chunk.chunkIndex).toBe(i);
      expect(chunk.tokenCount).toBeGreaterThan(0);
      expect(chunk.metadata.documentTitle).toBe("Architecture Overview");
      expect(chunk.metadata.mimeType).toBe("application/pdf");
      expect(chunk.metadata.endChar).toBeGreaterThan(chunk.metadata.startChar);
      expect(chunk.metadata.contentHash).toMatch(/^[a-f0-9]{64}$/);
      expect(chunk.metadata.pageNumbers?.length).toBeGreaterThanOrEqual(1);
    }

    // Verify page 2 is attributed to the final chunk
    expect(chunks[chunks.length - 1]!.metadata.pageNumbers).toContain(2);
  });

  it("handles whitespace-only text and validates chunk configuration", () => {
    expect(chunkText("   \n\n ", { chunkSize: 200, chunkOverlap: 20 })).toEqual([]);
    expect(() => chunkText("hello", { chunkSize: 0, chunkOverlap: 0 })).toThrow(
      /chunkSize must be a positive integer/,
    );
    expect(() => chunkText("hello", { chunkSize: 100, chunkOverlap: 100 })).toThrow(
      /chunkOverlap must be a non-negative integer less than chunkSize/,
    );
  });
});
