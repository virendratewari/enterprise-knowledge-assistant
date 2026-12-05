# Frontend Rules (`apps/web` — `@eka/web`)

These rules apply to all React, TypeScript, Vite, and CSS code under `apps/web/`.

## 1. Architecture & Module Structure

Organize `apps/web/src/` cleanly by responsibility:

- `app/` — Top-level application shell, routing, auth/session providers, and layout.
- `features/` — Domain feature modules (e.g., `auth`, `documents`, `chat`, `readiness`).
- `components/` — Reusable UI primitives (badges, modals, alerts, citation chips, empty/loading states).
- `hooks/` — Reusable custom React hooks (polling, SSE streaming, debounced inputs).
- `services/` — Typed HTTP/SSE API clients (`healthApi.ts`, `documentsApi.ts`, `chatApi.ts`, `authApi.ts`). Keep `fetch` calls and response parsing out of UI components.
- `types/` — Frontend-only view-model types. Shared API contracts must be imported from `@eka/shared`.

## 2. React 19, TypeScript & `oxlint` Standards

- **Strict TypeScript:** Satisfy `tsconfig.app.json` (`noUnusedLocals`, `noUnusedParameters`, `erasableSyntaxOnly`, `verbatimModuleSyntax`). Use `import type` for type-only imports.
- **Hooks discipline (`oxlint`):** Do not call `setState` synchronously inside `useEffect` bodies (avoid `react/set-state-in-effect` warnings). Resolve async fetches inside `useEffect` with an `active` cleanup guard, or trigger state updates from event handlers.
- **No direct backend URLs in components:** Always call relative `/api/...` paths so Vite's dev proxy (`vite.config.ts`) and production reverse proxies work without hardcoded hosts.

## 3. UX States, Streaming & Security

- **Explicit UI states:** Every async view (upload, document library, chat sessions, message history) must handle loading, empty, success, and recoverable error states clearly.
- **SSE streaming:** Buffer partial chunks safely, support cancellation (`AbortController`) on unmount or new prompt submission, and render incremental tokens without dropping final source citations.
- **Untrusted content rendering:** Never use `dangerouslySetInnerHTML` for LLM outputs, document previews, or source citations. Render text/markdown safely and link citations back to their source document and chunk metadata.
- **Accessibility & responsiveness:** Use semantic HTML (`main`, `header`, `section`, `button`, `role="alert"`), keyboard-accessible controls, and responsive layouts across desktop and mobile widths.

## 4. UI/UX Design System & Playwright Validation

- **Visual Theme & Layout Reference:** Follow the local reference `AI Internal Knowledge Search by Mohammed TAYOR on Dribbble.jpg` across all screens using Tailwind CSS v4 (`@tailwindcss/vite`) and `lucide-react`:
  - Deep obsidian canvas (`#0b0e17`), sidebar (`#0d111c`), elevated cards (`#121726`), and subtle `border-white/10` hairlines.
  - Indigo-violet primary accents (`from-[#5b6cfa] to-[#6e56cf]`) and semantic dot-indicator `StatusPill` badges (emerald for `READY`/`Online`, indigo/amber for `PROCESSING`/`PENDING`, rose for `FAILED`/`Unavailable`).
  - Keep navigation inside `AppShell` (`Ask AI`, `Source Library`, `System Readiness`, and upcoming security/access views) with tenant & user context visible.
- **Playwright E2E & UI/UX Testing:** Every frontend story must include Playwright tests under `apps/web/e2e/*.spec.ts` (`npm run test:e2e`) verifying end-to-end API integration, zero console/page errors, dark theme styling, and zero horizontal overflow on both desktop (`1280x800`) and mobile (`390x844`) viewports.
