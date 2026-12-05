import { describe, expect, it } from "vitest";
import { normalizeExtractedText } from "../src/modules/ingestion/textNormalizer.js";

describe("normalizeExtractedText", () => {
  it("normalizes BOM, CRLF line endings, Unicode ligatures, and whitespace", () => {
    const raw = "\uFEFF  First\t\tline  \r\n\r\n\r\n\r\n  Conﬁguration   guide \r\n\u0000";
    expect(normalizeExtractedText(raw)).toBe("First line\n\nConfiguration guide");
  });

  it("returns empty string for whitespace-only input", () => {
    expect(normalizeExtractedText("   \r\n\t  \n  ")).toBe("");
    expect(normalizeExtractedText("")).toBe("");
  });
});
