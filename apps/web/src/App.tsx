import { Loader2, Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import { AppShell, type NavSection } from "./app/AppShell";
import { useAuth } from "./app/AuthContext";
import { AccessManagementView } from "./features/access/AccessManagementView";
import { AuthScreen } from "./features/auth/AuthScreen";
import { ChatWorkspaceView } from "./features/chat/ChatWorkspaceView";
import { SourceLibraryView } from "./features/documents/SourceLibraryView";
import { SystemReadinessView } from "./features/readiness/SystemReadinessView";
import {
  isAuthRoute,
  normalizeAppPath,
  useRouteNavigation,
  type ProtectedRoutePath,
} from "./hooks/useRouteNavigation";

function routeToSection(path: ProtectedRoutePath): NavSection {
  switch (path) {
    case "/chat":
      return "chat";
    case "/access":
      return "access";
    case "/readiness":
      return "readiness";
    case "/library":
    default:
      return "library";
  }
}

function sectionToRoute(section: NavSection): ProtectedRoutePath {
  switch (section) {
    case "chat":
      return "/chat";
    case "access":
      return "/access";
    case "readiness":
      return "/readiness";
    case "library":
    default:
      return "/library";
  }
}

export function App() {
  const {
    session,
    initializing,
    activeMembership,
    isAdmin,
    canWriteContent,
    switchOrganization,
    logout,
  } = useAuth();
  const { routePath, navigate } = useRouteNavigation();

  const [intendedRoute, setIntendedRoute] = useState<ProtectedRoutePath>(() => {
    const initial = normalizeAppPath(window.location.pathname);
    return isAuthRoute(initial) ? "/library" : initial;
  });
  const [jumpDocumentId, setJumpDocumentId] = useState<string | null>(null);
  const [switchingOrg, setSwitchingOrg] = useState(false);
  const [orgSwitchError, setOrgSwitchError] = useState<string | null>(null);

  // Sync URL bar for protected-route redirects without calling setState in useEffect
  useEffect(() => {
    if (initializing) {
      return;
    }
    if (!session && !isAuthRoute(routePath)) {
      if (window.location.pathname !== "/login") {
        window.history.replaceState(null, "", "/login");
      }
      return;
    }
    if (session && isAuthRoute(routePath)) {
      if (window.location.pathname !== intendedRoute) {
        window.history.replaceState(null, "", intendedRoute);
      }
    }
  }, [initializing, intendedRoute, routePath, session]);

  if (initializing) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-[#0b0e17] px-4 text-slate-200">
        <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br from-[#5b6cfa] to-[#7c3aed] text-white shadow-lg shadow-indigo-500/25">
          <Sparkles className="h-5 w-5" />
        </div>
        <div className="mt-4 flex items-center gap-2 text-xs text-slate-400">
          <Loader2 className="h-4 w-4 animate-spin text-indigo-300" />
          Verifying workspace session...
        </div>
      </div>
    );
  }

  if (!session) {
    const authMode = routePath === "/register" ? "/register" : "/login";
    return (
      <AuthScreen
        mode={authMode}
        onSwitchMode={(nextMode) => navigate(nextMode)}
        onAuthenticated={() => {
          setOrgSwitchError(null);
          navigate(intendedRoute, { replace: true });
        }}
      />
    );
  }

  const protectedPath: ProtectedRoutePath = isAuthRoute(routePath) ? intendedRoute : routePath;
  const activeSection = routeToSection(protectedPath);
  const contextKey = `${session.user.id}:${session.activeOrganizationId}`;

  async function handleSwitchOrg(organizationId: string) {
    setSwitchingOrg(true);
    setOrgSwitchError(null);
    setJumpDocumentId(null);
    try {
      await switchOrganization(organizationId);
    } catch (err) {
      setOrgSwitchError(err instanceof Error ? err.message : "Failed to switch organization");
    } finally {
      setSwitchingOrg(false);
    }
  }

  function handleSelectSection(section: NavSection) {
    if (section !== "library") {
      setJumpDocumentId(null);
    }
    const nextPath = sectionToRoute(section);
    setIntendedRoute(nextPath);
    navigate(nextPath);
  }

  function handleOpenCitedDocument(documentId: string) {
    setJumpDocumentId(documentId);
    setIntendedRoute("/library");
    navigate("/library");
  }

  return (
    <AppShell
      activeSection={activeSection}
      onSelectSection={handleSelectSection}
      session={session}
      activeMembership={activeMembership}
      switchingOrg={switchingOrg}
      onSwitchOrganization={(orgId) => void handleSwitchOrg(orgId)}
      onLogout={() => {
        setJumpDocumentId(null);
        setOrgSwitchError(null);
        setIntendedRoute("/library");
        logout("You have been signed out.");
        navigate("/login", { replace: true });
      }}
    >
      {orgSwitchError && (
        <div
          role="alert"
          className="mb-5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200"
        >
          <strong>Organization switch error:</strong> {orgSwitchError}
        </div>
      )}

      {activeSection === "library" && (
        <SourceLibraryView
          key={`${contextKey}:${jumpDocumentId ?? "none"}`}
          auth={session}
          isAdmin={isAdmin}
          canWrite={canWriteContent}
          initialSelectedDocumentId={jumpDocumentId}
        />
      )}

      {activeSection === "chat" && (
        <ChatWorkspaceView
          key={contextKey}
          auth={session}
          canWrite={canWriteContent}
          onOpenDocument={handleOpenCitedDocument}
        />
      )}

      {activeSection === "access" && <AccessManagementView key={contextKey} />}

      {activeSection === "readiness" && <SystemReadinessView />}
    </AppShell>
  );
}

export default App;
