import type { DocumentListResponseData, GrantDocumentPermissionRequestDto } from "@eka/shared";
import { Router } from "express";
import multer from "multer";
import { z } from "zod";
import { requireContentWritePermission } from "../../middleware/rbac.js";
import { getAuthContext, type RequestContextResolver } from "../../middleware/requestContext.js";
import { ValidationError } from "../../shared/errors.js";
import { sendSuccess } from "../../shared/http.js";
import type { DocumentService } from "./document.service.js";
import type { IngestionService } from "../ingestion/ingestion.service.js";
import type { IngestionWorker } from "../ingestion/ingestionWorker.js";

const documentIdParamsSchema = z.object({
  id: z.string().uuid("Document ID must be a valid UUID"),
});

const ingestBodySchema = z
  .object({
    force: z.boolean().optional(),
    async: z.boolean().optional(),
  })
  .optional();

const uploadBodySchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  isRestricted: z
    .enum(["true", "false"])
    .transform((value) => value === "true")
    .optional(),
});

const permissionIdParamsSchema = z.object({
  id: z.string().uuid("Document ID must be a valid UUID"),
  permissionId: z.string().uuid("Permission ID must be a valid UUID"),
});

const grantPermissionBodySchema = z
  .object({
    userId: z.string().uuid("userId must be a valid UUID").optional(),
    roleName: z.enum(["ADMIN", "MEMBER", "VIEWER"]).optional(),
    accessLevel: z.enum(["READ", "WRITE", "ADMIN"]).optional(),
  })
  .refine((data) => (data.userId !== undefined) !== (data.roleName !== undefined), {
    message: "Provide exactly one of userId or roleName",
  });

export interface DocumentsRouterDeps {
  documentService: DocumentService;
  ingestionService?: IngestionService;
  ingestionWorker?: Pick<IngestionWorker, "enqueue" | "runAndWait">;
  resolveAuthContext: RequestContextResolver;
  maxUploadBytes: number;
}

function parseDocumentId(rawId: unknown): string {
  const result = documentIdParamsSchema.safeParse({ id: rawId });
  if (!result.success) {
    throw new ValidationError(result.error.issues.map((issue) => issue.message).join("; "));
  }
  return result.data.id;
}

export function createDocumentsRouter(deps: DocumentsRouterDeps): Router {
  const router = Router();
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: deps.maxUploadBytes,
      files: 1,
    },
  });

  router.use(deps.resolveAuthContext);

  router.post(
    "/upload",
    requireContentWritePermission,
    upload.single("file"),
    async (req, res, next) => {
      try {
        const auth = getAuthContext(res);
        if (!req.file) {
          throw new ValidationError('Missing file upload in "file" multipart field');
        }

        const parsedBody = uploadBodySchema.safeParse(req.body);
        if (!parsedBody.success) {
          throw new ValidationError(
            parsedBody.error.issues.map((issue) => issue.message).join("; "),
          );
        }

        const result = await deps.documentService.uploadDocument(auth, {
          file: req.file,
          title: parsedBody.data.title,
          isRestricted: parsedBody.data.isRestricted,
        });

        sendSuccess(res, 201, result);
      } catch (error) {
        next(error);
      }
    },
  );

  router.get("/", async (_req, res, next) => {
    try {
      const auth = getAuthContext(res);
      const documents = await deps.documentService.listDocuments(auth);
      const data: DocumentListResponseData = { documents };
      sendSuccess(res, 200, data);
    } catch (error) {
      next(error);
    }
  });

  router.get("/:id", async (req, res, next) => {
    try {
      const auth = getAuthContext(res);
      const documentId = parseDocumentId(req.params.id);
      const document = await deps.documentService.getDocument(auth, documentId);
      sendSuccess(res, 200, document);
    } catch (error) {
      next(error);
    }
  });

  router.get("/:id/status", async (req, res, next) => {
    try {
      const auth = getAuthContext(res);
      const documentId = parseDocumentId(req.params.id);
      const status = await deps.documentService.getDocumentStatus(auth, documentId);
      sendSuccess(res, 200, status);
    } catch (error) {
      next(error);
    }
  });

  if (deps.ingestionService || deps.ingestionWorker) {
    const ingestionService = deps.ingestionService;
    const ingestionWorker = deps.ingestionWorker;
    router.post("/:id/ingest", requireContentWritePermission, async (req, res, next) => {
      try {
        const auth = getAuthContext(res);
        const documentId = parseDocumentId(req.params.id);
        const parsedBody = ingestBodySchema.safeParse(req.body);
        if (!parsedBody.success) {
          throw new ValidationError(
            parsedBody.error.issues.map((issue) => issue.message).join("; "),
          );
        }

        if (parsedBody.data?.async && ingestionWorker) {
          const queued = await ingestionWorker.enqueue(auth, documentId, {
            force: parsedBody.data.force,
          });
          sendSuccess(res, 202, queued);
          return;
        }

        const result = ingestionWorker
          ? await ingestionWorker.runAndWait(auth, documentId, {
              force: parsedBody.data?.force,
              retryTransient: false,
            })
          : await ingestionService!.ingestDocument(auth, documentId, {
              force: parsedBody.data?.force,
            });
        sendSuccess(res, 200, result);
      } catch (error) {
        next(error);
      }
    });
  }

  router.delete("/:id", requireContentWritePermission, async (req, res, next) => {
    try {
      const auth = getAuthContext(res);
      const documentId = parseDocumentId(req.params.id);
      const deleted = await deps.documentService.deleteDocument(auth, documentId);
      sendSuccess(res, 200, deleted);
    } catch (error) {
      next(error);
    }
  });

  router.get("/:id/permissions", async (req, res, next) => {
    try {
      const auth = getAuthContext(res);
      const documentId = parseDocumentId(req.params.id);
      const result = await deps.documentService.listDocumentPermissions(auth, documentId);
      sendSuccess(res, 200, result);
    } catch (error) {
      next(error);
    }
  });

  router.post("/:id/permissions", requireContentWritePermission, async (req, res, next) => {
    try {
      const auth = getAuthContext(res);
      const documentId = parseDocumentId(req.params.id);
      const parsed = grantPermissionBodySchema.safeParse(req.body);
      if (!parsed.success) {
        throw new ValidationError(parsed.error.issues.map((issue) => issue.message).join("; "));
      }

      const payload: GrantDocumentPermissionRequestDto = {
        ...(parsed.data.userId !== undefined ? { userId: parsed.data.userId } : {}),
        ...(parsed.data.roleName !== undefined ? { roleName: parsed.data.roleName } : {}),
        ...(parsed.data.accessLevel !== undefined ? { accessLevel: parsed.data.accessLevel } : {}),
      };

      const permission = await deps.documentService.grantDocumentPermission(
        auth,
        documentId,
        payload,
      );
      sendSuccess(res, 201, { permission });
    } catch (error) {
      next(error);
    }
  });

  router.delete(
    "/:id/permissions/:permissionId",
    requireContentWritePermission,
    async (req, res, next) => {
      try {
        const auth = getAuthContext(res);
        const parsedParams = permissionIdParamsSchema.safeParse({
          id: req.params.id,
          permissionId: req.params.permissionId,
        });
        if (!parsedParams.success) {
          throw new ValidationError(
            parsedParams.error.issues.map((issue) => issue.message).join("; "),
          );
        }

        const result = await deps.documentService.revokeDocumentPermission(
          auth,
          parsedParams.data.id,
          parsedParams.data.permissionId,
        );
        sendSuccess(res, 200, result);
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}
