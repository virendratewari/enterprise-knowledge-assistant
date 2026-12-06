import type { RunRagEvaluationRequestDto } from "@eka/shared";
import { Router } from "express";
import { z } from "zod";
import { getAuthContext, type RequestContextResolver } from "../../middleware/requestContext.js";
import { ValidationError } from "../../shared/errors.js";
import { sendSuccess } from "../../shared/http.js";
import type { RagService } from "../rag/rag.service.js";
import type { RetrievalService } from "../retrieval/retrieval.service.js";
import { evaluateRagPipeline } from "./ragEvaluation.js";

const evalCaseSchema = z.object({
  id: z.string().trim().min(1).max(100),
  query: z.string().trim().min(1).max(2000),
  expectedDocumentIds: z.array(z.string().uuid()).max(50),
  expectedKeywords: z.array(z.string().trim().min(1).max(120)).max(25).optional(),
  expectInsufficientEvidence: z.boolean().optional(),
});

const runEvaluationBodySchema = z.object({
  mode: z.enum(["semantic", "keyword", "hybrid"]).optional(),
  topK: z.number().int().min(1).max(20).optional(),
  rerank: z.boolean().optional(),
  includeGeneration: z.boolean().optional(),
  cases: z.array(evalCaseSchema).min(1, "At least one evaluation case is required").max(100),
});

export interface EvaluationRouterDeps {
  retrievalService: Pick<RetrievalService, "search">;
  ragService?: Pick<RagService, "answerQuestion">;
  resolveAuthContext: RequestContextResolver;
}

export function createEvaluationRouter(deps: EvaluationRouterDeps): Router {
  const router = Router();

  router.use(deps.resolveAuthContext);

  router.post("/run", async (req, res, next) => {
    try {
      const auth = getAuthContext(res);
      const parsed = runEvaluationBodySchema.safeParse(req.body);
      if (!parsed.success) {
        throw new ValidationError(parsed.error.issues.map((issue) => issue.message).join("; "));
      }

      const payload: RunRagEvaluationRequestDto = {
        cases: parsed.data.cases.map((c) => ({
          id: c.id,
          query: c.query,
          expectedDocumentIds: c.expectedDocumentIds,
          ...(c.expectedKeywords !== undefined ? { expectedKeywords: c.expectedKeywords } : {}),
          ...(c.expectInsufficientEvidence !== undefined
            ? { expectInsufficientEvidence: c.expectInsufficientEvidence }
            : {}),
        })),
        ...(parsed.data.mode !== undefined ? { mode: parsed.data.mode } : {}),
        ...(parsed.data.topK !== undefined ? { topK: parsed.data.topK } : {}),
        ...(parsed.data.rerank !== undefined ? { rerank: parsed.data.rerank } : {}),
        ...(parsed.data.includeGeneration !== undefined
          ? { includeGeneration: parsed.data.includeGeneration }
          : {}),
      };

      const report = await evaluateRagPipeline(
        {
          retrievalService: deps.retrievalService,
          ...(deps.ragService ? { ragService: deps.ragService } : {}),
        },
        auth,
        payload,
      );

      sendSuccess(res, 200, report);
    } catch (error) {
      next(error);
    }
  });

  return router;
}
