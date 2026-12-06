import type { WorkspaceOrganizationOption } from "@eka/shared";
import { useEffect, useMemo, useState } from "react";
import { AppShell, type NavSection } from "./app/AppShell";
import { ChatWorkspaceView } from "./features/chat/ChatWorkspaceView";
import { SourceLibraryView } from "./features/documents/SourceLibraryView";
import { SystemReadinessView } from "./features/readiness/SystemReadinessView";
import { fetchWorkspaceContext, type AuthContextHeaders } from "./services/documentsApi";

export function App() {
  const [activeSection, setActiveSection] = useState<NavSection>("library");
  const [organizations, setOrganizations] = useState<WorkspaceOrganizationOption[]>([]);
  const [selectedOrgId, setSelectedOrgId] = useState<string | null>(null);
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [contextError, setContextError] = useState<string | null>(null);
  const [jumpDocumentId, setJumpDocumentId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    void fetchWorkspaceContext(controller.signal)
      .then((data) => {
        if (!active) {
          return;
        }
        setOrganizations(data.organizations);
        const firstOrg = data.organizations[0];
        if (firstOrg) {
          setSelectedOrgId(firstOrg.organizationId);
          setSelectedUserId(firstOrg.members[0]?.userId ?? null);
        }
      })
      .catch((err) => {
        if (active && !(err instanceof DOMException && err.name === "AbortError")) {
          setContextError(err instanceof Error ? err.message : "Failed to load workspace context");
        }
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, []);

  const authContext = useMemo<AuthContextHeaders | null>(() => {
    if (!selectedOrgId || !selectedUserId) {
      return null;
    }
    return {
      organizationId: selectedOrgId,
      userId: selectedUserId,
    };
  }, [selectedOrgId, selectedUserId]);

  function handleSelectOrg(orgId: string) {
    setSelectedOrgId(orgId);
    const nextOrg = organizations.find((o) => o.organizationId === orgId);
    setSelectedUserId(nextOrg?.members[0]?.userId ?? null);
    setJumpDocumentId(null);
  }

  function handleOpenCitedDocument(documentId: string) {
    setJumpDocumentId(documentId);
    setActiveSection("library");
  }

  const contextKey = authContext ? `${authContext.organizationId}:${authContext.userId}` : "anon";

  return (
    <AppShell
      activeSection={activeSection}
      onSelectSection={(section) => {
        if (section !== "library") {
          setJumpDocumentId(null);
        }
        setActiveSection(section);
      }}
      organizations={organizations}
      selectedOrgId={selectedOrgId}
      selectedUserId={selectedUserId}
      onSelectOrg={handleSelectOrg}
      onSelectUser={(userId) => {
        setSelectedUserId(userId);
        setJumpDocumentId(null);
      }}
    >
      {contextError && (
        <div
          role="alert"
          className="mb-5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200"
        >
          <strong>Workspace context error:</strong> {contextError}
        </div>
      )}

      {activeSection === "library" && (
        <SourceLibraryView
          key={`${contextKey}:${jumpDocumentId ?? "none"}`}
          auth={authContext}
          initialSelectedDocumentId={jumpDocumentId}
        />
      )}

      {activeSection === "chat" && (
        <ChatWorkspaceView
          key={contextKey}
          auth={authContext}
          onOpenDocument={handleOpenCitedDocument}
        />
      )}

      {activeSection === "readiness" && <SystemReadinessView />}
    </AppShell>
  );
}

export default App;
