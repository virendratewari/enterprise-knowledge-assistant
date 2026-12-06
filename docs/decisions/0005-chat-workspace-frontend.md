# ADR 0005: Ask AI Chat Workspace, SSE Streaming UI & Citation Navigation

- **Status:** Accepted
- **Date:** 2026-12-06
- **Jira:** SCRUM-23

## Context

Phase 7 exposes the Phase 6 RAG & persistent chat endpoints (`SCRUM-22`) inside the React 19 Vite UI (`apps/web`) while adhering to the dark obsidian + indigo-violet layout theme, strict `oxlint`/React 19 hooks rules, XSS-safe content rendering, and full Playwright E2E + responsive UI verification.

## Decisions

1. **Typed Fetch + SSE Client (`apps/web/src/services/chatApi.ts`):** Implement relative `/api/chat/*` session CRUD and `streamChatMessage` (`Accept: text/event-stream`, `stream: true`) using `ReadableStream` chunk buffering normalized for `\r\n`, `AbortSignal` cancellation, and structured parsing for `meta`, `token`, `done`, and `error` SSE events.
2. **`useChatWorkspace` State Hook (`apps/web/src/hooks/useChatWorkspace.ts`):** Centralize session creation/switching/deletion, chronological history loading, optimistic live token streaming, abort cleanup on unmount/re-submit, and error recovery without corrupting persisted thread state. Reset state cleanly across workspace tenant/user switches via React `key` on `ChatWorkspaceView`.
3. **Dribbble-Aligned 3-Pane Workspace (`apps/web/src/features/chat/`):**
   - **Prompt Composer Card:** Multi-line input, `Hybrid | Semantic | Keyword` focus selector, quick suggested prompts, and active `Ask AI` / `Stop Streaming` controls.
   - **Session History Sidebar (`ChatSessionSidebar.tsx`):** Persistent session creation, switching, message count badges, and deletion.
   - **Thread & Right-Hand Citation Panel (`ChatWorkspaceView.tsx`, `SourceCitationsPanel.tsx`):** Renders assistant text via pure React nodes (zero `dangerouslySetInnerHTML`) turning inline `[N]` markers into clickable source pills, displays `Insufficient evidence` badges, shows latency/source/token metrics, and lets users inspect chunk excerpts or jump directly to the cited document in **Source Library**.

## Consequences

- Streaming responses appear token-by-token without buffering the entire generation, while cancellation or backend errors preserve persisted conversation history cleanly.
- End-to-end Playwright coverage exercises live PostgreSQL + Ollama SSE streaming alongside mocked failure recovery across desktop and mobile viewports.
