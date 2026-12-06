import type { RetrievalSearchRequestDto } from "@eka/shared";
import { Router } from "express";
import { z } from "zod";
import { getAuthContext, type RequestContextResolver } from "../../middleware/requestContext.js";
import { ValidationError } from "../../shared/errors.js";
import { sendSuccess } from "../../shared/http.js";
import type { RetrievalService } from "./retrieval.service.js";

const searchBodySchema = z.object({
  query: z.string().trim().min(1, "Query is required").max(2000, "Query is too long"),
  mode: z.enum(["semantic", "keyword", "hybrid"]).optional(),
  topK: z.number().int().min(1).max(100).optional(),
  minSimilarity: z.number().min(-1).max(1).optional(),
  documentIds: z.array(z.string().uuid()).max(50).optional(),
  rerank: z.boolean().optional(),
});

export interface RetrievalRouterDeps {
  retrievalService: RetrievalService;
  resolveAuthContext: RequestContextResolver;
}

export function createRetrievalRouter(deps: RetrievalRouterDeps): Router {
  const router = Router();

  router.use(deps.resolveAuthContext);

  router.post("/search", async (req, res, next) => {
    try {
      const auth = getAuthContext(res);
      const parsed = searchBodySchema.safeParse(req.body);
      if (!parsed.success) {
        throw new ValidationError(parsed.error.issues.map((issue) => issue.message).join("; "));
      }

      const payload: RetrievalSearchRequestDto = {
        query: parsed.data.query,
        ...(parsed.data.mode !== undefined ? { mode: parsed.data.mode } : {}),
        ...(parsed.data.topK !== undefined ? { topK: parsed.data.topK } : {}),
        ...(parsed.data.minSimilarity !== undefined
          ? { minSimilarity: parsed.data.minSimilarity }
          : {}),
        ...(parsed.data.documentIds !== undefined ? { documentIds: parsed.data.documentIds } : {}),
        ...(parsed.data.rerank !== undefined ? { rerank: parsed.data.rerank } : {}),
      };

      const result = await deps.retrievalService.search(auth, payload);
      sendSuccess(res, 200, result);
    } catch (error) {
      next(error);
    }
  });

  return router;
}
