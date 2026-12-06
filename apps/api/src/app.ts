import type { DependencyCheckResult } from "@eka/shared";
import cors from "cors";
import express, { type Express } from "express";
import helmet from "helmet";
import { createErrorHandler, notFoundHandler } from "./middleware/errorHandler.js";
import { createRateLimiter } from "./middleware/rateLimit.js";
import type { RequestContextResolver } from "./middleware/requestContext.js";
import { requestLogger } from "./middleware/requestLogger.js";
import { createAuditRouter } from "./modules/audit/audit.routes.js";
import type { AuditService } from "./modules/audit/audit.service.js";
import { createAuthRouter } from "./modules/auth/auth.routes.js";
import type { AuthService } from "./modules/auth/auth.service.js";
import { createChatRouter } from "./modules/chat/chat.routes.js";
import type { ChatService } from "./modules/chat/chat.service.js";
import type { DocumentService } from "./modules/documents/document.service.js";
import { createDocumentsRouter } from "./modules/documents/documents.routes.js";
import { createEvaluationRouter } from "./modules/evaluation/evaluation.routes.js";
import { createHealthRouter } from "./modules/health/health.routes.js";
import type { IngestionService } from "./modules/ingestion/ingestion.service.js";
import { createIngestionRouter } from "./modules/ingestion/ingestion.routes.js";
import type { IngestionWorker } from "./modules/ingestion/ingestionWorker.js";
import type { DocumentRepository } from "./modules/documents/document.repository.js";
import type { OrganizationService } from "./modules/organizations/organization.service.js";
import { createOrganizationsRouter } from "./modules/organizations/organizations.routes.js";
import { createRagRouter } from "./modules/rag/rag.routes.js";
import type { RagService } from "./modules/rag/rag.service.js";
import { createRetrievalRouter } from "./modules/retrieval/retrieval.routes.js";
import type { RetrievalService } from "./modules/retrieval/retrieval.service.js";
import { createUsersRouter } from "./modules/users/users.routes.js";
import type { Router } from "express";

export interface AppDependencies {
  environment: string;
  corsOrigin: string;
  checkDatabase: () => Promise<DependencyCheckResult>;
  checkOllama: () => Promise<DependencyCheckResult>;
  workspaceContextRouter?: Router;
  rateLimit?: {
    windowMs: number;
    maxApiRequests: number;
    maxAuthRequests: number;
  };
  auth?: {
    authService: AuthService;
  };
  users?: {
    authService: AuthService;
    resolveAuthContext: RequestContextResolver;
  };
  organizations?: {
    organizationService: OrganizationService;
    resolveAuthContext: RequestContextResolver;
  };
  audit?: {
    auditService: AuditService;
    resolveAuthContext: RequestContextResolver;
  };
  documents?: {
    documentService: DocumentService;
    ingestionService?: IngestionService;
    ingestionWorker?: Pick<IngestionWorker, "enqueue" | "runAndWait">;
    resolveAuthContext: RequestContextResolver;
    maxUploadBytes: number;
  };
  ingestion?: {
    ingestionWorker: Pick<IngestionWorker, "getTelemetry">;
    documentRepo: Pick<DocumentRepository, "countIngestionJobsByStatusForOrg">;
    resolveAuthContext: RequestContextResolver;
  };
  retrieval?: {
    retrievalService: RetrievalService;
    resolveAuthContext: RequestContextResolver;
  };
  rag?: {
    ragService: RagService;
    resolveAuthContext: RequestContextResolver;
  };
  evaluation?: {
    retrievalService: RetrievalService;
    ragService?: RagService;
    resolveAuthContext: RequestContextResolver;
  };
  chat?: {
    chatService: ChatService;
    resolveAuthContext: RequestContextResolver;
  };
}

export function createApp(deps: AppDependencies): Express {
  const app = express();

  app.disable("x-powered-by");
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          objectSrc: ["'none'"],
          frameAncestors: ["'none'"],
        },
      },
      frameguard: { action: "deny" },
      referrerPolicy: { policy: "no-referrer" },
      crossOriginResourcePolicy: { policy: "same-site" },
    }),
  );
  app.use(
    cors({
      origin: deps.corsOrigin,
    }),
  );
  app.use(express.json({ limit: "1mb" }));
  app.use(requestLogger);

  if (deps.rateLimit) {
    app.use(
      "/api",
      createRateLimiter({
        windowMs: deps.rateLimit.windowMs,
        maxRequests: deps.rateLimit.maxApiRequests,
        keyPrefix: "api",
        skip: (req) => req.path === "/health" || req.path === "/ready",
      }),
    );
  }

  app.use(
    "/api",
    createHealthRouter({
      serviceName: "@eka/api",
      environment: deps.environment,
      checkDatabase: deps.checkDatabase,
      checkOllama: deps.checkOllama,
    }),
  );

  if (deps.workspaceContextRouter && deps.environment !== "production") {
    app.use("/api/workspace", deps.workspaceContextRouter);
  }

  if (deps.auth) {
    if (deps.rateLimit) {
      app.use(
        "/api/auth",
        createRateLimiter({
          windowMs: deps.rateLimit.windowMs,
          maxRequests: deps.rateLimit.maxAuthRequests,
          keyPrefix: "auth",
        }),
      );
    }
    app.use("/api/auth", createAuthRouter(deps.auth));
  }

  if (deps.users) {
    app.use("/api/users", createUsersRouter(deps.users));
  }

  if (deps.organizations) {
    app.use("/api/organizations", createOrganizationsRouter(deps.organizations));
  }

  if (deps.audit) {
    app.use("/api/audit-logs", createAuditRouter(deps.audit));
  }

  if (deps.documents) {
    app.use("/api/documents", createDocumentsRouter(deps.documents));
  }

  if (deps.ingestion) {
    app.use("/api/ingestion", createIngestionRouter(deps.ingestion));
  }

  if (deps.retrieval) {
    app.use("/api/retrieval", createRetrievalRouter(deps.retrieval));
  }

  if (deps.rag) {
    app.use("/api/rag", createRagRouter(deps.rag));
  }

  if (deps.evaluation) {
    app.use("/api/evaluation", createEvaluationRouter(deps.evaluation));
  }

  if (deps.chat) {
    app.use(
      "/api/chat",
      createChatRouter({
        ...deps.chat,
        isProduction: deps.environment === "production",
      }),
    );
  }

  app.use(notFoundHandler);
  app.use(createErrorHandler(deps.environment === "production"));

  return app;
}
