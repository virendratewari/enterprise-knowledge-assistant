import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { createDocumentTextExtractor } from "../src/modules/ingestion/textExtractor.js";
import { DocumentExtractionError } from "../src/shared/errors.js";

function buildMinimalPdfBuffer(textContent: string): Buffer {
  const escapedText = textContent
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)");
  const streamBody = `BT\n/F1 12 Tf\n72 720 Td\n(${escapedText}) Tj\nET\n`;

  const objects = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n",
    `4 0 obj\n<< /Length ${Buffer.byteLength(streamBody, "ascii")} >>\nstream\n${streamBody}endstream\nendobj\n`,
    "5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
  ];

  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, "ascii"));
    pdf += obj;
  }

  const xrefStart = Buffer.byteLength(pdf, "ascii");
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) {
    pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;

  return Buffer.from(pdf, "ascii");
}

async function buildMinimalDocxBuffer(paragraphs: string[]): Promise<Buffer> {
  const zip = new JSZip();
  zip.file(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`,
  );
  zip.file(
    "_rels/.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`,
  );

  const paragraphXml = paragraphs
    .map(
      (text) =>
        `<w:p><w:r><w:t>${text.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</w:t></w:r></w:p>`,
    )
    .join("");

  zip.file(
    "word/document.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>${paragraphXml}</w:body>
</w:document>`,
  );

  return zip.generateAsync({ type: "nodebuffer" });
}

describe("createDocumentTextExtractor", () => {
  const extractor = createDocumentTextExtractor();

  it("extracts and normalizes plain text files", async () => {
    const result = await extractor.extract(
      Buffer.from("\uFEFFEnterprise   RAG\r\n\r\n\r\nArchitecture", "utf8"),
      "text/plain; charset=utf-8",
    );

    expect(result.text).toBe("Enterprise RAG\n\nArchitecture");
    expect(result.metadata).toEqual({
      mimeType: "text/plain",
      characterCount: "Enterprise RAG\n\nArchitecture".length,
    });
  });

  it("extracts text and page metadata from valid PDF documents", async () => {
    const pdfBuffer = buildMinimalPdfBuffer("Hello Enterprise Knowledge Assistant");
    const result = await extractor.extract(pdfBuffer, "application/pdf");

    expect(result.text).toContain("Hello Enterprise Knowledge Assistant");
    expect(result.metadata.mimeType).toBe("application/pdf");
    expect(result.metadata.pageCount).toBe(1);
    expect(result.pages).toHaveLength(1);
  });

  it("extracts text from valid DOCX documents", async () => {
    const docxBuffer = await buildMinimalDocxBuffer([
      "Section 1: Overview",
      "PostgreSQL pgvector stores 768-dim vectors.",
    ]);

    const result = await extractor.extract(
      docxBuffer,
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    );

    expect(result.text).toContain("Section 1: Overview");
    expect(result.text).toContain("PostgreSQL pgvector stores 768-dim vectors.");
    expect(result.metadata.mimeType).toBe(
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    );
  });

  it("fails gracefully on empty, binary, corrupted, or unsupported inputs", async () => {
    await expect(extractor.extract(Buffer.alloc(0), "text/plain")).rejects.toThrow(
      DocumentExtractionError,
    );

    await expect(extractor.extract(Buffer.from("   \n\t "), "text/plain")).rejects.toThrow(
      /No extractable text/,
    );

    await expect(extractor.extract(Buffer.from([0xff, 0xfe, 0xfd]), "text/plain")).rejects.toThrow(
      /not valid UTF-8/,
    );

    await expect(
      extractor.extract(Buffer.from("%PDF-1.4\ncorrupted-body", "ascii"), "application/pdf"),
    ).rejects.toThrow(DocumentExtractionError);

    const emptyPdf = buildMinimalPdfBuffer("");
    await expect(extractor.extract(emptyPdf, "application/pdf")).rejects.toThrow(
      /No extractable text found in PDF/,
    );

    await expect(
      extractor.extract(
        Buffer.from("not-a-zip-archive", "utf8"),
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      ),
    ).rejects.toThrow(DocumentExtractionError);

    await expect(extractor.extract(Buffer.from("{}", "utf8"), "application/json")).rejects.toThrow(
      /Unsupported MIME type/,
    );
  });
});
