# ADR 0007: RBAC, Document Permissions Management, Rate Limiting & Audit Logs

- **Status:** Accepted
- **Date:** 2026-12-06
- **Jira:** SCRUM-25

## Context

Phase 8 completes enterprise security hardening across `@eka/api`: role-based access control (`ADMIN`, `MEMBER`, `VIEWER`), explicit `document_permissions` management for restricted knowledge sources, API & brute-force rate limiting, strict security headers, and persistent `audit_logs` telemetry.

## Decisions

1. **RBAC Guards (`apps/api/src/middleware/rbac.ts`):**
   - `requireRoles("ADMIN")` restricts `/api/organizations/*` membership management and `/api/audit-logs` strictly to active organization administrators (`403 ForbiddenError` otherwise).
   - `requireContentWritePermission` blocks read-only `"VIEWER"` roles from mutating documents, ingesting chunks, managing permissions, or creating/deleting chat sessions (`403`).
   - Document deletion (`DELETE /api/documents/:id`) and `document_permissions` endpoints (`GET/POST/DELETE /api/documents/:id/permissions`) enforce `doc.uploadedById === auth.userId || isAdmin(auth)` and reject cross-tenant user targets (`404`).
2. **Organization Membership Management (`/api/organizations/members`):** Expose admin-only member listing, user onboarding by email, role replacement (`ADMIN`, `MEMBER`, `VIEWER`), and removal while blocking demotion or removal of the last organization `"ADMIN"` (`409 ConflictError`).
3. **Sliding-Window Rate Limiting & Hardened Helmet Headers (`rateLimit.ts`, `app.ts`):** Apply `createRateLimiter` to `/api` (`RATE_LIMIT_MAX_REQUESTS=120/min`, skipping `/api/health` and `/api/ready`) and tighter auth limits on `/api/auth` (`AUTH_RATE_LIMIT_MAX_REQUESTS=20/min`), returning `429 RATE_LIMIT_EXCEEDED` with `Retry-After` and `X-RateLimit-*` headers. Disable `x-powered-by` and enforce strict Helmet `contentSecurityPolicy`, `frameguard: deny`, `referrerPolicy: no-referrer`, and `crossOriginResourcePolicy: same-site`.
4. **Sanitized Audit Trail (`audit.repository.ts`, `audit.service.ts`, `audit.routes.ts`):** Record security-sensitive events (`AUTH_REGISTER`, `AUTH_LOGIN`, `AUTH_LOGIN_FAILED`, `AUTH_REFRESH`, `DOCUMENT_UPLOADED`, `DOCUMENT_DELETED`, `DOCUMENT_PERMISSION_GRANTED`, `DOCUMENT_PERMISSION_REVOKED`, `ORG_MEMBER_ADDED`, `ORG_MEMBER_ROLES_UPDATED`, `ORG_MEMBER_REMOVED`) while stripping password/token fields from metadata and restricting `GET /api/audit-logs` to org admins.

## Consequences

- Tenant isolation, ownership boundaries, and read-only role restrictions are enforced server-side across all REST/SSE endpoints and database queries.
- Sensitive operations leave a tamper-evident, tenant-scoped audit trail without risking credential leaks or primary request crashes.
