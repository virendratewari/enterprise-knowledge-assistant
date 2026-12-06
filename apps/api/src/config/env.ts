import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { z } from "zod";

const envSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    CORS_ORIGIN: z.string().min(1).default("http://localhost:5173"),
    DATABASE_URL: z.string().url("DATABASE_URL must be a valid PostgreSQL connection URL"),
    OLLAMA_BASE_URL: z.string().url().default("http://localhost:11434"),
    OLLAMA_EMBED_MODEL: z.string().min(1).default("nomic-embed-text"),
    OLLAMA_CHAT_MODEL: z.string().min(1).default("qwen2.5-coder:14b"),
    OLLAMA_EMBED_DIMENSION: z.coerce.number().int().positive().default(768),
    OLLAMA_TIMEOUT_MS: z.coerce.number().int().min(500).max(120000).default(10000),
    OLLAMA_EMBED_BATCH_SIZE: z.coerce.number().int().min(1).max(128).default(16),
    OLLAMA_EMBED_MAX_RETRIES: z.coerce.number().int().min(0).max(5).default(2),
    OLLAMA_EMBED_RETRY_DELAY_MS: z.coerce.number().int().min(0).max(10000).default(500),
    UPLOAD_DIR: z.string().min(1).default("./uploads"),
    UPLOAD_MAX_FILE_SIZE_MB: z.coerce.number().int().min(1).max(100).default(10),
    INGESTION_CHUNK_SIZE_CHARS: z.coerce.number().int().min(100).max(10000).default(1200),
    INGESTION_CHUNK_OVERLAP_CHARS: z.coerce.number().int().min(0).max(4000).default(200),
    RETRIEVAL_DEFAULT_MODE: z.enum(["semantic", "keyword", "hybrid"]).default("hybrid"),
    RETRIEVAL_DEFAULT_TOP_K: z.coerce.number().int().min(1).max(50).default(5),
    RETRIEVAL_MAX_TOP_K: z.coerce.number().int().min(1).max(100).default(20),
    RETRIEVAL_MIN_SIMILARITY: z.coerce.number().min(-1).max(1).default(0),
    RETRIEVAL_HYBRID_VECTOR_WEIGHT: z.coerce.number().min(0).max(10).default(0.7),
    RETRIEVAL_HYBRID_KEYWORD_WEIGHT: z.coerce.number().min(0).max(10).default(0.3),
    RETRIEVAL_RRF_K: z.coerce.number().int().min(1).max(500).default(60),
    RETRIEVAL_HNSW_EF_SEARCH: z.coerce.number().int().min(10).max(500).default(64),
    OLLAMA_CHAT_TIMEOUT_MS: z.coerce.number().int().min(1000).max(300000).default(60000),
    RAG_MAX_CONTEXT_TOKENS: z.coerce.number().int().min(256).max(32768).default(3000),
    RAG_MAX_HISTORY_TURNS: z.coerce.number().int().min(0).max(20).default(6),
    RAG_MIN_EVIDENCE_SCORE: z.coerce.number().min(-1).max(1).default(0.15),
    RAG_TEMPERATURE: z.coerce.number().min(0).max(1).default(0.1),
    JWT_SECRET: z
      .string()
      .min(32, "JWT_SECRET must be at least 32 characters")
      .default("dev_only_change_me_jwt_secret_minimum_32_chars"),
    JWT_REFRESH_SECRET: z
      .string()
      .min(32, "JWT_REFRESH_SECRET must be at least 32 characters")
      .default("dev_only_change_me_jwt_refresh_secret_32_chars"),
    JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().min(60).max(86400).default(900),
    JWT_REFRESH_TTL_SECONDS: z.coerce.number().int().min(300).max(2592000).default(604800),
    AUTH_ALLOW_DEV_HEADER_BYPASS: z
      .enum(["true", "false"])
      .optional()
      .transform((value) => (value === undefined ? undefined : value === "true")),
    RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).max(3600000).default(60000),
    RATE_LIMIT_MAX_REQUESTS: z.coerce.number().int().min(5).max(10000).default(120),
    AUTH_RATE_LIMIT_MAX_REQUESTS: z.coerce.number().int().min(3).max(1000).default(20),
    INGESTION_WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(16).default(2),
    INGESTION_QUEUE_MAX_SIZE: z.coerce.number().int().min(1).max(1000).default(50),
    INGESTION_JOB_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(3),
    INGESTION_JOB_RETRY_DELAY_MS: z.coerce.number().int().min(50).max(60000).default(500),
    INGESTION_STALE_JOB_TIMEOUT_MS: z.coerce.number().int().min(5000).max(3600000).default(300000),
  })
  .refine((data) => data.INGESTION_CHUNK_OVERLAP_CHARS < data.INGESTION_CHUNK_SIZE_CHARS, {
    message: "INGESTION_CHUNK_OVERLAP_CHARS must be strictly less than INGESTION_CHUNK_SIZE_CHARS",
    path: ["INGESTION_CHUNK_OVERLAP_CHARS"],
  })
  .refine((data) => data.RETRIEVAL_DEFAULT_TOP_K <= data.RETRIEVAL_MAX_TOP_K, {
    message: "RETRIEVAL_DEFAULT_TOP_K must be less than or equal to RETRIEVAL_MAX_TOP_K",
    path: ["RETRIEVAL_DEFAULT_TOP_K"],
  })
  .refine(
    (data) =>
      data.NODE_ENV !== "production" ||
      (!data.JWT_SECRET.startsWith("dev_only_") &&
        !data.JWT_REFRESH_SECRET.startsWith("dev_only_") &&
        data.JWT_SECRET !== data.JWT_REFRESH_SECRET),
    {
      message: "Production requires distinct non-default JWT_SECRET and JWT_REFRESH_SECRET values",
      path: ["JWT_SECRET"],
    },
  )
  .refine((data) => data.NODE_ENV !== "production" || data.AUTH_ALLOW_DEV_HEADER_BYPASS !== true, {
    message: "AUTH_ALLOW_DEV_HEADER_BYPASS cannot be enabled in production",
    path: ["AUTH_ALLOW_DEV_HEADER_BYPASS"],
  });

export type AppEnv = z.infer<typeof envSchema>;

export function resolveUploadDir(uploadDir: string): string {
  if (path.isAbsolute(uploadDir)) {
    return uploadDir;
  }
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const monorepoRoot = path.resolve(currentDir, "../../../..");
  return path.resolve(monorepoRoot, uploadDir);
}

/**
 * Resolves and loads the nearest .env file without overriding already-set process env vars.
 */
export function loadDotenv(): void {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(process.cwd(), ".env"),
    path.resolve(currentDir, "../../../../.env"),
    path.resolve(currentDir, "../../../.env"),
  ];

  for (const envPath of candidates) {
    if (existsSync(envPath)) {
      dotenv.config({ path: envPath, override: false });
      return;
    }
  }
}

/**
 * Validates raw environment variables against the application configuration schema.
 */
export function parseEnv(rawEnv: Record<string, string | undefined>): AppEnv {
  const result = envSchema.safeParse(rawEnv);
  if (!result.success) {
    const formatted = result.error.issues
      .map((issue) => `${issue.path.join(".") || "env"}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid environment configuration: ${formatted}`);
  }
  return result.data;
}

export function getEnv(): AppEnv {
  loadDotenv();
  return parseEnv(process.env);
}
