import type { RagQueryRequestDto } from "@eka/shared";
import { Router } from "express";
import { z } from "zod";
import { getAuthContext, type RequestContextResolver } from "../../middleware/requestContext.js";
import { ValidationError } from "../../shared/errors.js";
import { sendSuccess } from "../../shared/http.js";
import type { RagService } from "./rag.service.js";

const askBodySchema = z.object({
  query: z.string().trim().min(1, "Query is required").max(2000, "Query is too long"),
  mode: z.enum(["semantic", "keyword", "hybrid"]).optional(),
  topK: z.number().int().min(1).max(100).optional(),
  minSimilarity: z.number().min(-1).max(1).optional(),
  documentIds: z.array(z.string().uuid()).max(50).optional(),
});

export interface RagRouterDeps {
  ragService: RagService;
  resolveAuthContext: RequestContextResolver;
}

export function createRagRouter(deps: RagRouterDeps): Router {
  const router = Router();

  router.use(deps.resolveAuthContext);

  router.post("/ask", async (req, res, next) => {
    try {
      const auth = getAuthContext(res);
      const parsed = askBodySchema.safeParse(req.body);
      if (!parsed.success) {
        throw new ValidationError(parsed.error.issues.map((issue) => issue.message).join("; "));
      }

      const payload: RagQueryRequestDto = {
        query: parsed.data.query,
        ...(parsed.data.mode !== undefined ? { mode: parsed.data.mode } : {}),
        ...(parsed.data.topK !== undefined ? { topK: parsed.data.topK } : {}),
        ...(parsed.data.minSimilarity !== undefined
          ? { minSimilarity: parsed.data.minSimilarity }
          : {}),
        ...(parsed.data.documentIds !== undefined ? { documentIds: parsed.data.documentIds } : {}),
      };

      const result = await deps.ragService.answerQuestion(auth, payload);
      sendSuccess(res, 200, result);
    } catch (error) {
      next(error);
    }
  });

  return router;
}
