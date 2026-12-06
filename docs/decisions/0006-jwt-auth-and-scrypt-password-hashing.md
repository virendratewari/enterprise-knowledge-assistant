# ADR 0006: scrypt Password Hashing, Separate Access/Refresh HS256 JWTs & Auth Middleware

- **Status:** Accepted
- **Date:** 2026-12-06
- **Jira:** SCRUM-24

## Context

Phase 8 introduces real user registration, credential login, token refresh, and authenticated user profile endpoints (`/api/auth/register`, `/api/auth/login`, `/api/auth/refresh`, `/api/users/me`) replacing unauthenticated header trust while maintaining controlled local workspace switching during development/testing until frontend auth screens ship.

## Decisions

1. **Memory-Hard `scrypt` Password Hashing (`apps/api/src/modules/auth/password.ts`):** Hash passwords using Node's built-in `crypto.scrypt` (`N=16384, r=8, p=1`, 16-byte random salt, 64-byte key) stored as `scrypt$<saltHex>$<derivedHex>` and verified with `crypto.timingSafeEqual`. No native C++ addons required.
2. **HS256 JWTs with Separate Access & Refresh Secrets/Types (`apps/api/src/modules/auth/jwt.ts`):** Sign and verify standard `HS256` JWTs via `crypto.createHmac("sha256", ...)` and `crypto.timingSafeEqual`. Embed `typ: "access" | "refresh"`, `sub` (`userId`), `orgId`, `email`, `iat`, `exp`, and `jti`, with distinct `JWT_SECRET` (`900s` TTL) and `JWT_REFRESH_SECRET` (`604800s` TTL) so refresh tokens cannot authenticate API routes and access tokens cannot mint refresh pairs.
3. **Atomic Registration Transaction (`auth.repository.ts`):** `POST /api/auth/register` creates the user, workspace organization, `"ADMIN"` role (upserted if missing), `Membership`, and `MembershipRole` inside one Prisma `$transaction`.
4. **Unified Auth Context Middleware (`requestContext.ts`):** `createAuthContextResolver` prefers `Authorization: Bearer <accessToken>`, rejects malformed headers, confirms `user.isActive`, allows optional `x-organization-id` tenant switching only against verified memberships, and permits `x-user-id` / `x-organization-id` dev fallback strictly when `NODE_ENV !== "production"` and `AUTH_ALLOW_DEV_HEADER_BYPASS !== false`. `env.ts` blocks startup in `production` if dev secrets or bypass flags are enabled.

## Consequences

- Protected routes (`documents`, `retrieval`, `rag`, `chat`, `users`) share one tenant- and membership-verified authentication resolver.
- Credentials, password hashes, and signing secrets are never serialized in responses or error payloads.
- Existing non-production dev workflows and Playwright suites remain operational while JWT auth flows are ready for `SCRUM-25` (RBAC/audit logs/rate limits) and frontend auth screens.
