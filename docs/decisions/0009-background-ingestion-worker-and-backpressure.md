# ADR 0009: Background Ingestion Worker Queue, Concurrency Control, Backpressure, and Crash Recovery

## Status

Accepted (`SCRUM-28`)

## Context

Previously, `POST /api/documents/:id/ingest` executed text extraction, chunking, and batched Ollama embedding calls directly inside the HTTP request lifecycle without global concurrency limits, bounded backpressure, or automated background recovery. Multiple simultaneous large uploads could overload local Ollama inference or leave `ingestion_jobs` stranded in `PROCESSING` after a process restart.

## Decisions

1. **Bounded In-Process Worker Queue (`ingestionWorker.ts`):**
   - Coordinates all ingestion jobs under a strict concurrency semaphore (`INGESTION_WORKER_CONCURRENCY`, default `2`) and a bounded FIFO wait queue (`INGESTION_QUEUE_MAX_SIZE`, default `50`).
   - Deduplicates concurrent submissions for the same `documentId` via an `inflightByDoc` map so duplicate enqueues attach cleanly without spawning redundant jobs.
   - Rejects overflow submissions immediately with `429 TooManyRequestsError` when the wait queue is saturated (backpressure).
2. **Dual Sync/Async Execution Mode (`POST /api/documents/:id/ingest`):**
   - When `{ "async": true }`, enqueues the job in PostgreSQL (`QUEUED` / `PENDING`) and immediately returns `202 Accepted` (`QueuedIngestionResponseData`) while background workers execute and report live progress via `GET /api/documents/:id/status`.
   - When `async` is omitted or `false`, executes through the exact same worker concurrency/backpressure queue and awaits completion (`200 OK`) so existing synchronous clients and tests keep consistent behavior.
3. **Transient Failure Retry, Partial Embedding Preservation & Startup Recovery:**
   - Background jobs classify transient errors (`EmbeddingError`, `ServiceUnavailableError`, network/DB timeouts) separately from deterministic failures (`DocumentExtractionError`, `NotFoundError`).
   - Transient failures re-queue the same `IngestionJob` back to `QUEUED` (incrementing `attempts` up to `INGESTION_JOB_MAX_ATTEMPTS`, spaced by `INGESTION_JOB_RETRY_DELAY_MS * attempt`), resuming from unembedded chunks only (`findUnembeddedChunks`) instead of wiping completed embeddings.
   - On server startup (`ingestionWorker.start()`), `findRecoverableJobs()` re-queues stale `PROCESSING` jobs older than `INGESTION_STALE_JOB_TIMEOUT_MS` and resumes remaining `QUEUED` jobs; `ingestionWorker.stop()` drains active jobs before DB pools close on `SIGINT`/`SIGTERM`.
4. **Telemetry Endpoint (`GET /api/ingestion/telemetry`):**
   - Exposes active/queued worker metrics, totals (`completedTotal`, `retriedTotal`, `failedTotal`, `rejectedBackpressureTotal`, `recoveredOnStartup`, `averageDurationMs`), and tenant-scoped `ingestion_jobs` counts.

## Consequences

- Long-running ingestion runs asynchronously with predictable concurrency bounds against Ollama and PostgreSQL while preserving partial embedding progress across transient failures and server restarts.
