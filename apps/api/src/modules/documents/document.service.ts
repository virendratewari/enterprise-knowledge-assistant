import { createHash, randomUUID } from "node:crypto";
import type {
  DeleteDocumentResponseData,
  DocumentStatusResponseData,
  DocumentSummaryDto,
  IngestionJobSummaryDto,
  UploadDocumentResponseData,
} from "@eka/shared";
import type { Document, IngestionJob } from "../../generated/prisma/client.js";
import type { FileStorage } from "../../infrastructure/storage/fileStorage.js";
import { ConflictError, NotFoundError } from "../../shared/errors.js";
import type { RequestAuthContext } from "../../middleware/requestContext.js";
import type { DocumentRepository } from "./document.repository.js";
import { validateUploadedFile } from "./uploadValidation.js";

export interface UploadDocumentParams {
  file: {
    originalname: string;
    mimetype: string;
    size: number;
    buffer: Buffer;
  };
  title?: string | undefined;
  isRestricted?: boolean | undefined;
}

export interface DocumentServiceConfig {
  maxUploadBytes: number;
}

function toDocumentSummaryDto(doc: Document): DocumentSummaryDto {
  return {
    id: doc.id,
    organizationId: doc.organizationId,
    uploadedById: doc.uploadedById,
    title: doc.title,
    originalName: doc.originalName,
    mimeType: doc.mimeType,
    sizeBytes: doc.sizeBytes,
    status: doc.status,
    isRestricted: doc.isRestricted,
    errorMessage: doc.errorMessage,
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  };
}

function toIngestionJobSummaryDto(job: IngestionJob): IngestionJobSummaryDto {
  return {
    id: job.id,
    status: job.status,
    attempts: job.attempts,
    errorMessage: job.errorMessage,
    startedAt: job.startedAt ? job.startedAt.toISOString() : null,
    completedAt: job.completedAt ? job.completedAt.toISOString() : null,
    createdAt: job.createdAt.toISOString(),
    updatedAt: job.updatedAt.toISOString(),
  };
}

function deriveDefaultTitle(originalName: string): string {
  const withoutExt = originalName.replace(/\.[^.]+$/, "").trim();
  return withoutExt.length > 0 ? withoutExt : originalName;
}

export function createDocumentService(
  documentRepo: DocumentRepository,
  fileStorage: FileStorage,
  config: DocumentServiceConfig,
) {
  return {
    async uploadDocument(
      auth: RequestAuthContext,
      params: UploadDocumentParams,
    ): Promise<UploadDocumentResponseData> {
      const validated = validateUploadedFile(params.file, config.maxUploadBytes);
      const contentHash = createHash("sha256").update(validated.buffer).digest("hex");

      const existing = await documentRepo.findByContentHashForOrg(auth.organizationId, contentHash);
      if (existing) {
        throw new ConflictError(
          "A document with identical content already exists in this organization",
          {
            existingDocumentId: existing.id,
          },
        );
      }

      const storageKey = `${auth.organizationId}/${randomUUID()}${validated.extension}`;
      const resolvedTitle =
        params.title && params.title.trim().length > 0
          ? params.title.trim()
          : deriveDefaultTitle(validated.originalName);

      await fileStorage.save(storageKey, validated.buffer);

      try {
        const { document, ingestionJob } = await documentRepo.createDocumentWithIngestionJob({
          organizationId: auth.organizationId,
          uploadedById: auth.userId,
          title: resolvedTitle,
          originalName: validated.originalName,
          mimeType: validated.mimeType,
          sizeBytes: validated.sizeBytes,
          contentHash,
          storageKey,
          isRestricted: params.isRestricted ?? false,
        });

        return {
          document: toDocumentSummaryDto(document),
          ingestionJob: {
            id: ingestionJob.id,
            status: ingestionJob.status,
          },
        };
      } catch (error) {
        // Prevent orphaned stored files if database persistence fails
        await fileStorage.delete(storageKey);
        throw error;
      }
    },

    async listDocuments(auth: RequestAuthContext): Promise<DocumentSummaryDto[]> {
      const docs = await documentRepo.listAccessibleForUser(auth.organizationId, auth.userId);
      return docs.map(toDocumentSummaryDto);
    },

    async getDocument(auth: RequestAuthContext, documentId: string): Promise<DocumentSummaryDto> {
      const doc = await documentRepo.findAccessibleById(
        documentId,
        auth.organizationId,
        auth.userId,
      );
      if (!doc) {
        throw new NotFoundError("Document not found");
      }
      return toDocumentSummaryDto(doc);
    },

    async getDocumentStatus(
      auth: RequestAuthContext,
      documentId: string,
    ): Promise<DocumentStatusResponseData> {
      const doc = await documentRepo.findAccessibleById(
        documentId,
        auth.organizationId,
        auth.userId,
      );
      if (!doc) {
        throw new NotFoundError("Document not found");
      }

      const latestJob = await documentRepo.getLatestIngestionJob(doc.id, auth.organizationId);

      return {
        documentId: doc.id,
        status: doc.status,
        errorMessage: doc.errorMessage,
        latestJob: latestJob ? toIngestionJobSummaryDto(latestJob) : null,
      };
    },

    async deleteDocument(
      auth: RequestAuthContext,
      documentId: string,
    ): Promise<DeleteDocumentResponseData> {
      const doc = await documentRepo.findAccessibleById(
        documentId,
        auth.organizationId,
        auth.userId,
      );
      if (!doc) {
        throw new NotFoundError("Document not found");
      }

      const deletedCount = await documentRepo.deleteForOrg(doc.id, auth.organizationId);
      if (deletedCount === 0) {
        throw new NotFoundError("Document not found");
      }

      await fileStorage.delete(doc.storageKey);

      return {
        deleted: true,
        documentId: doc.id,
      };
    },
  };
}

export type DocumentService = ReturnType<typeof createDocumentService>;
