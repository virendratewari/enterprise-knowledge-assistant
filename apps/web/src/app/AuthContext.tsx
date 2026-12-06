import type {
  LoginRequestDto,
  RegisterRequestDto,
  UserOrganizationMembershipDto,
  WorkspaceOrganizationOption,
} from "@eka/shared";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  fetchCurrentUserProfile,
  loadStoredSession,
  loginUser,
  registerUser,
  saveStoredSession,
  sessionFromAuthResponse,
  type ClientAuthSession,
} from "../services/authApi";
import { resolveValidSession, subscribeSessionUpdates } from "../services/authSessionManager";

export interface AuthContextValue {
  session: ClientAuthSession | null;
  initializing: boolean;
  authNotice: string | null;
  activeMembership: UserOrganizationMembershipDto | null;
  isAdmin: boolean;
  canWriteContent: boolean;
  clearAuthNotice: () => void;
  login: (payload: LoginRequestDto) => Promise<void>;
  register: (payload: RegisterRequestDto) => Promise<void>;
  loginWithDevPersona: (params: {
    userId: string;
    organizationId: string;
    organizations: WorkspaceOrganizationOption[];
  }) => Promise<void>;
  switchOrganization: (organizationId: string) => Promise<void>;
  refreshProfile: () => Promise<void>;
  logout: (notice?: string) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<ClientAuthSession | null>(() => loadStoredSession());
  const [initializing, setInitializing] = useState<boolean>(() => loadStoredSession() !== null);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  useEffect(() => {
    return subscribeSessionUpdates((next, reason) => {
      setSession(next);
      if (!next && reason) {
        setAuthNotice(reason);
      }
    });
  }, []);

  useEffect(() => {
    const initial = loadStoredSession();
    if (!initial) {
      return;
    }

    let active = true;
    const controller = new AbortController();

    void resolveValidSession(initial)
      .then(async (validSession) => {
        const profile = await fetchCurrentUserProfile(validSession, controller.signal);
        if (!active) {
          return;
        }
        const synced: ClientAuthSession = {
          ...validSession,
          user: profile.user,
          activeOrganizationId: profile.activeOrganizationId,
          roles: profile.roles,
          memberships: profile.memberships,
        };
        saveStoredSession(synced);
        setSession(synced);
        setInitializing(false);
      })
      .catch((err) => {
        if (!active || (err instanceof DOMException && err.name === "AbortError")) {
          return;
        }
        saveStoredSession(null);
        setSession(null);
        setAuthNotice("Your previous session is no longer valid. Please sign in.");
        setInitializing(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, []);

  const clearAuthNotice = useCallback(() => {
    setAuthNotice(null);
  }, []);

  const login = useCallback(async (payload: LoginRequestDto) => {
    const data = await loginUser(payload);
    const next = sessionFromAuthResponse(data, payload.organizationId);
    saveStoredSession(next);
    setSession(next);
    setAuthNotice(null);
    setInitializing(false);
  }, []);

  const register = useCallback(async (payload: RegisterRequestDto) => {
    const data = await registerUser(payload);
    const next = sessionFromAuthResponse(data);
    saveStoredSession(next);
    setSession(next);
    setAuthNotice(null);
    setInitializing(false);
  }, []);

  const loginWithDevPersona = useCallback(
    async (params: {
      userId: string;
      organizationId: string;
      organizations: WorkspaceOrganizationOption[];
    }) => {
      const memberships: UserOrganizationMembershipDto[] = [];
      for (const org of params.organizations) {
        const matchedMember = org.members.find((m) => m.userId === params.userId);
        if (matchedMember) {
          memberships.push({
            organizationId: org.organizationId,
            organizationName: org.name,
            organizationSlug: org.slug,
            roles: matchedMember.roles,
          });
        }
      }

      const targetOrg = params.organizations.find(
        (o) => o.organizationId === params.organizationId,
      );
      const targetMember = targetOrg?.members.find((m) => m.userId === params.userId);
      if (!targetOrg || !targetMember) {
        throw new Error("Selected workspace member is unavailable");
      }

      const draft: ClientAuthSession = {
        mode: "dev-headers",
        user: {
          id: targetMember.userId,
          name: targetMember.name,
          email: targetMember.email,
        },
        activeOrganizationId: targetOrg.organizationId,
        roles: targetMember.roles,
        memberships,
      };

      const profile = await fetchCurrentUserProfile(draft);
      const verified: ClientAuthSession = {
        ...draft,
        activeOrganizationId: profile.activeOrganizationId,
        roles: profile.roles,
        memberships: profile.memberships,
      };

      saveStoredSession(verified);
      setSession(verified);
      setAuthNotice(null);
      setInitializing(false);
    },
    [],
  );

  const switchOrganization = useCallback(
    async (organizationId: string) => {
      if (!session || organizationId === session.activeOrganizationId) {
        return;
      }

      const candidateMembership = session.memberships.find(
        (m) => m.organizationId === organizationId,
      );
      const nextDraft: ClientAuthSession = {
        ...session,
        activeOrganizationId: organizationId,
        roles: candidateMembership?.roles ?? session.roles,
      };

      const validSession = await resolveValidSession(nextDraft);
      const profile = await fetchCurrentUserProfile(validSession);
      const synced: ClientAuthSession = {
        ...validSession,
        user: profile.user,
        activeOrganizationId: profile.activeOrganizationId,
        roles: profile.roles,
        memberships: profile.memberships,
      };

      saveStoredSession(synced);
      setSession(synced);
    },
    [session],
  );

  const refreshProfile = useCallback(async () => {
    if (!session) {
      return;
    }
    const validSession = await resolveValidSession(session);
    const profile = await fetchCurrentUserProfile(validSession);
    const synced: ClientAuthSession = {
      ...validSession,
      user: profile.user,
      activeOrganizationId: profile.activeOrganizationId,
      roles: profile.roles,
      memberships: profile.memberships,
    };
    saveStoredSession(synced);
    setSession(synced);
  }, [session]);

  const logout = useCallback((notice?: string) => {
    saveStoredSession(null);
    setSession(null);
    setInitializing(false);
    setAuthNotice(notice ?? null);
  }, []);

  const activeMembership = useMemo(() => {
    if (!session) {
      return null;
    }
    return (
      session.memberships.find((m) => m.organizationId === session.activeOrganizationId) ??
      session.memberships[0] ??
      null
    );
  }, [session]);

  const roles = session?.roles ?? activeMembership?.roles ?? [];
  const isAdmin = roles.includes("ADMIN");
  const canWriteContent = roles.includes("ADMIN") || roles.includes("MEMBER");

  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      initializing,
      authNotice,
      activeMembership,
      isAdmin,
      canWriteContent,
      clearAuthNotice,
      login,
      register,
      loginWithDevPersona,
      switchOrganization,
      refreshProfile,
      logout,
    }),
    [
      session,
      initializing,
      authNotice,
      activeMembership,
      isAdmin,
      canWriteContent,
      clearAuthNotice,
      login,
      register,
      loginWithDevPersona,
      switchOrganization,
      refreshProfile,
      logout,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used inside AuthProvider");
  }
  return ctx;
}
