---
name: rag-security-verification
description: >-
  Use this skill when implementing or reviewing authentication, RBAC, document uploads,
  pgvector retrieval queries, or RAG prompt construction to verify security boundaries.
---

# RAG Security Verification Checklist

Run through these checks before completing any ingestion, retrieval, auth, or RAG story:

1. **Tenant & Document Authorization**
   - Confirm every query on `documents`, `document_chunks`, `ingestion_jobs`, and `chat_sessions` filters by `organizationId` at the SQL/Prisma layer.
   - Confirm retrieval queries enforce `is_restricted = false` OR an explicit matching `document_permissions` grant (`user_id` or `role_id` via `membership_roles`).
2. **SQL Injection & Parameterization**
   - Inspect all `$queryRaw` / `pool.query` calls to verify vector literals (`$1::vector`), full-text queries, and filters use bound parameters with zero string interpolation.
3. **Upload & Parsing Hardening**
   - Confirm MIME type, file extension, and max byte size are validated server-side before storage and parsing.
   - Confirm empty, oversized, or corrupted files transition the document/job to `FAILED` without crashing the process.
4. **Prompt Injection & Output Safety**
   - Verify retrieved chunks are clearly delimited as untrusted reference context in the LLM prompt and instructed not to override system rules.
   - Verify API error responses and structured logs omit passwords, JWTs, `DATABASE_URL`, and raw stack traces in production.
5. **Automated Security Tests**
   - Add Vitest tests proving cross-organization reads fail and unauthorized restricted documents never appear in retrieval results.
