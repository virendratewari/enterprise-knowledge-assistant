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
   - Follow the `AI Internal Knowledge Search by Mohammed TAYOR on Dribbble.jpg` dark obsidian + indigo-violet Tailwind v4 theme inside `AppShell` (`#0b0e17` canvas, `#0d111c` sidebar, `#121726` cards, `StatusPill` badges, `lucide-react` icons).
   - Handle loading, empty, success, and recoverable error states explicitly.
   - Avoid synchronous `setState` inside `useEffect` (keep `oxlint` at 0 warnings).
   - Never render untrusted LLM or document text via `dangerouslySetInnerHTML`.
4. **Verification (Build + Playwright E2E)**
   - Add or update Playwright E2E and UI/UX validation tests under `apps/web/e2e/*.spec.ts` (zero console/page errors, live API flow, desktop + mobile layout overflow checks).
   - Run `npm run format && npm run build && npm run typecheck && npm run lint && npm run format:check && npm run test:e2e`.
   - Inspect Playwright failure screenshots or captured previews visually whenever UI layout changes.
   - Transition the Jira story to `Done` (`--transition-id "41"`) with a verification summary comment.
