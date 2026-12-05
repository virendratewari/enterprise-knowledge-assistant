# Backend Rules (`apps/api` — `@eka/api`)

These rules apply to all backend TypeScript, Prisma, database, and test code under `apps/api/`.

## 1. Layering & Module Structure

Keep clear separation inside `apps/api/src/`:

- `config/` — Zod-validated environment configuration (`env.ts`). Never read `process.env` ad hoc inside services or routes.
- `modules/<domain>/` — Feature modules (`health`, `auth`, `users`, `organizations`, `documents`, `ingestion`, `embeddings`, `retrieval`, `rag`, `chat`).
  - **Routes / Controllers:** Parse & validate HTTP input with Zod, extract authenticated principal/tenant context, delegate to services, and format responses via `sendSuccess()`. Never put business logic or SQL inside route handlers.
  - **Services:** Own domain rules, orchestration, permission checks, retries, and transaction boundaries.
  - **Repositories:** Own Prisma and parameterized SQL queries.
- `infrastructure/` — External adapters (`db/pool.ts`, `db/prisma.ts`, `ollama/client.ts`, storage).
- `middleware/` — Request logging, auth/RBAC guards, rate limiting, 404, and centralized error handling.
- `shared/` — Typed `AppError` subclasses (`ValidationError`, `NotFoundError`, `ServiceUnavailableError`, etc.) and HTTP response helpers.

## 2. Database, Prisma 7 & `pgvector`

- **Prisma 7 setup:** Keep datasource URL loading in `apps/api/prisma.config.ts` and instantiate `PrismaClient` via `@prisma/adapter-pg` (`createPrismaClient(pool)` in `src/infrastructure/db/prisma.ts`) so Prisma and raw `pg` queries share one connection pool.
- **Confirmed embedding dimension:** `nomic-embed-text` outputs **768** dimensions. Keep `document_chunks.embedding` as `vector(768)` unless the embedding model changes and a new migration is created.
- **Parameterized SQL only:** All `pgvector` similarity searches, vector inserts/updates, and full-text queries must use bound parameters (`$1`, `$2`, ... or `Prisma.sql`). Never interpolate user-controlled values into SQL strings.
- **Tenant & permission enforcement:** Every tenant-owned query (`documents`, `document_chunks`, `ingestion_jobs`, `chat_sessions`, `audit_logs`) must filter by `organizationId` (and `document_permissions` during retrieval) inside the database query—never rely on UI or post-query filtering alone.
- **Deletion consistency:** Deleting a document must consistently clean up its stored original file as well as cascading database rows (`document_chunks`, `document_permissions`, `ingestion_jobs`).

## 3. AI Providers & Ingestion Safety

- **Provider interfaces:** Keep embedding and LLM generation behind TypeScript interfaces (e.g., `AiProviderHealthClient`, embedding/LLM interfaces) so Ollama can be swapped or mocked cleanly in tests.
- **Untrusted document input:** Validate uploaded MIME types, extensions, and byte limits server-side; fail gracefully on empty or malformed files; never execute or blindly trust extracted document text in prompts (treat retrieved context as untrusted data).
- **Resilience:** Apply explicit timeouts (`AbortSignal.timeout`), controlled batch sizes, and bounded retries for Ollama calls. Failed generations must never corrupt `chat_sessions` or `chat_messages`.

## 4. Testing & App Factory

- Keep `createApp(deps)` (`src/app.ts`) decoupled from `server.ts` so Supertest suites run fast in-memory without binding ports.
- Always update `/dev.http` (alongside `docs/api/endpoints.md`) whenever new API endpoints, headers, or request payloads are created or modified.
- Use `.js` extensions on relative ESM TypeScript imports (`module: "nodenext"`).
- Write Vitest unit tests for pure logic (validation, chunking, prompt assembly, permission checks) and Supertest/integration tests for HTTP routes, auth boundaries, and database/pgvector queries.
