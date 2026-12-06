import { createHash, randomUUID } from "node:crypto";
import type {
  DeleteDocumentPermissionResponseData,
  DeleteDocumentResponseData,
  DocumentPermissionDto,
  DocumentPermissionListResponseData,
  DocumentStatusResponseData,
  DocumentSummaryDto,
  GrantDocumentPermissionRequestDto,
  IngestionJobSummaryDto,
  UploadDocumentResponseData,
} from "@eka/shared";
import type { Document, IngestionJob } from "../../generated/prisma/client.js";
import type { FileStorage } from "../../infrastructure/storage/fileStorage.js";
import { isAdmin } from "../../middleware/rbac.js";
import type { RequestAuthContext } from "../../middleware/requestContext.js";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../../shared/errors.js";
import type { AuditService } from "../audit/audit.service.js";
import type { OrganizationRepository } from "../organizations/organization.repository.js";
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
  orgRepo?: Pick<OrganizationRepository, "ensureRole" | "getUserMembership">;
  auditService?: Pick<AuditService, "recordEvent">;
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

        await config.auditService?.recordEvent({
          organizationId: auth.organizationId,
          userId: auth.userId,
          action: "DOCUMENT_UPLOADED",
          resourceType: "document",
          resourceId: document.id,
          metadata: {
            title: document.title,
            originalName: document.originalName,
            isRestricted: document.isRestricted,
          },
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

      if (doc.uploadedById !== auth.userId && !isAdmin(auth)) {
        throw new ForbiddenError(
          "Only the document uploader or an organization admin can delete this document",
        );
      }

      const deletedCount = await documentRepo.deleteForOrg(doc.id, auth.organizationId);
      if (deletedCount === 0) {
        throw new NotFoundError("Document not found");
      }

      await fileStorage.delete(doc.storageKey);

      await config.auditService?.recordEvent({
        organizationId: auth.organizationId,
        userId: auth.userId,
        action: "DOCUMENT_DELETED",
        resourceType: "document",
        resourceId: doc.id,
        metadata: {
          title: doc.title,
        },
      });

      return {
        deleted: true,
        documentId: doc.id,
      };
    },

    async listDocumentPermissions(
      auth: RequestAuthContext,
      documentId: string,
    ): Promise<DocumentPermissionListResponseData> {
      const doc = await documentRepo.findByIdForOrg(documentId, auth.organizationId);
      if (!doc) {
        throw new NotFoundError("Document not found");
      }
      if (doc.uploadedById !== auth.userId && !isAdmin(auth)) {
        throw new ForbiddenError(
          "Only the document uploader or an organization admin can manage permissions",
        );
      }

      const rows = await documentRepo.listPermissionsForDocument(doc.id, auth.organizationId);
      const permissions: DocumentPermissionDto[] = rows.map((row) => ({
        id: row.id,
        documentId: row.documentId,
        organizationId: row.organizationId,
        userId: row.userId,
        userEmail: row.user?.email ?? null,
        userName: row.user?.name ?? null,
        roleId: row.roleId,
        roleName: row.role?.name ?? null,
        accessLevel: row.accessLevel,
        createdAt: row.createdAt.toISOString(),
      }));

      return {
        documentId: doc.id,
        permissions,
      };
    },

    async grantDocumentPermission(
      auth: RequestAuthContext,
      documentId: string,
      input: GrantDocumentPermissionRequestDto,
    ): Promise<DocumentPermissionDto> {
      const doc = await documentRepo.findByIdForOrg(documentId, auth.organizationId);
      if (!doc) {
        throw new NotFoundError("Document not found");
      }
      if (doc.uploadedById !== auth.userId && !isAdmin(auth)) {
        throw new ForbiddenError(
          "Only the document uploader or an organization admin can manage permissions",
        );
      }

      const hasUser = input.userId !== undefined;
      const hasRole = input.roleName !== undefined;
      if (hasUser === hasRole) {
        throw new ValidationError("Specify exactly one of userId or roleName");
      }

      let roleId: string | undefined;
      if (input.roleName) {
        if (!config.orgRepo) {
          throw new ValidationError("Role repository is not configured");
        }
        const role = await config.orgRepo.ensureRole({ name: input.roleName });
        roleId = role.id;
      }

      if (input.userId && config.orgRepo) {
        const targetMembership = await config.orgRepo.getUserMembership(
          input.userId,
          auth.organizationId,
        );
        if (!targetMembership) {
          throw new NotFoundError("Target user is not a member of this organization");
        }
      }

      const permission = await documentRepo.upsertPermission({
        documentId: doc.id,
        organizationId: auth.organizationId,
        ...(input.userId !== undefined ? { userId: input.userId } : {}),
        ...(roleId !== undefined ? { roleId } : {}),
        ...(input.accessLevel !== undefined ? { accessLevel: input.accessLevel } : {}),
      });

      await config.auditService?.recordEvent({
        organizationId: auth.organizationId,
        userId: auth.userId,
        action: "DOCUMENT_PERMISSION_GRANTED",
        resourceType: "document_permission",
        resourceId: permission.id,
        metadata: {
          documentId: doc.id,
          targetUserId: permission.userId,
          targetRoleName: permission.role?.name ?? null,
          accessLevel: permission.accessLevel,
        },
      });

      return {
        id: permission.id,
        documentId: permission.documentId,
        organizationId: permission.organizationId,
        userId: permission.userId,
        userEmail: permission.user?.email ?? null,
        userName: permission.user?.name ?? null,
        roleId: permission.roleId,
        roleName: permission.role?.name ?? null,
        accessLevel: permission.accessLevel,
        createdAt: permission.createdAt.toISOString(),
      };
    },

    async revokeDocumentPermission(
      auth: RequestAuthContext,
      documentId: string,
      permissionId: string,
    ): Promise<DeleteDocumentPermissionResponseData> {
      const doc = await documentRepo.findByIdForOrg(documentId, auth.organizationId);
      if (!doc) {
        throw new NotFoundError("Document not found");
      }
      if (doc.uploadedById !== auth.userId && !isAdmin(auth)) {
        throw new ForbiddenError(
          "Only the document uploader or an organization admin can manage permissions",
        );
      }

      const deleted = await documentRepo.deletePermission(
        permissionId,
        doc.id,
        auth.organizationId,
      );
      if (deleted === 0) {
        throw new NotFoundError("Document permission not found");
      }

      await config.auditService?.recordEvent({
        organizationId: auth.organizationId,
        userId: auth.userId,
        action: "DOCUMENT_PERMISSION_REVOKED",
        resourceType: "document_permission",
        resourceId: permissionId,
        metadata: { documentId: doc.id },
      });

      return {
        deleted: true,
        permissionId,
      };
    },
  };
}

export type DocumentService = ReturnType<typeof createDocumentService>;
