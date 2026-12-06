import path from "node:path";
import { ValidationError } from "../../shared/errors.js";

export type SupportedDocumentExtension = ".pdf" | ".docx" | ".txt";

export interface ValidatedUploadFile {
  originalName: string;
  extension: SupportedDocumentExtension;
  mimeType: string;
  sizeBytes: number;
  buffer: Buffer;
}

const EXTENSION_TO_MIME: Record<SupportedDocumentExtension, readonly string[]> = {
  ".pdf": ["application/pdf"],
  ".docx": [
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/octet-stream",
  ],
  ".txt": ["text/plain"],
};

const CANONICAL_MIME: Record<SupportedDocumentExtension, string> = {
  ".pdf": "application/pdf",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".txt": "text/plain",
};

function stripControlChars(input: string): string {
  let result = "";
  for (const ch of input) {
    const code = ch.charCodeAt(0);
    if (code >= 0x20 && code !== 0x7f) {
      result += ch;
    }
  }
  return result;
}

/**
 * Strips path prefixes and control characters from a client-supplied filename.
 */
export function sanitizeFilename(rawName: string): string {
  const base = path.basename(rawName.replace(/\\/g, "/"));
  const cleaned = stripControlChars(base).trim();
  if (cleaned.length === 0 || cleaned === "." || cleaned === "..") {
    return "document";
  }
  return cleaned.slice(0, 255);
}

function normalizeMimeType(rawMime: string): string {
  return rawMime.split(";")[0]?.trim().toLowerCase() ?? "";
}

function assertFileSignature(extension: SupportedDocumentExtension, buffer: Buffer): void {
  if (extension === ".pdf") {
    const header = buffer.subarray(0, 5).toString("ascii");
    if (header !== "%PDF-") {
      throw new ValidationError("File content does not match a valid PDF header");
    }
    return;
  }

  if (extension === ".docx") {
    const isZipHeader =
      buffer.length >= 4 &&
      buffer[0] === 0x50 &&
      buffer[1] === 0x4b &&
      buffer[2] === 0x03 &&
      buffer[3] === 0x04;
    if (!isZipHeader) {
      throw new ValidationError("File content does not match a valid DOCX archive");
    }
    return;
  }

  // Reject binary NUL bytes inside plain text uploads
  if (buffer.includes(0)) {
    throw new ValidationError("Plain text file must not contain binary NUL bytes");
  }
}

export function validateUploadedFile(
  file: {
    originalname: string;
    mimetype: string;
    size: number;
    buffer: Buffer;
  },
  maxBytes: number,
): ValidatedUploadFile {
  const sanitizedName = sanitizeFilename(file.originalname);
  const ext = path.extname(sanitizedName).toLowerCase();

  if (ext !== ".pdf" && ext !== ".docx" && ext !== ".txt") {
    throw new ValidationError("Unsupported file type. Allowed extensions: .pdf, .docx, .txt");
  }

  const normalizedMime = normalizeMimeType(file.mimetype);
  const allowedMimes = EXTENSION_TO_MIME[ext];
  if (!allowedMimes.includes(normalizedMime)) {
    throw new ValidationError(`MIME type "${normalizedMime || "unknown"}" is not valid for ${ext}`);
  }

  if (file.buffer.length === 0 || file.size === 0) {
    throw new ValidationError("Uploaded file must not be empty");
  }

  if (file.buffer.length > maxBytes || file.size > maxBytes) {
    throw new ValidationError(`Uploaded file exceeds maximum allowed size of ${maxBytes} bytes`);
  }

  assertFileSignature(ext, file.buffer);

  return {
    originalName: sanitizedName,
    extension: ext,
    mimeType: CANONICAL_MIME[ext],
    sizeBytes: file.buffer.length,
    buffer: file.buffer,
  };
}
