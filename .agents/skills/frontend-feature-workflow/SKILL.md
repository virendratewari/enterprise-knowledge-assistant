---
name: frontend-feature-workflow
description: >-
  Use this skill when implementing a frontend Jira story or React UI feature in apps/web
  (services, hooks, components, SSE streaming, or views).
---

# Frontend Feature Workflow

Follow this sequence for every frontend story in `SCRUM`:

1. **Ticket & Contract Check**
   - Read the target Jira story (`twg jira workitem get <KEY> --site virendrarg.atlassian.net`) and transition it to `In Progress` (`--transition-id "21"`).
   - Verify the backing backend endpoint contracts exist in `packages/shared/src/index.ts` and rebuild `@eka/shared` if updated.
2. **Typed API & Streaming Services (`apps/web/src/services/`)**
   - Add relative `/api/...` fetch/SSE helpers in `apps/web/src/services/` typed with `@eka/shared` DTOs.
   - Handle non-2xx JSON `ApiErrorResponse` payloads cleanly and support `AbortSignal` cancellation.
3. **Hooks & UI Components (`apps/web/src/`)**
   - Keep business state and polling/SSE logic in `hooks/` and presentational UI in `features/` and `components/`.
   - Handle loading, empty, success, and recoverable error states explicitly.
   - Avoid synchronous `setState` inside `useEffect` (keep `oxlint` at 0 warnings).
   - Never render untrusted LLM or document text via `dangerouslySetInnerHTML`.
4. **Verification**
   - Run `npm run format && npm run build && npm run typecheck && npm run lint && npm run format:check`.
   - Verify the live UI in the browser against the running Express API (`npm run dev`) when UI flows change.
   - Transition the Jira story to `Done` (`--transition-id "41"`) with a verification summary comment.
