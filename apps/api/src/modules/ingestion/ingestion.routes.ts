import type { IngestionTelemetryResponseData } from "@eka/shared";
import { Router } from "express";
import { getAuthContext, type RequestContextResolver } from "../../middleware/requestContext.js";
import { sendSuccess } from "../../shared/http.js";
import type { DocumentRepository } from "../documents/document.repository.js";
import type { IngestionWorker } from "./ingestionWorker.js";

export interface IngestionRouterDeps {
  ingestionWorker: Pick<IngestionWorker, "getTelemetry">;
  documentRepo: Pick<DocumentRepository, "countIngestionJobsByStatusForOrg">;
  resolveAuthContext: RequestContextResolver;
}

export function createIngestionRouter(deps: IngestionRouterDeps): Router {
  const router = Router();

  router.use(deps.resolveAuthContext);

  router.get("/telemetry", async (_req, res, next) => {
    try {
      const auth = getAuthContext(res);
      const [worker, organization] = await Promise.all([
        Promise.resolve(deps.ingestionWorker.getTelemetry()),
        deps.documentRepo.countIngestionJobsByStatusForOrg(auth.organizationId),
      ]);

      const data: IngestionTelemetryResponseData = {
        worker,
        organization,
      };
      sendSuccess(res, 200, data);
    } catch (error) {
      next(error);
    }
  });

  return router;
}
