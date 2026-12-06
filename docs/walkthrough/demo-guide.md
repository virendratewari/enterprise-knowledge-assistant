# Enterprise Knowledge Assistant — Demo & Architecture Walkthrough

## 1. Seed the Rich Demo Dataset

Ensure PostgreSQL (`pgvector`) and Ollama (`nomic-embed-text`, `qwen2.5-coder:14b`) are running, then populate the demo tenant:

```bash
npm run db:up
npm run db:migrate
npm run demo:seed
```

This creates the `acme-demo` workspace (`Acme Enterprise Demo`) with three RBAC roles and sample accounts (password: `DemoPass123!`):

| Account                  | Role     | Permissions                                                              |
| ------------------------ | -------- | ------------------------------------------------------------------------ |
| `demo.admin@acme.local`  | `ADMIN`  | Upload, delete, manage document ACLs, manage members, inspect audit logs |
| `demo.member@acme.local` | `MEMBER` | Upload/ingest, chat, read org docs & restricted docs granted to `MEMBER` |
| `demo.viewer@acme.local` | `VIEWER` | Read/search authorized docs and read existing sessions only              |

Seeded documents:

1. `Demo: Hybrid Work & Benefits Policy` (Org-wide — remote work & `$1250` stipend facts)
2. `Demo: PostgreSQL & pgvector Incident Runbook` (Org-wide — `ERR_PG_POOL_904`, `ERR_PGVECTOR_768_MISMATCH`)
3. `Demo: Restricted Executive Security Standard` (Restricted ACL — shared explicitly with `MEMBER` role)

## 2. End-to-End UI Demo Flow (`http://localhost:5173`)

1. **Protected Route Gate (`/login` & `/register`):**
   - Navigate directly to `http://localhost:5173/access` while signed out -> redirects cleanly to `/login`.
   - Sign in as `demo.admin@acme.local` / `DemoPass123!` (JWT Bearer session with transparent single-flight `/api/auth/refresh` rotation).
2. **Source Library & Document ACLs (`/library`):**
   - Inspect uploaded documents, ingestion job telemetry (`READY` / `COMPLETED`), and open `Demo: Restricted Executive Security Standard` -> **Sharing & Permissions** panel to view/grant/revoke user or role grants.
   - Upload a new `.txt`, `.pdf`, or `.docx` document with optional `Restricted access` toggle and watch automatic extraction, chunking, and 768-dim embedding complete.
3. **Ask AI Workspace & SSE Citations (`/chat`):**
   - Ask _"How much is the home-office equipment stipend and how do we resolve ERR_PG_POOL_904?"_ in `Hybrid` mode.
   - Observe streamed tokens from Ollama `qwen2.5-coder:14b`, clickable `[1]`/`[2]` citation chips linking back to **Source Citations** chunks and **Source Library**.
   - Test insufficient-evidence safety by asking an ungrounded question (e.g., _"What is our lunar office dress code?"_) and confirm `Insufficient evidence:` fallback behavior.
4. **Access & Audit Governance (`/access`):**
   - Invite existing users, edit member roles (`ADMIN`/`MEMBER`/`VIEWER`), filter security audit logs (`AUTH_LOGIN`, `DOCUMENT_PERMISSION_GRANTED`, etc.), and rotate JWT tokens manually.
   - Sign in as a user belonging to multiple organizations and switch tenants live via **Workspace Tenant** selector.

## 3. API & Evaluation Walkthrough (`dev.http`)

- Interactive requests covering Health/Readiness, Auth/JWT, Org RBAC, Document Upload & Permissions, Async Background Ingestion (`{ "async": true }` -> `202 Accepted` + `GET /api/ingestion/telemetry`), Hybrid Retrieval (`rerank: true`), RAG Q&A / SSE Chat, and RAG Evaluation (`POST /api/evaluation/run`) are ready in [dev.http](../../dev.http) and documented in [endpoints.md](../api/endpoints.md).
