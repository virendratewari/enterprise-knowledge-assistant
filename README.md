# Enterprise Knowledge Assistant

A local-first, production-oriented Multi-Tenant Retrieval-Augmented Generation (RAG) platform built with TypeScript across a unified monorepo.

## Tech Stack

- **Frontend:** React 19 + TypeScript + Vite + Tailwind CSS v4 (`apps/web`, `@eka/web`)
- **Backend:** Node.js 22 + Express 5 + TypeScript + Zod + Prisma 7 (`apps/api`, `@eka/api`)
- **Shared Contracts:** Strict DTOs & API envelopes (`packages/shared`, `@eka/shared`)
- **Database:** PostgreSQL 17 + `pgvector` HNSW vector index + PostgreSQL GIN full-text search
- **AI Runtime:** Ollama (`nomic-embed-text` 768-dim embeddings, `qwen2.5-coder:14b` chat generation)
- **Tooling & Verification:** Vitest, Supertest, Playwright E2E, `oxlint`, Prettier, GitHub Actions CI

## Prerequisites

- **Node.js** 22+ and **npm** 10+
- **Docker Compose** or **Podman** (to run PostgreSQL 17 with `pgvector`)
- **Ollama** running locally on `http://localhost:11434` with:
  - `ollama pull nomic-embed-text`
  - `ollama pull qwen2.5-coder:14b`

## Quick Start (Local Development)

1. **Configure environment variables:**

   ```bash
   cp .env.example .env
   ```

   > Note: If port `5432` is already in use on your host, set `POSTGRES_PORT=5433` and update `DATABASE_URL` in `.env` accordingly. Never commit `.env` or `.env.production`.

2. **Install dependencies and build workspaces:**

   ```bash
   npm install
   npm run build
   ```

3. **Start PostgreSQL (`pgvector`), run migrations, and seed data:**

   ```bash
   npm run db:up
   npm run db:migrate
   npm run db:generate
   npm run db:seed
   npm run demo:seed   # optional rich multi-doc + RBAC demo dataset
   ```

4. **Start the API and React frontend:**

   ```bash
   npm run dev
   ```

   - API: `http://localhost:3000`
   - Web App: `http://localhost:5173` (proxying `/api/*` to the API)

## Verification & Operations Scripts

- `npm run build` — Build `@eka/shared`, `@eka/api`, and `@eka/web`
- `npm run typecheck` — Strict TypeScript check across all workspaces
- `npm run lint` — `oxlint` across all workspaces (0 warnings, 0 errors)
- `npm run format:check` — Prettier formatting check
- `npm run test` — Full Vitest unit + PostgreSQL/pgvector/Ollama integration suite
- `npm run test:ci` — CI test suite (unit + PostgreSQL integration specs without live Ollama)
- `npm run test:e2e` — Playwright Chromium E2E & responsive UI suite
- `npm run db:backup` / `npm run db:restore -- <file.dump>` — Checksum-verified PostgreSQL + `pgvector` backup & restore

## Production Deployment

Production deployments use multi-stage Dockerfiles (`infra/docker/api/Dockerfile`, `infra/docker/web/Dockerfile`), Nginx reverse-proxying (`/api/` with unbuffered SSE support and SPA fallback), strict production secret validation (`AUTH_ALLOW_DEV_HEADER_BYPASS=false`), and [docker-compose.prod.yml](docker-compose.prod.yml) with [.env.production.example](.env.production.example). See [Deployment & Backup Operations](docs/operations/deployment-and-backup.md).

## Documentation

- [Demo & Walkthrough Guide](docs/walkthrough/demo-guide.md)
- [Deployment, CI & Backup Operations](docs/operations/deployment-and-backup.md)
- [Architecture Overview & Phase Checklist](docs/architecture/overview.md)
- [API Endpoints Reference](docs/api/endpoints.md)
- [Architecture Decision Records (ADRs 0001–0011)](docs/decisions/)
