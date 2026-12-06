import {
  ApiRequestError,
  buildAuthHeaders,
  fetchCurrentUserProfile,
  refreshAuthToken,
  saveStoredSession,
  sessionFromAuthResponse,
  type ClientAuthSession,
} from "./authApi";

type SessionUpdateListener = (next: ClientAuthSession | null, reason?: string) => void;

const REFRESH_LEEWAY_MS = 15_000;

let inFlightRefresh: {
  refreshToken: string;
  promise: Promise<ClientAuthSession>;
} | null = null;

const listeners = new Set<SessionUpdateListener>();

export function subscribeSessionUpdates(listener: SessionUpdateListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function notifyListeners(next: ClientAuthSession | null, reason?: string): void {
  saveStoredSession(next);
  for (const listener of listeners) {
    listener(next, reason);
  }
}

export async function refreshJwtSession(
  current: Extract<ClientAuthSession, { mode: "jwt" }>,
): Promise<ClientAuthSession> {
  if (inFlightRefresh && inFlightRefresh.refreshToken === current.refreshToken) {
    return inFlightRefresh.promise;
  }

  const refreshPromise = refreshAuthToken({ refreshToken: current.refreshToken })
    .then(async (authData) => {
      const refreshed = sessionFromAuthResponse(authData, current.activeOrganizationId);
      if (
        refreshed.mode === "jwt" &&
        refreshed.activeOrganizationId !== authData.activeOrganizationId
      ) {
        try {
          const profile = await fetchCurrentUserProfile(refreshed);
          const synced: ClientAuthSession = {
            ...refreshed,
            activeOrganizationId: profile.activeOrganizationId,
            roles: profile.roles,
            memberships: profile.memberships,
          };
          notifyListeners(synced);
          return synced;
        } catch {
          // Fall back to refreshed membership roles when profile sync is unavailable
        }
      }

      notifyListeners(refreshed);
      return refreshed;
    })
    .catch((err) => {
      const message =
        err instanceof Error && err.message
          ? err.message
          : "Your session expired. Please sign in again.";
      notifyListeners(null, message);
      throw err instanceof ApiRequestError
        ? err
        : new ApiRequestError(401, "SESSION_EXPIRED", message);
    })
    .finally(() => {
      if (inFlightRefresh?.promise === refreshPromise) {
        inFlightRefresh = null;
      }
    });

  inFlightRefresh = {
    refreshToken: current.refreshToken,
    promise: refreshPromise,
  };

  return refreshPromise;
}

export async function resolveValidSession(session: ClientAuthSession): Promise<ClientAuthSession> {
  if (session.mode !== "jwt") {
    return session;
  }

  if (Date.now() < session.expiresAtMs - REFRESH_LEEWAY_MS) {
    return session;
  }

  return refreshJwtSession(session);
}

/**
 * Executes an authenticated API request, proactively refreshing expiring JWT tokens
 * and retrying once if the API responds with HTTP 401.
 */
export async function authorizedFetch(
  session: ClientAuthSession,
  input: string,
  init: RequestInit = {},
): Promise<Response> {
  const activeSession = await resolveValidSession(session);
  const mergedHeaders = new Headers(init.headers);
  const authHeaders = buildAuthHeaders(activeSession);
  for (const [key, value] of Object.entries(authHeaders)) {
    mergedHeaders.set(key, value);
  }

  const firstResponse = await fetch(input, {
    ...init,
    headers: mergedHeaders,
  });

  if (firstResponse.status !== 401 || activeSession.mode !== "jwt") {
    return firstResponse;
  }

  const refreshed = await refreshJwtSession(activeSession);
  const retryHeaders = new Headers(init.headers);
  for (const [key, value] of Object.entries(buildAuthHeaders(refreshed))) {
    retryHeaders.set(key, value);
  }

  return fetch(input, {
    ...init,
    headers: retryHeaders,
  });
}
