# Enterprise Knowledge Assistant — Monorepo Rules

These rules apply across the entire `enterprise-knowledge-assistant` repository.

## 1. Architecture & Monorepo Boundaries

- **Packages:**
  - `apps/api` (`@eka/api`) — Node.js + Express + TypeScript REST/SSE backend, Prisma 7 ORM, `pgvector`, and Ollama integration.
  - `apps/web` (`@eka/web`) — React 19 + TypeScript + Vite frontend.
  - `packages/shared` (`@eka/shared`) — Shared request/response contracts, DTOs, and domain types consumed by both API and Web.
- **Single source of truth for contracts:** Define shared API response envelopes and endpoint DTO types in `packages/shared/src/` rather than duplicating interfaces across `apps/api` and `apps/web`.
- **Build order:** Always build `@eka/shared` before `@eka/api` and `@eka/web` (`npm run build` handles this order).

## 2. Development & Jira Workflow

Follow the working agreement in `enterprise_knowledge_assistant_implementation_plan.md`:

1. **Ticket-driven execution:** Work systematically from Jira (`SCRUM` on `virendrarg.atlassian.net`). Before starting a story, transition it to `In Progress`; after verification passes, transition it to `Done` with a concise summary comment.
2. **Design before code:** Clarify concept, component boundaries, failure modes, and tenant/security impact before editing.
3. **Documentation & HTTP collection integrity:** Keep `README.md`, `docs/architecture/overview.md`, `docs/api/endpoints.md`, ADRs in `docs/decisions/`, and the root `dev.http` request collection updated whenever architecture, endpoints, payloads, or schema change.

## 3. Code Quality & Tooling

- **Strict TypeScript:** Maintain `strict: true`, `noUncheckedIndexedAccess: true`, `exactOptionalPropertyTypes: true`, and `verbatimModuleSyntax: true` (inherited from `tsconfig.base.json`).
- **Linting & Formatting:** Every change must pass:
  - `npm run build`
  - `npm run typecheck`
  - `npm run lint` (`oxlint` — 0 warnings, 0 errors)
  - `npm run test` (`vitest run`)
  - `npm run test:e2e` (`playwright test` for frontend UI stories)
  - `npm run format:check` (`prettier`)
- **Secrets & Environment:** Never commit `.env`, credentials, tokens, or uploaded files. Document any new environment variable in `.env.example` and validate it in `apps/api/src/config/env.ts`.
