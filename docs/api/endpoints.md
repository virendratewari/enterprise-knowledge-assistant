# API Endpoints

All responses use a consistent JSON envelope defined in `@eka/shared`:

- Success: `{ "success": true, "data": ..., "timestamp": "..." }`
- Error: `{ "success": false, "error": { "code": "...", "message": "...", "details?": ... }, "timestamp": "..." }`

## Health & Readiness

### `GET /api/health`

Liveness check indicating the Express API process is running (`200 OK`).

### `GET /api/ready`

Readiness check verifying PostgreSQL (`pgvector` extension) and Ollama (`nomic-embed-text`, `qwen2.5-coder:14b`) availability (`200 OK` when `"ready"`, `503` when `"degraded"`).

## Documents (`SCRUM-14`)

> **Authentication context:** Document endpoints require `x-user-id` and `x-organization-id` UUID headers verified against `memberships` (replaced by JWT authentication in Phase 8 / `SCRUM-24`).

- **`POST /api/documents/upload`** — Multipart form (`file` field; optional `title`, `isRestricted`). Validates `.pdf`, `.docx`, `.txt` MIME type, magic-byte header, and size (`UPLOAD_MAX_FILE_SIZE_MB`), rejects duplicates (`409 Conflict`), writes file to `UPLOAD_DIR`, and creates `Document` (`PENDING`) + `IngestionJob` (`QUEUED`).
- **`GET /api/documents`** — Lists documents in the organization accessible to the user.
- **`GET /api/documents/:id`** — Returns document metadata (`404` if missing or restricted without access).
- **`GET /api/documents/:id/status`** — Returns document status and latest `IngestionJob` details.
- **`POST /api/documents/:id/ingest`** — Extracts, normalizes, chunks, and embeds (`nomic-embed-text`, 768-dim) the stored document into `document_chunks` in controlled batches through the bounded-concurrency background worker (`{ "force"?: boolean, "async"?: boolean }`). With `"async": true`, returns `202 Accepted` (`{ documentId, jobId, status, queued: true, queuePosition }`) while the worker processes and retries transient failures in the background; otherwise awaits completion (`200 OK`). Returns `429 RATE_LIMIT_EXCEEDED` backpressure when the queue reaches `INGESTION_QUEUE_MAX_SIZE`.
- **`GET /api/ingestion/telemetry`** _(SCRUM-28)_ — Returns live ingestion worker metrics (`activeWorkers`, `maxConcurrency`, `queuedCount`, `maxQueueSize`, `enqueuedTotal`, `completedTotal`, `retriedTotal`, `failedTotal`, `rejectedBackpressureTotal`, `recoveredOnStartup`, `averageDurationMs`) and per-organization `ingestion_jobs` status counts (`queuedJobs`, `processingJobs`, `completedJobs`, `failedJobs`).
- **`DELETE /api/documents/:id`** — Deletes the document, cascades DB chunks/jobs/permissions, and removes the stored file.

## Retrieval (`SCRUM-19`, `SCRUM-20`)

- **`POST /api/retrieval/search`** — Requires `x-user-id` and `x-organization-id` headers (or Bearer JWT). Supports `"semantic" | "keyword" | "hybrid"` retrieval modes (default `RETRIEVAL_DEFAULT_MODE=hybrid`) across `READY` documents authorized for the user (`is_restricted = false`, uploader, or matching `document_permissions` user/role grant). `semantic` uses parameterized `pgvector` HNSW cosine-similarity search with configurable `hnsw.ef_search`; `keyword` uses PostgreSQL GIN-indexed `to_tsvector('english', content)` + `websearch_to_tsquery` + `ts_rank_cd`; `hybrid` combines both via weighted Reciprocal Rank Fusion (RRF), with optional lexical token/bigram reranking (`"rerank": true`). Accepts `{ "query": string, "mode"?: "semantic" | "keyword" | "hybrid", "topK"?: number, "minSimilarity"?: number, "documentIds"?: string[], "rerank"?: boolean }` and returns chunks with `similarity`, optional `keywordScore` / `hybridScore`, and `matchedBy`.

## RAG Question Answering (`SCRUM-21`)

- **`POST /api/rag/ask`** — Requires `x-user-id` and `x-organization-id` headers. Executes authorized retrieval, assembles token-budgeted `<context>` (`RAG_MAX_CONTEXT_TOKENS`), prompts Ollama `qwen2.5-coder:14b` with grounding & prompt-injection guardrails, short-circuits or flags `insufficientEvidence` when evidence is missing/weak, and returns `{ query, answer, insufficientEvidence, mode, model, citations, tokenUsage, latencyMs }`. Accepts `{ "query": string, "mode"?: "semantic" | "keyword" | "hybrid", "topK"?: number, "minSimilarity"?: number, "documentIds"?: string[] }`.

