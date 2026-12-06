# ADR 0008: Frontend Authentication Screens, Single-Flight JWT Refresh, Protected Routes, and Access Control UI

## Status

Accepted (`SCRUM-26`)

## Context

Following backend JWT authentication (`SCRUM-24`) and enterprise RBAC, document ACLs, rate limiting, and audit logs (`SCRUM-25`), the React web client (`apps/web`) needed full authentication, session persistence, protected route enforcement, multi-tenant organization switching, and UI controls for document permissions, org membership governance, and audit logs—without breaking local dev quick persona workflows against non-production APIs.

## Decisions

1. **Session & Single-Flight Refresh Manager (`authApi.ts`, `authSessionManager.ts`, `AuthContext.tsx`):**
   - Stores authenticated `ClientAuthSession` state (`mode: "jwt"` with `accessToken`, `refreshToken`, `expiresAtMs`, or `mode: "dev-headers"` when explicitly triggered from the non-production quick persona panel) under `eka.auth.session.v1`.
   - `authorizedFetch()` proactively refreshes expiring JWT tokens (`REFRESH_LEEWAY_MS = 15s`) and retries once on HTTP `401` using a shared `inFlightRefresh` promise so concurrent API calls trigger at most one `POST /api/auth/refresh` rotation and preserve the user's selected `activeOrganizationId`.
2. **History API Protected Routing (`useRouteNavigation.ts`, `App.tsx`):**
   - Public routes `/login` and `/register` render `AuthScreen`.
   - Protected routes (`/library`, `/chat`, `/access`, `/readiness`) enforce authentication before rendering application views, preserving deep-linked destinations (`intendedRoute`) across sign-in redirects without synchronous `setState` calls inside `useEffect`.
3. **Role-Aware Governance & Document Sharing UI (`AppShell.tsx`, `AccessManagementView.tsx`, `DocumentPermissionsPanel.tsx`):**
   - `AppShell` displays signed-in user identity, assigned roles, session mode, Sign Out, and a live `Workspace Tenant` organization switcher backed by `GET /api/users/me`.
   - `DocumentDetailsDrawer` embeds `DocumentPermissionsPanel` for document owners and organization admins to list, grant (`Role` or `Member` with `READ`/`WRITE`/`ADMIN`), and revoke explicit ACL grants on restricted documents.
   - `AccessManagementView` provides self-service session/role inspection (and manual JWT rotation) for all users, plus admin-only member management and filterable security audit log viewing (`/api/organizations/members`, `/api/audit-logs`).

## Consequences

- Unauthenticated users cannot access workspace UI routes until signed in, and all backend requests carry either rotated JWT `Bearer` tokens + `x-organization-id` or explicit local dev persona headers.
- UI controls proactively respect RBAC boundaries (`VIEWER` read-only guards, uploader/admin permission checks) to eliminate spurious `403` network noise while keeping server-side enforcement authoritative.
