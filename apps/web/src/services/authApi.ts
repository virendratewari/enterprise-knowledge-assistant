import type {
  ApiErrorResponse,
  ApiSuccessResponse,
  AuthSessionResponseData,
  AuthenticatedUserDto,
  CurrentUserProfileResponseData,
  LoginRequestDto,
  RefreshTokenRequestDto,
  RegisterRequestDto,
  UserOrganizationMembershipDto,
  WorkspaceContextResponseData,
} from "@eka/shared";

const AUTH_STORAGE_KEY = "eka.auth.session.v1";

export type ClientAuthSession =
  | {
      mode: "jwt";
      user: AuthenticatedUserDto;
      activeOrganizationId: string;
      roles: string[];
      memberships: UserOrganizationMembershipDto[];
      accessToken: string;
      refreshToken: string;
      expiresAtMs: number;
    }
  | {
      mode: "dev-headers";
      user: {
        id: string;
        name: string;
        email: string;
      };
      activeOrganizationId: string;
      roles: string[];
      memberships: UserOrganizationMembershipDto[];
    };

export class ApiRequestError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ApiRequestError";
    this.status = status;
    this.code = code;
  }
}

export async function parseApiJson<T>(response: Response): Promise<T> {
  const payload = (await response.json()) as ApiSuccessResponse<T> | ApiErrorResponse;
  if (!response.ok || !payload.success) {
    const code =
      !payload.success && payload.error?.code ? payload.error.code : `HTTP_${response.status}`;
    const message =
      !payload.success && payload.error?.message
        ? payload.error.message
        : `Request failed with HTTP ${response.status}`;
    throw new ApiRequestError(response.status, code, message);
  }
  return payload.data;
}

export function loadStoredSession(): ClientAuthSession | null {
  try {
    const raw = window.localStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as ClientAuthSession;
    if (!parsed || typeof parsed !== "object" || !parsed.activeOrganizationId || !parsed.user?.id) {
      return null;
    }
    if (parsed.mode === "jwt") {
      if (!parsed.accessToken || !parsed.refreshToken) {
        return null;
      }
      return parsed;
    }
    if (parsed.mode === "dev-headers") {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export function saveStoredSession(session: ClientAuthSession | null): void {
  try {
    if (!session) {
      window.localStorage.removeItem(AUTH_STORAGE_KEY);
      return;
    }
    window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(session));
  } catch {
    // Ignore storage quota or private-mode restriction errors
  }
}

export function sessionFromAuthResponse(
  data: AuthSessionResponseData,
  preferredOrgId?: string,
): ClientAuthSession {
  const selectedMembership =
    (preferredOrgId
      ? data.memberships.find((m) => m.organizationId === preferredOrgId)
      : undefined) ??
    data.memberships.find((m) => m.organizationId === data.activeOrganizationId) ??
    data.memberships[0];

  const activeOrganizationId = selectedMembership?.organizationId ?? data.activeOrganizationId;

  return {
    mode: "jwt",
    user: data.user,
    activeOrganizationId,
    roles: selectedMembership?.roles ?? [],
    memberships: data.memberships,
    accessToken: data.tokens.accessToken,
    refreshToken: data.tokens.refreshToken,
    expiresAtMs: Date.now() + data.tokens.expiresInSeconds * 1000,
  };
}

export function buildAuthHeaders(session: ClientAuthSession): Record<string, string> {
  if (session.mode === "jwt") {
    return {
      Authorization: `Bearer ${session.accessToken}`,
      "x-organization-id": session.activeOrganizationId,
    };
  }
  return {
    "x-user-id": session.user.id,
    "x-organization-id": session.activeOrganizationId,
  };
}

export async function registerUser(payload: RegisterRequestDto): Promise<AuthSessionResponseData> {
  const response = await fetch("/api/auth/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return parseApiJson<AuthSessionResponseData>(response);
}

export async function loginUser(payload: LoginRequestDto): Promise<AuthSessionResponseData> {
  const response = await fetch("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return parseApiJson<AuthSessionResponseData>(response);
}

export async function refreshAuthToken(
  payload: RefreshTokenRequestDto,
): Promise<AuthSessionResponseData> {
  const response = await fetch("/api/auth/refresh", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return parseApiJson<AuthSessionResponseData>(response);
}

export async function fetchCurrentUserProfile(
  session: ClientAuthSession,
  signal?: AbortSignal,
): Promise<CurrentUserProfileResponseData> {
  const response = await fetch("/api/users/me", {
    headers: buildAuthHeaders(session),
    ...(signal ? { signal } : {}),
  });
  return parseApiJson<CurrentUserProfileResponseData>(response);
}

export async function fetchWorkspaceContext(
  signal?: AbortSignal,
): Promise<WorkspaceContextResponseData> {
  const response = await fetch("/api/workspace/context", {
    ...(signal ? { signal } : {}),
  });
  return parseApiJson<WorkspaceContextResponseData>(response);
}
