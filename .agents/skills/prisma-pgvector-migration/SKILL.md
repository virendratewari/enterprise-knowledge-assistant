---
name: prisma-pgvector-migration
description: >-
  Use this skill when modifying apps/api/prisma/schema.prisma, creating SQL migrations
  with pgvector columns or indexes, or regenerating the Prisma 7 client.
---

# Prisma 7 + pgvector Migration Workflow

Use this workflow whenever database tables, enums, constraints, or vector/full-text indexes change:

1. **Ensure PostgreSQL (`pgvector`) is running**
   - Start container if needed: `npm run db:up`.
2. **Update Schema (`apps/api/prisma/schema.prisma`)**
   - Enforce `organizationId` foreign keys and composite indexes on all tenant-owned models.
   - Keep `document_chunks.embedding` as `Unsupported("vector(768)")?` for `nomic-embed-text`.
   - Validate schema: `npm exec --workspace=@eka/api -- prisma validate`.
3. **Create Reviewable Migration**
   - Run `npm exec --workspace=@eka/api -- prisma migrate dev --create-only --name <descriptive_name>`.
   - Inspect the generated SQL under `apps/api/prisma/migrations/<timestamp>_<name>/migration.sql`.
   - Add custom PostgreSQL statements (e.g., `CREATE EXTENSION IF NOT EXISTS vector`, `CHECK` constraints, `HNSW` or `GIN` full-text indexes) directly into `migration.sql` before applying.
4. **Apply & Regenerate**
   - Run `npm run db:migrate` and `npm run db:generate`.
   - Inspect live table/index definitions via `podman exec eka-postgres psql -U eka_user -d enterprise_knowledge_assistant -c "\d <table_name>"`.
   - Run `npm run build && npm run typecheck && npm run lint && npm run test`.
