import type { DependencyCheckResult } from "@eka/shared";
import cors from "cors";
import express, { type Express } from "express";
import helmet from "helmet";
import { createErrorHandler, notFoundHandler } from "./middleware/errorHandler.js";
import { requestLogger } from "./middleware/requestLogger.js";
import { createHealthRouter } from "./modules/health/health.routes.js";

export interface AppDependencies {
  environment: string;
  corsOrigin: string;
  checkDatabase: () => Promise<DependencyCheckResult>;
  checkOllama: () => Promise<DependencyCheckResult>;
}

export function createApp(deps: AppDependencies): Express {
  const app = express();

  app.use(helmet());
  app.use(
    cors({
      origin: deps.corsOrigin,
    }),
  );
  app.use(express.json({ limit: "1mb" }));
  app.use(requestLogger);

  app.use(
    "/api",
    createHealthRouter({
      serviceName: "@eka/api",
      environment: deps.environment,
      checkDatabase: deps.checkDatabase,
      checkOllama: deps.checkOllama,
    }),
  );

  app.use(notFoundHandler);
  app.use(createErrorHandler(deps.environment === "production"));

  return app;
}
