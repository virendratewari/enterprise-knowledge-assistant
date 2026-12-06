# Production Deployment, Environment Separation & Backup Operations

## 1. Environment Separation (Dev vs. Production)

| Setting                                        | Development (`.env`)                     | Production (`.env.production`)                             |
| ---------------------------------------------- | ---------------------------------------- | ---------------------------------------------------------- |
| `NODE_ENV`                                     | `development`                            | `production`                                               |
| `AUTH_ALLOW_DEV_HEADER_BYPASS`                 | `true` (optional dev workspace switcher) | **Must be `false`** (enforced in `env.ts`)                 |
| `JWT_SECRET` / `JWT_REFRESH_SECRET`            | Local dev placeholders allowed           | Distinct non-default >= 32-char secrets (enforced on boot) |
| `WORKSPACE_CONTEXT` (`/api/workspace/context`) | Enabled in non-production                | Disabled automatically (`app.ts`)                          |
| Error Responses                                | Detailed diagnostic message              | Generic error message; credentials scrubbed                |

Copy `.env.production.example` to `.env.production` (gitignored) and supply cryptographically random `POSTGRES_PASSWORD`, `JWT_SECRET`, and `JWT_REFRESH_SECRET` values before deployment.

## 2. Production Compose Stack (`docker-compose.prod.yml`)

Services:

- **`postgres`** (`docker.io/pgvector/pgvector:pg17`): Durable database volume `eka_pg_prod_data` initialized with `CREATE EXTENSION vector`.
- **`migrate`**: Runs `npx --workspace=@eka/api prisma migrate deploy` once PostgreSQL passes healthchecks.
- **`api`** (`infra/docker/api/Dockerfile`): Multi-stage Node 22 Alpine image running as non-root `node`, persisting uploaded documents in `eka_uploads_prod_data`, with background ingestion worker concurrency (`INGESTION_WORKER_CONCURRENCY`) and `/api/health` readiness probes.
- **`web`** (`infra/docker/web/Dockerfile` + `infra/docker/web/nginx.conf`): Nginx static SPA hosting with unbuffered `/api/*` SSE reverse proxying and History API SPA fallback.
- **`ollama`** _(optional profile `bundled-ollama`)_: Uses external/host Ollama (`http://host.docker.internal:11434`) by default, or pass `--profile bundled-ollama` to run Ollama inside Compose.

Start production stack:

```bash
docker compose --env-file .env.production -f docker-compose.prod.yml up -d --build
```

Verify health:

```bash
curl -sf http://localhost:8080/api/health
curl -sf http://localhost:8080/api/ready
```

## 3. PostgreSQL + `pgvector` Backup & Restore

### Create a Verified Backup

```bash
npm run db:backup
# Or target the production container explicitly:
CONTAINER_NAME=eka-postgres-prod ENV_FILE=.env.production bash infra/scripts/backup-db.sh
```

This creates a compressed PostgreSQL custom archive (`backups/eka_backup_<timestamp>.dump`) and SHA-256 checksum (`backups/eka_backup_<timestamp>.dump.sha256`). Store backup dumps outside ephemeral container volumes (and never commit `backups/`).

### Verify or Restore from Backup

Non-destructive verification into an isolated scratch database:

```bash
bash infra/scripts/restore-db.sh backups/eka_backup_<timestamp>.dump --target-db eka_backup_verify --create-db
```

Full in-place restore into the configured primary database:

```bash
npm run db:restore -- backups/eka_backup_<timestamp>.dump
```

Both commands verify the `.sha256` checksum, ensure `CREATE EXTENSION IF NOT EXISTS vector`, restore via `pg_restore --clean --if-exists --no-owner --no-acl`, and confirm `vector` extension version + table row counts.

## 4. CI Pipeline (`.github/workflows/ci.yml`)

Every push and pull request targeting `main` or `develop` executes:

1. `npm run format:check` (`prettier`)
2. `npm run db:generate` & `npm run db:migrate` against `pgvector/pgvector:pg17`
3. `npm run build` (`@eka/shared` -> `@eka/api` -> `@eka/web`)
4. `npm run typecheck` (`tsc`)
5. `npm run lint` (`oxlint` — 0 warnings, 0 errors)
6. `npm run test:ci` (unit, auth, RBAC, security isolation, ingestion worker, and evaluation suites)
