import { createApp } from "./app.js";
import { getEnv, resolveUploadDir } from "./config/env.js";
import { createDatabaseHealthChecker, createDatabasePool } from "./infrastructure/db/pool.js";
import { createPrismaClient } from "./infrastructure/db/prisma.js";
import { createOllamaClient } from "./infrastructure/ollama/client.js";
import { createLocalFileStorage } from "./infrastructure/storage/fileStorage.js";
import { createAuthContextResolver } from "./middleware/requestContext.js";
import { createAuditRepository } from "./modules/audit/audit.repository.js";
import { createAuditService } from "./modules/audit/audit.service.js";
import { createAuthRepository } from "./modules/auth/auth.repository.js";
import { createAuthService } from "./modules/auth/auth.service.js";
import { createJwtTokenManager } from "./modules/auth/jwt.js";
import { createChatRepository } from "./modules/chat/chat.repository.js";
import { createChatService } from "./modules/chat/chat.service.js";
import { createDocumentRepository } from "./modules/documents/document.repository.js";
import { createDocumentService } from "./modules/documents/document.service.js";
import { createOllamaEmbeddingProvider } from "./modules/embeddings/embedding.service.js";
import { createIngestionService } from "./modules/ingestion/ingestion.service.js";
import { createIngestionWorker } from "./modules/ingestion/ingestionWorker.js";
import { createDocumentTextExtractor } from "./modules/ingestion/textExtractor.js";
import { createOrganizationRepository } from "./modules/organizations/organization.repository.js";
import { createOrganizationService } from "./modules/organizations/organization.service.js";
import { createWorkspaceContextRouter } from "./modules/organizations/workspaceContext.routes.js";
import { createOllamaLlmProvider } from "./modules/rag/llmProvider.js";
import { createRagService } from "./modules/rag/rag.service.js";
import { createChunkVectorRepository } from "./modules/retrieval/chunkVector.repository.js";
import { createRetrievalService } from "./modules/retrieval/retrieval.service.js";
import { createUserRepository } from "./modules/users/user.repository.js";

const env = getEnv();
const pool = createDatabasePool(env.DATABASE_URL);
const prisma = createPrismaClient(pool);
const ollamaClient = createOllamaClient({
  baseUrl: env.OLLAMA_BASE_URL,
  embedModel: env.OLLAMA_EMBED_MODEL,
  chatModel: env.OLLAMA_CHAT_MODEL,
  timeoutMs: env.OLLAMA_TIMEOUT_MS,
});

const maxUploadBytes = env.UPLOAD_MAX_FILE_SIZE_MB * 1024 * 1024;
const fileStorage = createLocalFileStorage(resolveUploadDir(env.UPLOAD_DIR));
const orgRepo = createOrganizationRepository(prisma);
const userRepo = createUserRepository(prisma);
const auditRepo = createAuditRepository(prisma);
const auditService = createAuditService(auditRepo);
const authRepo = createAuthRepository(prisma);
const jwtManager = createJwtTokenManager({
  accessSecret: env.JWT_SECRET,
  refreshSecret: env.JWT_REFRESH_SECRET,
  accessTtlSeconds: env.JWT_ACCESS_TTL_SECONDS,
  refreshTtlSeconds: env.JWT_REFRESH_TTL_SECONDS,
});
const authService = createAuthService({
  authRepo,
  userRepo,
  orgRepo,
  jwtManager,
  auditService,
});
const organizationService = createOrganizationService({
  orgRepo,
  userRepo,
  auditService,
});
const documentRepo = createDocumentRepository(prisma);
const chunkVectorRepo = createChunkVectorRepository(pool, env.OLLAMA_EMBED_DIMENSION);
const textExtractor = createDocumentTextExtractor();
const embeddingProvider = createOllamaEmbeddingProvider({
  baseUrl: env.OLLAMA_BASE_URL,
  modelName: env.OLLAMA_EMBED_MODEL,
  expectedDimension: env.OLLAMA_EMBED_DIMENSION,
  timeoutMs: env.OLLAMA_TIMEOUT_MS,
  batchSize: env.OLLAMA_EMBED_BATCH_SIZE,
  maxRetries: env.OLLAMA_EMBED_MAX_RETRIES,
  retryDelayMs: env.OLLAMA_EMBED_RETRY_DELAY_MS,
});
const documentService = createDocumentService(documentRepo, fileStorage, {
  maxUploadBytes,
  orgRepo,
  auditService,
});
const ingestionService = createIngestionService({
  documentRepo,
  chunkVectorRepo,
  fileStorage,
  textExtractor,
  embeddingProvider,
  config: {
    chunkSize: env.INGESTION_CHUNK_SIZE_CHARS,
    chunkOverlap: env.INGESTION_CHUNK_OVERLAP_CHARS,
    embedBatchSize: env.OLLAMA_EMBED_BATCH_SIZE,
  },
});
const ingestionWorker = createIngestionWorker({
  ingestionService,
  documentRepo,
  config: {
    maxConcurrency: env.INGESTION_WORKER_CONCURRENCY,
    maxQueueSize: env.INGESTION_QUEUE_MAX_SIZE,
    maxAttempts: env.INGESTION_JOB_MAX_ATTEMPTS,
    retryDelayMs: env.INGESTION_JOB_RETRY_DELAY_MS,
    staleJobTimeoutMs: env.INGESTION_STALE_JOB_TIMEOUT_MS,
  },
});
const retrievalService = createRetrievalService({
  embeddingProvider,
  chunkVectorRepo,
  config: {
    defaultMode: env.RETRIEVAL_DEFAULT_MODE,
    defaultTopK: env.RETRIEVAL_DEFAULT_TOP_K,
    maxTopK: env.RETRIEVAL_MAX_TOP_K,
    defaultMinSimilarity: env.RETRIEVAL_MIN_SIMILARITY,
    hybridVectorWeight: env.RETRIEVAL_HYBRID_VECTOR_WEIGHT,
    hybridKeywordWeight: env.RETRIEVAL_HYBRID_KEYWORD_WEIGHT,
    rrfK: env.RETRIEVAL_RRF_K,
    hnswEfSearch: env.RETRIEVAL_HNSW_EF_SEARCH,
  },
});
const allowDevHeaderBypass =
  env.NODE_ENV !== "production" && env.AUTH_ALLOW_DEV_HEADER_BYPASS !== false;
