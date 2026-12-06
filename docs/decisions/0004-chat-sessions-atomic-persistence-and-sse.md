# ADR 0004: Chat Sessions, Atomic Exchange Persistence & SSE Streaming

- **Status:** Accepted
- **Date:** 2026-12-06
- **Jira:** SCRUM-22

## Context

Interactive Q&A requires persistent multi-turn `chat_sessions` and `chat_messages` scoped strictly to the creating `(organizationId, userId)` pair, real-time Server-Sent Events (SSE) token streaming from Ollama (`qwen2.5-coder:14b`), and strict failure isolation so timeouts, model errors, or client disconnects never leave orphaned `USER` messages or partial `ASSISTANT` replies in PostgreSQL.

## Decisions

1. **Tenant + Owner Session Scoping (`chat.repository.ts`, `chat.service.ts`):** Every session lookup, message listing, message post, and deletion queries by `{ id, organizationId, userId }`, returning `404 NotFoundError` for unauthorized or cross-tenant callers.
2. **Compute-First, Single-Transaction `appendExchange` Persistence:** For both standard JSON and SSE streaming turns (`POST /api/chat/:id/messages`), prior session history (`USER` + `ASSISTANT`) is loaded read-only, retrieval and full LLM generation complete in memory first, and `chatRepo.appendExchange` writes both `USER` and `ASSISTANT` rows (`createdAt` spaced monotonically by 1 ms) plus updates `chat_sessions.updated_at` inside one Prisma `$transaction`. Failed generations, timeouts, empty streams, and premature client aborts skip DB mutation completely.
3. **Dual JSON + SSE Response Contract on `POST /api/chat/:id/messages`:**
   - Default JSON returns `SendChatMessageResponseData` (`200 OK`).
   - When `stream: true` in the JSON body or `Accept: text/event-stream` is sent, validation (`400`), auth (`401`/`403`), and session checks (`404`) still fail with standard JSON error responses before headers are flushed; once streaming starts (`200 text/event-stream`), the endpoint emits `meta`, incremental `token` (`{ delta }`), and terminal `done` (with persisted `SendChatMessageResponseData`) or sanitized `error` frames.
4. **Session CRUD (`POST/GET /api/chat/sessions`, `DELETE /api/chat/sessions/:id`):** Expose session creation, session listing with message counts (`updatedAt DESC`), chronological message history (`GET /api/chat/:id/messages`), and owner-scoped deletion.

## Consequences

- Conversation history remains transactionally consistent across Ollama restarts, timeouts, and browser tab closes during SSE streams.
- Phase 7 (`apps/web`) chat UI can connect directly via `fetch` SSE streaming or standard JSON requests using shared contracts in `@eka/shared`.
