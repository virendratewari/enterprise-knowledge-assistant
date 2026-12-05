---
name: backend-feature-workflow
description: >-
  Use this skill when implementing a backend Jira story or API feature in apps/api
  (Express routes, Zod schemas, services, repositories, Ollama integration, or tests).
---

# Backend Feature Workflow

Follow this sequence for every backend story in `SCRUM`:

1. **Ticket & Scope Check**
   - Read the target Jira story (`twg jira workitem get <KEY> --site virendrarg.atlassian.net`) and confirm acceptance criteria.
   - Transition the story to `In Progress` (`--transition-id "21"`).
2. **Contract First (`packages/shared`)**
   - Add or update shared request/response DTO types in `packages/shared/src/index.ts`.
   - Rebuild `@eka/shared` (`npm run build --workspace=@eka/shared`) before editing `apps/api` or `apps/web`.
3. **Database & Domain Layering (`apps/api`)**
   - Keep routes thin: validate params/query/body with Zod, delegate to services, return envelopes via `sendSuccess`.
   - Enforce `organizationId` and `document_permissions` inside repository/SQL queries; never interpolate raw SQL values.
   - Keep external AI/storage dependencies behind TypeScript interfaces and inject them via `createApp(deps)`.
   - Use `.js` extensions on relative ESM imports.
4. **Testing**
   - Add unit tests in `apps/api/tests/` for pure domain logic and Supertest route tests using `createApp`.
   - For repository/vector stories, verify against the running `eka-postgres` container.
5. **Verification & Documentation**
   - Run `npm run format && npm run build && npm run typecheck && npm run lint && npm run test && npm run format:check`.
   - Update `docs/api/endpoints.md`, `dev.http`, `docs/architecture/overview.md`, and ADRs in `docs/decisions/` whenever API routes, payloads, contracts, or architecture change.
   - Transition the Jira story to `Done` (`--transition-id "41"`) with a verification summary comment.
