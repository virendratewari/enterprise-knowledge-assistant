import mammoth from "mammoth";
import { extractText } from "unpdf";
import { DocumentExtractionError } from "../../shared/errors.js";
import { normalizeExtractedText } from "./textNormalizer.js";

export interface ExtractedDocumentMetadata {
  mimeType: string;
  characterCount: number;
  pageCount?: number;
  warnings?: string[];
}

export interface ExtractedDocumentText {
  text: string;
  pages?: string[];
  metadata: ExtractedDocumentMetadata;
}

export interface DocumentTextExtractor {
  extract(buffer: Buffer, mimeType: string): Promise<ExtractedDocumentText>;
}

const PDF_MIME = "application/pdf";
const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const TXT_MIME = "text/plain";

const utf8Decoder = new TextDecoder("utf-8", { fatal: true });

function normalizeMime(mimeType: string): string {
  return mimeType.split(";")[0]?.trim().toLowerCase() ?? "";
}

async function extractFromTextBuffer(buffer: Buffer): Promise<ExtractedDocumentText> {
  if (buffer.includes(0)) {
    throw new DocumentExtractionError("Text document contains binary NUL bytes");
  }

  let decoded: string;
  try {
    decoded = utf8Decoder.decode(buffer);
  } catch {
    throw new DocumentExtractionError("Text document is not valid UTF-8");
  }

  const normalized = normalizeExtractedText(decoded);
  if (normalized.length === 0) {
    throw new DocumentExtractionError("No extractable text found in text document");
  }

  return {
    text: normalized,
    metadata: {
      mimeType: TXT_MIME,
      characterCount: normalized.length,
    },
  };
}

async function extractFromPdfBuffer(buffer: Buffer): Promise<ExtractedDocumentText> {
  let result: { totalPages: number; text: string[] };
  try {
    result = await extractText(new Uint8Array(buffer), { mergePages: false });
  } catch (error) {
    throw new DocumentExtractionError(
      `Failed to parse PDF document: ${error instanceof Error ? error.message : "corrupted PDF"}`,
    );
  }

  const normalizedPages = result.text
    .map((pageText) => normalizeExtractedText(pageText))
    .filter((pageText) => pageText.length > 0);

  const combinedText = normalizedPages.join("\n\n").trim();
  if (combinedText.length === 0) {
    throw new DocumentExtractionError("No extractable text found in PDF document");
  }

  return {
    text: combinedText,
    pages: normalizedPages,
    metadata: {
      mimeType: PDF_MIME,
      pageCount: result.totalPages,
      characterCount: combinedText.length,
    },
  };
}

async function extractFromDocxBuffer(buffer: Buffer): Promise<ExtractedDocumentText> {
  let result: { value: string; messages: Array<{ type: string; message: string }> };
  try {
    result = await mammoth.extractRawText({ buffer });
  } catch (error) {
    throw new DocumentExtractionError(
      `Failed to parse DOCX document: ${error instanceof Error ? error.message : "corrupted DOCX"}`,
    );
  }

  const normalized = normalizeExtractedText(result.value);
  if (normalized.length === 0) {
    throw new DocumentExtractionError("No extractable text found in DOCX document");
  }

  const warnings = result.messages.map((msg) => msg.message.trim()).filter((msg) => msg.length > 0);

  const metadata: ExtractedDocumentMetadata = {
    mimeType: DOCX_MIME,
    characterCount: normalized.length,
  };
  if (warnings.length > 0) {
    metadata.warnings = warnings;
  }

  return {
    text: normalized,
    metadata,
  };
}

type FormatHandler = (buffer: Buffer) => Promise<ExtractedDocumentText>;

const FORMAT_HANDLERS: Record<string, FormatHandler> = {
  [TXT_MIME]: extractFromTextBuffer,
  [PDF_MIME]: extractFromPdfBuffer,
  [DOCX_MIME]: extractFromDocxBuffer,
};

export function createDocumentTextExtractor(): DocumentTextExtractor {
  return {
    async extract(buffer: Buffer, mimeType: string): Promise<ExtractedDocumentText> {
      if (buffer.length === 0) {
        throw new DocumentExtractionError("Cannot extract text from an empty file");
      }

      const canonicalMime = normalizeMime(mimeType);
      const handler = FORMAT_HANDLERS[canonicalMime];
      if (!handler) {
        throw new DocumentExtractionError(
          `Unsupported MIME type for extraction: ${canonicalMime || "unknown"}`,
        );
      }

      return handler(buffer);
    },
  };
}
