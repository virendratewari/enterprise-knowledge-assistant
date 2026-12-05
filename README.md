# Enterprise Knowledge Assistant

A local-first, production-oriented Retrieval-Augmented Generation (RAG) application built with TypeScript across a monorepo.

## Tech Stack

- **Frontend:** React + TypeScript + Vite (`apps/web`)
- **Backend:** Node.js + Express + TypeScript + Zod (`apps/api`)
- **Shared Contracts:** TypeScript workspace package (`packages/shared`)
- **Database:** PostgreSQL 17 + `pgvector` (`docker-compose.yml`, `infra/docker/postgres/init.sql`)
- **AI Runtime:** Ollama (`nomic-embed-text` for 768-dim embeddings, `qwen2.5-coder:14b` for generation)
- **Tooling:** Vitest + Supertest, oxlint, Prettier

## Prerequisites

- **Node.js** 22+ and **npm** 10+
- **Docker Compose** or **Podman** (to run PostgreSQL 17 with `pgvector`)
- **Ollama** running locally on `http://localhost:11434` with:
  - `nomic-embed-text`
  - `qwen2.5-coder:14b`

Verify Ollama models:

```bash
ollama list
# Pull if missing:
ollama pull nomic-embed-text
ollama pull qwen2.5-coder:14b
```

## Quick Start (Local Development)

1. **Configure environment variables:**

   ```bash
   cp .env.example .env
   ```

   > Note: If port `5432` is already in use on your host, set `POSTGRES_PORT=5433` and update `DATABASE_URL` in `.env` accordingly. Never commit `.env`.

2. **Install dependencies and build shared packages:**

   ```bash
   npm install
   npm run build
   ```

3. **Start PostgreSQL (`pgvector`), run migrations, and seed dev data:**

   ```bash
   npm run db:up
   npm run db:migrate
   npm run db:generate
   npm run db:seed
   ```

   This uses `docker compose` if available, or falls back to `podman` using the `docker.io/pgvector/pgvector:pg17` image, applies the Prisma + `pgvector` schema migration, generates the Prisma 7 client, and seeds the `acme-corp` development tenant.

4. **Start the API and React frontend:**

   ```bash
   npm run dev
   ```

   - API runs on `http://localhost:3000`
   - Web app runs on `http://localhost:5173` (proxying `/api/*` to the API)

## Verification Commands

- `npm run build` — Build `@eka/shared`, `@eka/api`, and `@eka/web`
- `npm run typecheck` — Run TypeScript typechecking across all workspaces
- `npm run lint` — Run `oxlint` across all workspaces
- `npm run test` — Run API unit and integration tests (`vitest`)
- `npm run format:check` — Verify Prettier formatting

## Endpoints (Phase 1)

- `GET /api/health` — Process liveness check
- `GET /api/ready` — Dependency readiness check (PostgreSQL + `pgvector` extension, Ollama + configured models)

## Documentation

- [Architecture Overview](docs/architecture/overview.md)
- [API Endpoints](docs/api/endpoints.md)
- [ADR 0001: Phase 1 Foundation Stack](docs/decisions/0001-phase-1-foundation-stack.md)
