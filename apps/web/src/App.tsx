import type { WorkspaceOrganizationOption } from "@eka/shared";
import { MessageSquare, Sparkles } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { AppShell, type NavSection } from "./app/AppShell";
import { SourceLibraryView } from "./features/documents/SourceLibraryView";
import { SystemReadinessView } from "./features/readiness/SystemReadinessView";
import { fetchWorkspaceContext, type AuthContextHeaders } from "./services/documentsApi";

export function App() {
  const [activeSection, setActiveSection] = useState<NavSection>("library");
  const [organizations, setOrganizations] = useState<WorkspaceOrganizationOption[]>([]);
  const [selectedOrgId, setSelectedOrgId] = useState<string | null>(null);
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [contextError, setContextError] = useState<string | null>(null);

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
  }

  return (
    <AppShell
      activeSection={activeSection}
      onSelectSection={setActiveSection}
      organizations={organizations}
      selectedOrgId={selectedOrgId}
      selectedUserId={selectedUserId}
      onSelectOrg={handleSelectOrg}
      onSelectUser={setSelectedUserId}
    >
      {contextError && (
        <div
          role="alert"
          className="mb-5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200"
        >
          <strong>Workspace context error:</strong> {contextError}
        </div>
      )}

      {activeSection === "library" && <SourceLibraryView auth={authContext} />}

      {activeSection === "chat" && (
        <section className="rounded-2xl border border-white/10 bg-[#121726] p-8 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-500/15 text-indigo-300 ring-1 ring-indigo-500/30">
            <MessageSquare className="h-6 w-6" />
          </div>
          <h2 className="mt-4 text-lg font-semibold text-slate-100">
            Ask AI Workspace (Coming in SCRUM-23)
          </h2>
          <p className="mx-auto mt-2 max-w-lg text-xs leading-relaxed text-slate-400">
            Once semantic &amp; hybrid retrieval and RAG orchestration land in Epic 3, you can ask
            natural language questions against documents uploaded in Source Library with live SSE
            streaming and source citations.
          </p>
          <button
            type="button"
            onClick={() => setActiveSection("library")}
            className="mt-5 inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#5b6cfa] to-[#6e56cf] px-4 py-2 text-xs font-semibold text-white shadow-lg shadow-indigo-500/20"
          >
            <Sparkles className="h-3.5 w-3.5" />
            Go to Source Library
          </button>
        </section>
      )}

      {activeSection === "readiness" && <SystemReadinessView />}
    </AppShell>
  );
}

export default App;
