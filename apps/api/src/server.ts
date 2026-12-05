import { createApp } from "./app.js";
import { getEnv } from "./config/env.js";
import { createDatabaseHealthChecker, createDatabasePool } from "./infrastructure/db/pool.js";
import { createOllamaClient } from "./infrastructure/ollama/client.js";

const env = getEnv();
const pool = createDatabasePool(env.DATABASE_URL);
const ollamaClient = createOllamaClient({
  baseUrl: env.OLLAMA_BASE_URL,
  embedModel: env.OLLAMA_EMBED_MODEL,
  chatModel: env.OLLAMA_CHAT_MODEL,
  timeoutMs: env.OLLAMA_TIMEOUT_MS,
});

const app = createApp({
  environment: env.NODE_ENV,
  corsOrigin: env.CORS_ORIGIN,
  checkDatabase: createDatabaseHealthChecker(pool),
  checkOllama: () => ollamaClient.checkHealth(),
});

const server = app.listen(env.PORT, () => {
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
  await pool.end();
  process.exit(0);
}

process.on("SIGINT", () => {
  void shutdown("SIGINT");
});

process.on("SIGTERM", () => {
  void shutdown("SIGTERM");
});
