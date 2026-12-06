# Architecture Overview

## Monorepo Layout

```text
enterprise-knowledge-assistant/
├── apps/
│   ├── api/            # Express + TypeScript REST API
│   └── web/            # React + TypeScript + Vite frontend
├── packages/
│   └── shared/         # Shared TypeScript contracts (@eka/shared)
├── infra/
│   ├── docker/         # Database initialization scripts
│   └── scripts/        # Local infrastructure helpers (Docker/Podman)
└── docs/
    ├── api/            # Endpoint specifications
    ├── architecture/   # System architecture & roadmap status
    └── decisions/      # Architecture Decision Records (ADRs)
```

## Phase Implementation Checklist

- [x] **Phase 1:** Project foundation (monorepo, env validation, Express API, React readiness UI, PostgreSQL + pgvector container, Ollama model verification, health/readiness endpoints, tests, README & ADR)
- [x] **Phase 2:** Database architecture (Prisma 7 schema, pgvector 768-dim migration with HNSW index, repositories, seed data, integration tests)
- [x] **Phase 3:** Document ingestion pipeline (upload, PDF/DOCX/TXT extraction, normalization, recursive chunking, idempotent job tracking)
- [x] **Phase 4:** Embedding generation (Ollama `nomic-embed-text` 768-dim provider, batching, retries, partial-progress pgvector persistence)
- [x] **Phase 5:** Semantic & hybrid retrieval (pgvector cosine distance + HNSW `ef_search`, PostgreSQL GIN full-text search, weighted RRF hybrid ranking, tenant/document auth filters)
- [x] **Phase 6:** RAG orchestration (context assembly, grounded Qwen 2.5 Coder 14B prompting, citations, insufficient-evidence handling, chat session persistence & SSE streaming)
- [x] **Phase 7:** React frontend (auth/register screens, JWT auto-refresh & protected routes, organization switcher, access/audit governance UI, document library & sharing controls, Ask AI workspace with session history & SSE streaming)
- [x] **Phase 8:** Enterprise security (JWT auth/refresh, scrypt password hashing, org membership RBAC, `document_permissions` API, API/auth rate limiting, security headers & tenant audit logs)
- [x] **Phase 9:** Performance & evaluation (background ingestion worker/queue, bounded concurrency, backpressure, retry/recovery, telemetry, optional lexical reranking, and RAG evaluation harness measuring Recall@K, Precision@K, MRR, latency & tokens)
- [x] **Phase 10:** Production readiness & deployment (multi-stage Dockerfiles, Nginx SSE proxy, production Compose stack, GitHub Actions CI workflow, checksum-verified backup/restore scripts, demo dataset & walkthrough docs)
