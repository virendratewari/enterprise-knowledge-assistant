import { createHash } from "node:crypto";

export interface ChunkerOptions {
  chunkSize: number;
  chunkOverlap: number;
  documentTitle?: string | undefined;
  mimeType?: string | undefined;
  pages?: readonly string[] | undefined;
}

export interface TextChunkMetadata {
  documentTitle?: string;
  mimeType?: string;
  startChar: number;
  endChar: number;
  pageNumbers?: number[];
  contentHash: string;
}

export interface TextChunk {
  chunkIndex: number;
  content: string;
  tokenCount: number;
  metadata: TextChunkMetadata;
}

const SEPARATORS = ["\n\n", "\n", ". ", " ", ""] as const;

export function estimateTokenCount(text: string): number {
  const trimmed = text.trim();
  if (trimmed.length === 0) {
    return 0;
  }
  return Math.max(1, Math.ceil(trimmed.length / 4));
}

function splitBySeparator(text: string, separator: string): string[] {
  if (separator === "") {
    return Array.from(text);
  }
  const parts = text.split(separator);
  const result: string[] = [];
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i] ?? "";
    const withSep = i < parts.length - 1 ? `${part}${separator}` : part;
    if (withSep.length > 0) {
      result.push(withSep);
    }
  }
  return result;
}

function recursiveSplit(text: string, maxChunkSize: number, separatorIndex = 0): string[] {
  if (text.length <= maxChunkSize) {
    return text.trim().length > 0 ? [text] : [];
  }

  const separator = SEPARATORS[separatorIndex];
  if (separator === undefined) {
    const hardChunks: string[] = [];
    for (let offset = 0; offset < text.length; offset += maxChunkSize) {
      const slice = text.slice(offset, offset + maxChunkSize);
      if (slice.trim().length > 0) {
        hardChunks.push(slice);
      }
    }
    return hardChunks;
  }

  const parts = splitBySeparator(text, separator);
  if (parts.length <= 1) {
    return recursiveSplit(text, maxChunkSize, separatorIndex + 1);
  }

  const segments: string[] = [];
  let buffer = "";

  for (const part of parts) {
    if (part.length > maxChunkSize) {
      if (buffer.trim().length > 0) {
        segments.push(buffer);
        buffer = "";
      }
      segments.push(...recursiveSplit(part, maxChunkSize, separatorIndex + 1));
      continue;
    }

    if (buffer.length + part.length <= maxChunkSize) {
      buffer += part;
    } else {
      if (buffer.trim().length > 0) {
        segments.push(buffer);
      }
      buffer = part;
    }
  }

  if (buffer.trim().length > 0) {
    segments.push(buffer);
  }

  return segments;
}

interface PageRange {
  pageNumber: number;
  startChar: number;
  endChar: number;
}

function buildPageRanges(pages: readonly string[] | undefined): PageRange[] {
  if (!pages || pages.length === 0) {
    return [];
  }

  const ranges: PageRange[] = [];
  let cursor = 0;
  for (let i = 0; i < pages.length; i += 1) {
    const pageText = pages[i] ?? "";
    const startChar = cursor;
    const endChar = startChar + pageText.length;
    ranges.push({
      pageNumber: i + 1,
      startChar,
      endChar,
    });
    cursor = endChar + 2; // Joined with "\n\n"
  }
  return ranges;
}

function findOverlappingPages(
  startChar: number,
  endChar: number,
  ranges: readonly PageRange[],
): number[] {
  if (ranges.length === 0) {
    return [];
  }
  const matched: number[] = [];
  for (const range of ranges) {
    if (range.endChar > startChar && range.startChar < endChar) {
      matched.push(range.pageNumber);
    }
  }
  return matched;
}

/**
 * Splits normalized document text into overlapping chunks with deterministic metadata.
 */
export function chunkText(text: string, options: ChunkerOptions): TextChunk[] {
  const { chunkSize, chunkOverlap } = options;
  if (!Number.isInteger(chunkSize) || chunkSize <= 0) {
    throw new Error("chunkSize must be a positive integer");
  }
  if (!Number.isInteger(chunkOverlap) || chunkOverlap < 0 || chunkOverlap >= chunkSize) {
    throw new Error("chunkOverlap must be a non-negative integer less than chunkSize");
  }

  const normalized = text.trim();
  if (normalized.length === 0) {
    return [];
  }

  const baseSegments = recursiveSplit(normalized, chunkSize);
  const pageRanges = buildPageRanges(options.pages);
  const chunks: TextChunk[] = [];

  let cursor = 0;
  for (let i = 0; i < baseSegments.length; i += 1) {
    const rawSegment = baseSegments[i] ?? "";
    const foundAt = normalized.indexOf(rawSegment, Math.max(0, cursor - chunkOverlap));
    const segmentStart = foundAt >= 0 ? foundAt : cursor;
    const segmentEnd = Math.min(normalized.length, segmentStart + rawSegment.length);

    let windowStart = segmentStart;
    if (i > 0 && chunkOverlap > 0) {
      const candidateStart = Math.max(0, segmentStart - chunkOverlap);
      const roomLeft = chunkSize - rawSegment.length;
      const overlapUsed = Math.min(chunkOverlap, Math.max(0, roomLeft));
      windowStart = Math.max(candidateStart, segmentStart - overlapUsed);
    }

    const content = normalized.slice(windowStart, segmentEnd).trim();
    cursor = segmentEnd;

    if (content.length === 0) {
      continue;
    }

    const previous = chunks[chunks.length - 1];
    if (previous && previous.content === content) {
      continue;
    }

    const metadata: TextChunkMetadata = {
      startChar: windowStart,
      endChar: segmentEnd,
      contentHash: createHash("sha256").update(content).digest("hex"),
    };
    if (options.documentTitle !== undefined) {
      metadata.documentTitle = options.documentTitle;
    }
    if (options.mimeType !== undefined) {
      metadata.mimeType = options.mimeType;
    }

    const pageNumbers = findOverlappingPages(windowStart, segmentEnd, pageRanges);
    if (pageNumbers.length > 0) {
      metadata.pageNumbers = pageNumbers;
    }

    chunks.push({
      chunkIndex: chunks.length,
      content,
      tokenCount: estimateTokenCount(content),
      metadata,
    });
  }

  return chunks;
}
