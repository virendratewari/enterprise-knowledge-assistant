# ADR 0011: Production Container Stack, CI Verification Pipeline, and Verified PostgreSQL Backups

## Status

Accepted (`SCRUM-30`)

## Context

Completing Phase 10 production readiness required packaging the API (`@eka/api`) and SPA frontend (`@eka/web`) into reproducible container images, enforcing strict dev/prod configuration boundaries, automating lint/build/database-backed test checks in CI, and providing checksum-verified backup/restore procedures for `pgvector` data.

## Decisions

1. **Multi-Stage Containers & Nginx SSE Proxy (`infra/docker/`, `docker-compose.prod.yml`):**
   - Built slim non-root Node 22 Alpine images for `@eka/api` (`dist/` + Prisma generated client + migrations) and Nginx 1.27 Alpine for `@eka/web`.
   - Configured Nginx with unbuffered HTTP/1.1 `/api/` proxying (preserving SSE streaming responses) and History API `try_files` SPA fallback for client routes (`/login`, `/register`, `/library`, `/chat`, `/access`, `/readiness`).
   - Hardcoded `AUTH_ALLOW_DEV_HEADER_BYPASS="false"` and mandatory non-default `JWT_SECRET`, `JWT_REFRESH_SECRET`, and `POSTGRES_PASSWORD` checks inside `docker-compose.prod.yml` and `.env.production.example`.
2. **Continuous Integration (`.github/workflows/ci.yml`):**
   - Runs formatting (`prettier --check`), Prisma generation/migration against `pgvector/pgvector:pg17`, workspace builds, TypeScript typechecks, `oxlint`, and `npm run test:ci` (covering all unit, auth, RBAC, security isolation, ingestion worker, and evaluation metric suites cleanly without requiring GPU-bound Ollama inference).
3. **Checksum-Verified Backup & Restore (`infra/scripts/backup-db.sh`, `restore-db.sh`):**
   - Streams custom-format dumps (`pg_dump -Fc --no-owner --no-acl`) plus `.sha256` verification sidecars across Docker, Podman, or host PostgreSQL CLI tools, with non-destructive `--target-db ... --create-db` restore drill support.

## Consequences

- Teams can build and deploy the full multi-tenant application using `docker compose --env-file .env.production -f docker-compose.prod.yml up -d --build`, run CI gates automatically on PRs, demo features using `npm run demo:seed`, and test database recovery non-destructively prior to production restores.
