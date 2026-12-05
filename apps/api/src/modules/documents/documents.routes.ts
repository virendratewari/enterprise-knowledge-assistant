import type { DocumentListResponseData } from "@eka/shared";
import { Router } from "express";
import multer from "multer";
import { z } from "zod";
import { getAuthContext, type RequestContextResolver } from "../../middleware/requestContext.js";
import { ValidationError } from "../../shared/errors.js";
import { sendSuccess } from "../../shared/http.js";
import type { DocumentService } from "./document.service.js";
import type { IngestionService } from "../ingestion/ingestion.service.js";

const documentIdParamsSchema = z.object({
  id: z.string().uuid("Document ID must be a valid UUID"),
});

const ingestBodySchema = z
  .object({
    force: z.boolean().optional(),
  })
  .optional();

const uploadBodySchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  isRestricted: z
    .enum(["true", "false"])
    .transform((value) => value === "true")
    .optional(),
});

export interface DocumentsRouterDeps {
  documentService: DocumentService;
  ingestionService?: IngestionService;
  resolveAuthContext: RequestContextResolver;
  maxUploadBytes: number;
}

function parseDocumentId(rawId: string | undefined): string {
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

  router.post("/upload", upload.single("file"), async (req, res, next) => {
    try {
      const auth = getAuthContext(res);
      if (!req.file) {
        throw new ValidationError('Missing file upload in "file" multipart field');
      }

      const parsedBody = uploadBodySchema.safeParse(req.body);
      if (!parsedBody.success) {
        throw new ValidationError(parsedBody.error.issues.map((issue) => issue.message).join("; "));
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
  });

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

  if (deps.ingestionService) {
    const ingestionService = deps.ingestionService;
    router.post("/:id/ingest", async (req, res, next) => {
      try {
        const auth = getAuthContext(res);
        const documentId = parseDocumentId(req.params.id);
        const parsedBody = ingestBodySchema.safeParse(req.body);
        if (!parsedBody.success) {
          throw new ValidationError(
            parsedBody.error.issues.map((issue) => issue.message).join("; "),
          );
        }

        const result = await ingestionService.ingestDocument(auth, documentId, {
          force: parsedBody.data?.force,
        });
        sendSuccess(res, 200, result);
      } catch (error) {
        next(error);
      }
    });
  }

  router.delete("/:id", async (req, res, next) => {
    try {
      const auth = getAuthContext(res);
      const documentId = parseDocumentId(req.params.id);
      const deleted = await deps.documentService.deleteDocument(auth, documentId);
      sendSuccess(res, 200, deleted);
    } catch (error) {
      next(error);
    }
  });

  return router;
}
