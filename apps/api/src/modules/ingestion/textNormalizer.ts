/**
 * Strips BOM and ASCII control characters (except \n, \r, \t) without control-char regex warnings.
 */
function stripUnsafeControlCharacters(input: string): string {
  let output = "";
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    if (code === 0xfeff) {
      continue;
    }
    if (code === 0x09 || code === 0x0a || code === 0x0d || (code >= 0x20 && code !== 0x7f)) {
      output += input[i];
    }
  }
  return output;
}

/**
 * Normalizes extracted document text for consistent chunking and embedding generation.
 */
export function normalizeExtractedText(rawText: string): string {
  if (rawText.length === 0) {
    return "";
  }

  const cleaned = stripUnsafeControlCharacters(rawText).normalize("NFKC");
  const unixLineEndings = cleaned.replace(/\r\n?/g, "\n");

  const normalizedLines = unixLineEndings
    .split("\n")
    .map((line) => line.replace(/[ \t\f\v]+/g, " ").trim());

  return normalizedLines
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
