import type { DependencyCheckResult, HealthResponseData, ReadinessResponseData } from "@eka/shared";
import { Router } from "express";
import { sendSuccess } from "../../shared/http.js";

export interface HealthRouterDeps {
  serviceName: string;
  environment: string;
  checkDatabase: () => Promise<DependencyCheckResult>;
  checkOllama: () => Promise<DependencyCheckResult>;
}

export function createHealthRouter(deps: HealthRouterDeps): Router {
  const router = Router();

  router.get("/health", (_req, res) => {
    const data: HealthResponseData = {
      status: "ok",
      service: deps.serviceName,
      environment: deps.environment,
      uptimeSeconds: Math.floor(process.uptime()),
    };
    sendSuccess(res, 200, data);
  });

  router.get("/ready", async (_req, res, next) => {
    try {
      const [database, ollama] = await Promise.all([deps.checkDatabase(), deps.checkOllama()]);
      const isReady = database.status === "up" && ollama.status === "up";
      const data: ReadinessResponseData = {
        status: isReady ? "ready" : "degraded",
        checks: {
          database,
          ollama,
        },
      };
      sendSuccess(res, isReady ? 200 : 503, data);
    } catch (error) {
      next(error);
    }
  });

  return router;
}
