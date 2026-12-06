import type { DependencyCheckResult } from "@eka/shared";
import cors from "cors";
import express, { type Express } from "express";
import helmet from "helmet";
import { createErrorHandler, notFoundHandler } from "./middleware/errorHandler.js";
import type { RequestContextResolver } from "./middleware/requestContext.js";
import { requestLogger } from "./middleware/requestLogger.js";
import { createAuthRouter } from "./modules/auth/auth.routes.js";
import type { AuthService } from "./modules/auth/auth.service.js";
import { createChatRouter } from "./modules/chat/chat.routes.js";
import type { ChatService } from "./modules/chat/chat.service.js";
import type { DocumentService } from "./modules/documents/document.service.js";
import { createDocumentsRouter } from "./modules/documents/documents.routes.js";
import { createHealthRouter } from "./modules/health/health.routes.js";
import type { IngestionService } from "./modules/ingestion/ingestion.service.js";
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
  auth?: {
    authService: AuthService;
  };
  users?: {
    authService: AuthService;
    resolveAuthContext: RequestContextResolver;
  };
  documents?: {
    documentService: DocumentService;
    ingestionService?: IngestionService;
    resolveAuthContext: RequestContextResolver;
    maxUploadBytes: number;
  };
  retrieval?: {
    retrievalService: RetrievalService;
    resolveAuthContext: RequestContextResolver;
  };
  rag?: {
    ragService: RagService;
    resolveAuthContext: RequestContextResolver;
  };
  chat?: {
    chatService: ChatService;
    resolveAuthContext: RequestContextResolver;
  };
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

  if (deps.workspaceContextRouter && deps.environment !== "production") {
    app.use("/api/workspace", deps.workspaceContextRouter);
  }

  if (deps.auth) {
    app.use("/api/auth", createAuthRouter(deps.auth));
  }

  if (deps.users) {
    app.use("/api/users", createUsersRouter(deps.users));
  }

  if (deps.documents) {
    app.use("/api/documents", createDocumentsRouter(deps.documents));
  }

  if (deps.retrieval) {
    app.use("/api/retrieval", createRetrievalRouter(deps.retrieval));
  }

  if (deps.rag) {
    app.use("/api/rag", createRagRouter(deps.rag));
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
