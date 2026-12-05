import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createLocalFileStorage } from "../src/infrastructure/storage/fileStorage.js";
import {
  sanitizeFilename,
  validateUploadedFile,
} from "../src/modules/documents/uploadValidation.js";

describe("uploadValidation", () => {
  it("sanitizes filenames with path traversal or control characters", () => {
    expect(sanitizeFilename("../../etc/passwd.txt")).toBe("passwd.txt");
    expect(sanitizeFilename("C:\\Users\\demo\\secret\u0000doc.pdf")).toBe("secretdoc.pdf");
  });

  it("accepts valid TXT, PDF, and DOCX files", () => {
    const txt = validateUploadedFile(
      {
        originalname: "notes.txt",
        mimetype: "text/plain; charset=utf-8",
        size: 11,
        buffer: Buffer.from("hello world", "utf8"),
      },
      1024,
    );
    expect(txt.extension).toBe(".txt");
    expect(txt.mimeType).toBe("text/plain");

    const pdf = validateUploadedFile(
      {
        originalname: "policy.pdf",
        mimetype: "application/pdf",
        size: 9,
        buffer: Buffer.from("%PDF-1.7\n", "ascii"),
      },
      1024,
    );
    expect(pdf.extension).toBe(".pdf");

    const docx = validateUploadedFile(
      {
        originalname: "guide.docx",
        mimetype: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        size: 8,
        buffer: Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x06, 0x00]),
      },
      1024,
    );
    expect(docx.extension).toBe(".docx");
  });

  it("rejects unsupported extensions, MIME mismatches, empty files, and forged headers", () => {
    expect(() =>
      validateUploadedFile(
        {
          originalname: "script.sh",
          mimetype: "text/plain",
          size: 10,
          buffer: Buffer.from("echo hello"),
        },
        1024,
      ),
    ).toThrow(/Unsupported file type/);

    expect(() =>
      validateUploadedFile(
        {
          originalname: "empty.txt",
          mimetype: "text/plain",
          size: 0,
          buffer: Buffer.alloc(0),
        },
        1024,
      ),
    ).toThrow(/must not be empty/);

    expect(() =>
      validateUploadedFile(
        {
          originalname: "fake.pdf",
          mimetype: "application/pdf",
          size: 12,
          buffer: Buffer.from("not-a-pdf-12"),
        },
        1024,
      ),
    ).toThrow(/valid PDF header/);

    expect(() =>
      validateUploadedFile(
        {
          originalname: "binary.txt",
          mimetype: "text/plain",
          size: 5,
          buffer: Buffer.from([0x41, 0x00, 0x42, 0x43, 0x44]),
        },
        1024,
      ),
    ).toThrow(/binary NUL bytes/);
  });
});

describe("createLocalFileStorage", () => {
  it("saves, reads, deletes files, and blocks path traversal", async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), "eka-storage-test-"));
    try {
      const storage = createLocalFileStorage(tempDir);
      await storage.save("org-1/doc.txt", Buffer.from("stored content", "utf8"));
      expect(await storage.exists("org-1/doc.txt")).toBe(true);
      expect((await storage.read("org-1/doc.txt")).toString("utf8")).toBe("stored content");

      await storage.delete("org-1/doc.txt");
      expect(await storage.exists("org-1/doc.txt")).toBe(false);
      await expect(storage.delete("org-1/doc.txt")).resolves.toBeUndefined();

      await expect(storage.save("../escape.txt", Buffer.from("bad"))).rejects.toThrow(
        /escapes configured upload directory/,
      );
      await expect(storage.save("/abs/escape.txt", Buffer.from("bad"))).rejects.toThrow(
        /Invalid storage key/,
      );
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });
});
