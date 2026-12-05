import type { IngestDocumentResponseData } from "@eka/shared";
import type { Prisma } from "../../generated/prisma/client.js";
import type { FileStorage } from "../../infrastructure/storage/fileStorage.js";
import type { RequestAuthContext } from "../../middleware/requestContext.js";
import { ConflictError, DocumentExtractionError, NotFoundError } from "../../shared/errors.js";
import type { DocumentRepository } from "../documents/document.repository.js";
import { chunkText } from "./textChunker.js";
import type { DocumentTextExtractor } from "./textExtractor.js";

export interface IngestionServiceConfig {
  chunkSize: number;
  chunkOverlap: number;
}

export interface IngestDocumentOptions {
  force?: boolean | undefined;
}

export function createIngestionService(
  documentRepo: DocumentRepository,
  fileStorage: FileStorage,
  textExtractor: DocumentTextExtractor,
  config: IngestionServiceConfig,
) {
  return {
    async ingestDocument(
      auth: RequestAuthContext,
      documentId: string,
      options?: IngestDocumentOptions,
    ): Promise<IngestDocumentResponseData> {
      const doc = await documentRepo.findAccessibleById(
        documentId,
        auth.organizationId,
        auth.userId,
      );
      if (!doc) {
        throw new NotFoundError("Document not found");
      }

      const latestJob = await documentRepo.getLatestIngestionJob(doc.id, auth.organizationId);
      if (latestJob?.status === "PROCESSING") {
        throw new ConflictError("Document ingestion is already in progress");
      }

      const existingChunkCount = await documentRepo.countChunksForDocument(
        doc.id,
        auth.organizationId,
      );
      if (doc.status === "READY" && existingChunkCount > 0 && !options?.force) {
        return {
          documentId: doc.id,
          jobId: latestJob?.id ?? "",
          status: "READY",
          chunkCount: existingChunkCount,
          skipped: true,
          errorMessage: null,
        };
      }

      const job =
        latestJob?.status === "QUEUED"
          ? latestJob
          : await documentRepo.createIngestionJob(doc.id, auth.organizationId);

      await documentRepo.markIngestionProcessing(doc.id, auth.organizationId, job.id);

      try {
        const fileBuffer = await fileStorage.read(doc.storageKey);
        const extracted = await textExtractor.extract(fileBuffer, doc.mimeType);
        const chunks = chunkText(extracted.text, {
          chunkSize: config.chunkSize,
          chunkOverlap: config.chunkOverlap,
          documentTitle: doc.title,
          mimeType: doc.mimeType,
          pages: extracted.pages,
        });

        if (chunks.length === 0) {
          throw new DocumentExtractionError(
            "Document yielded zero text chunks after normalization",
          );
        }

        await documentRepo.replaceChunksAndMarkReady({
          documentId: doc.id,
          organizationId: auth.organizationId,
          jobId: job.id,
          chunks: chunks.map((chunk) => ({
            chunkIndex: chunk.chunkIndex,
            content: chunk.content,
            tokenCount: chunk.tokenCount,
            metadata: chunk.metadata as unknown as Prisma.InputJsonValue,
          })),
        });

        return {
          documentId: doc.id,
          jobId: job.id,
          status: "READY",
          chunkCount: chunks.length,
          skipped: false,
          errorMessage: null,
        };
      } catch (error) {
        const message = error instanceof Error ? error.message : "Document ingestion failed";
        await documentRepo.markIngestionFailed(doc.id, auth.organizationId, job.id, message);
        throw error;
      }
    },
  };
}

export type IngestionService = ReturnType<typeof createIngestionService>;