const resolveAuthContext = createAuthContextResolver({
  jwtManager,
  userRepo,
  orgRepo,
  allowDevHeaderBypass,
});
const llmProvider = createOllamaLlmProvider({
  baseUrl: env.OLLAMA_BASE_URL,
  modelName: env.OLLAMA_CHAT_MODEL,
  timeoutMs: env.OLLAMA_CHAT_TIMEOUT_MS,
  defaultTemperature: env.RAG_TEMPERATURE,
});
const ragService = createRagService({
  retrievalService,
  llmProvider,
  config: {
    maxContextTokens: env.RAG_MAX_CONTEXT_TOKENS,
    maxHistoryTurns: env.RAG_MAX_HISTORY_TURNS,
    minEvidenceScore: env.RAG_MIN_EVIDENCE_SCORE,
    temperature: env.RAG_TEMPERATURE,
  },
});
const chatRepo = createChatRepository(prisma);
const chatService = createChatService({
  chatRepo,
  ragService,
});

const app = createApp({
  environment: env.NODE_ENV,
  corsOrigin: env.CORS_ORIGIN,
  checkDatabase: createDatabaseHealthChecker(pool),
  checkOllama: () => ollamaClient.checkHealth(),
  ...(env.NODE_ENV !== "production"
    ? { workspaceContextRouter: createWorkspaceContextRouter(prisma) }
    : {}),
  rateLimit: {
    windowMs: env.RATE_LIMIT_WINDOW_MS,
    maxApiRequests: env.RATE_LIMIT_MAX_REQUESTS,
    maxAuthRequests: env.AUTH_RATE_LIMIT_MAX_REQUESTS,
  },
  auth: {
    authService,
  },
  users: {
    authService,
    resolveAuthContext,
  },
  organizations: {
    organizationService,
    resolveAuthContext,
  },
  audit: {
    auditService,
    resolveAuthContext,
  },
  documents: {
    documentService,
    ingestionService,
    ingestionWorker,
    resolveAuthContext,
    maxUploadBytes,
  },
  ingestion: {
    ingestionWorker,
    documentRepo,
    resolveAuthContext,
  },
  retrieval: {
    retrievalService,
    resolveAuthContext,
  },
  rag: {
    ragService,
    resolveAuthContext,
  },
  evaluation: {
    retrievalService,
    ragService,
    resolveAuthContext,
  },
  chat: {
    chatService,
    resolveAuthContext,
  },
});

const server = app.listen(env.PORT, () => {
  void ingestionWorker.start();
  console.log(
    JSON.stringify({
      level: "info",
      message: `API listening on http://localhost:${env.PORT}`,
      environment: env.NODE_ENV,
      timestamp: new Date().toISOString(),
    }),
  );
});

async function shutdown(signal: string): Promise<void> {
  console.log(
    JSON.stringify({
      level: "info",
      message: `Received ${signal}, shutting down gracefully`,
      timestamp: new Date().toISOString(),
    }),
  );

  await new Promise<void>((resolve) => {
    server.close(() => resolve());
  });
  await ingestionWorker.stop();
  await prisma.$disconnect();
  await pool.end();
  process.exit(0);
}

process.on("SIGINT", () => {
  void shutdown("SIGINT");
});

process.on("SIGTERM", () => {
  void shutdown("SIGTERM");
});