## Chat Sessions & SSE Streaming (`SCRUM-22`)

> Requires `x-user-id` and `x-organization-id` headers. Sessions are strictly isolated by `(organizationId, userId)`.

- **`POST /api/chat/sessions`** — Creates a chat session (`{ "title"?: string }`, defaults to `"New Chat Session"`).
- **`GET /api/chat/sessions`** — Lists the user's chat sessions in the organization ordered by `updatedAt DESC` with `messageCount`.
- **`DELETE /api/chat/sessions/:id`** — Deletes the owned chat session and cascades `chat_messages`.
- **`GET /api/chat/:id/messages`** — Returns session metadata and persisted messages ordered chronologically (`createdAt ASC`) with citations and `tokenUsage`.
- **`POST /api/chat/:id/messages`** — Sends `{ "query": string, "mode"?: "semantic" | "keyword" | "hybrid", "topK"?: number, "minSimilarity"?: number, "documentIds"?: string[], "stream"?: boolean }`, loads prior session turns as history, and persists `(USER, ASSISTANT)` atomically only if generation succeeds. Set `"stream": true` or `Accept: text/event-stream` for SSE events (`meta`, `token`, `done`, or `error`).

## Authentication & Users (`SCRUM-24`)

- **`POST /api/auth/register`** — Registers a user (`{ "email", "name", "password", "organizationName"? }`), hashes password with salted `scrypt`, creates a workspace organization + `"ADMIN"` membership atomically, and returns `AuthSessionResponseData` (`201 Created`).
- **`POST /api/auth/login`** — Authenticates `{ "email", "password", "organizationId"? }` and returns `AuthSessionResponseData` with Bearer `accessToken` (`900s`) and `refreshToken` (`604800s`).
- **`POST /api/auth/refresh`** — Validates `{ "refreshToken" }` (`typ: "refresh"`), verifies user active status + organization membership, and returns fresh tokens (`200 OK`).
- **`GET /api/users/me`** — Requires valid authentication (`Authorization: Bearer <token>`, or non-production dev headers when `AUTH_ALLOW_DEV_HEADER_BYPASS=true`). Returns current user profile (without `passwordHash`), `activeOrganizationId`, `roles`, and `memberships`.

## Organization RBAC, Document Permissions & Audit Logs (`SCRUM-25`)

- **`GET /api/organizations/members`** _(ADMIN role)_ — Lists members and assigned roles (`ADMIN`, `MEMBER`, `VIEWER`) in the active organization.
- **`POST /api/organizations/members`** _(ADMIN role)_ — Adds an existing user by email (`{ "email": string, "roleNames"?: RoleNameType[] }`) to the organization.
- **`PATCH /api/organizations/members/:userId/roles`** _(ADMIN role)_ — Replaces a member's assigned roles (`{ "roleNames": RoleNameType[] }`), preventing removal of the last organization admin (`409 Conflict`).
- **`DELETE /api/organizations/members/:userId`** _(ADMIN role)_ — Removes a member from the organization, guarding against removing the last admin.
- **`GET /api/documents/:id/permissions`** — Lists explicit `document_permissions` entries (uploader or `ADMIN` only).
- **`POST /api/documents/:id/permissions`** — Grants/upserts `READ | WRITE | ADMIN` access on a document for a target organization `userId` or `roleName`.
- **`DELETE /api/documents/:id/permissions/:permissionId`** — Revokes a `document_permissions` entry.
- **`GET /api/audit-logs`** _(ADMIN role)_ — Queries tenant-scoped security audit logs (`?action=...&limit=...`).

## Development Workspace Context

- **`GET /api/workspace/context`** _(non-production only)_ — Lists seeded/active organizations and member profiles (excluding credentials) so the frontend workspace switcher can attach valid `x-user-id` / `x-organization-id` headers when `AUTH_ALLOW_DEV_HEADER_BYPASS=true`.

## RAG Evaluation Harness (`SCRUM-29`)

- **`POST /api/evaluation/run`** — Runs an automated retrieval and optional RAG generation benchmark (`{ "mode"?: "semantic" | "keyword" | "hybrid", "topK"?: number, "rerank"?: boolean, "includeGeneration"?: boolean, "cases": RagEvalDatasetCaseDto[] }`) against the authenticated tenant knowledge base and returns `RagEvalReportDto` (`recallAtK`, `precisionAtK`, `mrr`, `avg/p95` retrieval vs generation latency, token usage, and per-case scores).
