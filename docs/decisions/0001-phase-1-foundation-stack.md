# ADR 0001: Phase 1 Foundation Stack & Tooling

- **Status:** Accepted
- **Date:** 2026-12-06

## Context

We are establishing the Phase 1 foundation for the Enterprise Knowledge Assistant monorepo (`apps/api`, `apps/web`, `packages/shared`). During initial environment verification we observed:

1. TypeScript `7.0.2` is installed in the workspace, while `typescript-eslint@8.x` currently declares peer compatibility `<6.1.0`. `apps/web` already uses `oxlint`.
2. Local Ollama exposes `nomic-embed-text:latest` (verified output dimension: **768** via `POST /api/embed`) and `qwen2.5-coder:14b`.
3. Container tooling on a workstation may be Docker Compose or Podman (without `podman-compose`), and host port `5432` may already be bound by another local database.

## Decisions

1. **Shared contracts in `@eka/shared`:** Keep API response envelopes and health/readiness types in `packages/shared` so backend and frontend share one contract.
2. **Express app factory separation:** Separate `createApp(dependencies)` (`apps/api/src/app.ts`) from process startup (`apps/api/src/server.ts`) so HTTP routes can be tested in-process with Supertest and dependency injection without binding sockets.
3. **Strict Zod environment validation:** Validate `process.env` at startup via `parseEnv` (`apps/api/src/config/env.ts`) and resolve the monorepo root `.env` explicitly so workspace scripts (`npm run dev --workspace=@eka/api`) behave identically to root invocations.
4. **Provider interfaces from day one:** Define `AiProviderHealthClient` in `apps/api/src/infrastructure/ollama/client.ts` rather than coupling routes directly to Ollama HTTP details.
5. **Confirmed embedding dimension:** Record `OLLAMA_EMBED_DIMENSION=768` for `nomic-embed-text` after verifying actual `/api/embed` output prior to Phase 2 vector column migrations.
6. **Linting with `oxlint` + Prettier:** Use `oxlint` across `@eka/shared`, `@eka/api`, and `@eka/web` for fast, TypeScript 7-compatible linting alongside Prettier formatting.
7. **Container portability:** Provide `docker-compose.yml` for `docker.io/pgvector/pgvector:pg17` with configurable `POSTGRES_PORT` and `infra/scripts/db.sh` supporting both `docker compose` and `podman`.

## Consequences

- Zero peer-dependency conflicts with TypeScript 7.
- Database migrations in Phase 2 can safely target `vector(768)` for `nomic-embed-text` while keeping the dimension explicitly documented and configured.
- `/api/ready` catches missing Ollama models or missing `pgvector` extension early instead of failing silently at query time.
