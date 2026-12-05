import type { WorkspaceMemberProfile, WorkspaceOrganizationOption } from "@eka/shared";
import {
  Activity,
  BookOpen,
  Building2,
  Menu,
  MessageSquare,
  Shield,
  Sparkles,
  UserCircle2,
  X,
} from "lucide-react";
import { useState, type ReactNode } from "react";

export type NavSection = "library" | "chat" | "readiness";

interface AppShellProps {
  activeSection: NavSection;
  onSelectSection: (section: NavSection) => void;
  organizations: WorkspaceOrganizationOption[];
  selectedOrgId: string | null;
  selectedUserId: string | null;
  onSelectOrg: (orgId: string) => void;
  onSelectUser: (userId: string) => void;
  children: ReactNode;
}

const NAV_ITEMS: Array<{
  id: NavSection;
  label: string;
  icon: typeof BookOpen;
  badge?: string;
}> = [
  { id: "chat", label: "Ask AI", icon: MessageSquare, badge: "Next" },
  { id: "library", label: "Source Library", icon: BookOpen },
  { id: "readiness", label: "System Readiness", icon: Activity },
];

export function AppShell({
  activeSection,
  onSelectSection,
  organizations,
  selectedOrgId,
  selectedUserId,
  onSelectOrg,
  onSelectUser,
  children,
}: AppShellProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const activeOrg =
    organizations.find((o) => o.organizationId === selectedOrgId) ?? organizations[0] ?? null;
  const members: WorkspaceMemberProfile[] = activeOrg?.members ?? [];
  const activeMember = members.find((m) => m.userId === selectedUserId) ?? members[0] ?? null;

  const orgInitials = activeOrg
    ? activeOrg.name
        .split(" ")
        .slice(0, 2)
        .map((part) => part[0] ?? "")
        .join("")
        .toUpperCase()
    : "EK";

  const sectionHeading =
    activeSection === "library"
      ? {
          title: "Source Library",
          subtitle: "Upload, parse, embed, and manage authorized company documents.",
        }
      : activeSection === "chat"
        ? {
            title: "Ask AI",
            subtitle: "Grounded answers with citations from your organization knowledge base.",
          }
        : {
            title: "System Readiness",
            subtitle: "API liveness, PostgreSQL + pgvector, and Ollama model diagnostics.",
          };

  const sidebarContent = (
    <div className="flex h-full flex-col justify-between p-4">
      <div className="space-y-5">
        {/* Brand Header */}
        <div className="flex items-center gap-3 px-1">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-[#5b6cfa] to-[#7c3aed] text-white shadow-md shadow-indigo-500/25">
            <Sparkles className="h-4 w-4" />
          </div>
          <div>
            <p className="text-sm font-semibold leading-tight text-slate-100">
              AI Internal Knowledge
            </p>
            <p className="text-xs text-slate-400">Enterprise Search</p>
          </div>
        </div>

        {/* Organization Switcher */}
        <div className="rounded-xl border border-white/10 bg-[#121726] p-2.5">
          <label
            htmlFor="org-selector"
            className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium text-slate-400"
          >
            <Building2 className="h-3 w-3 text-indigo-300" />
            Workspace Tenant
          </label>
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-indigo-500/20 text-xs font-bold text-indigo-200">
              {orgInitials}
            </span>
            <select
              id="org-selector"
              aria-label="Select organization"
              value={activeOrg?.organizationId ?? ""}
              onChange={(e) => onSelectOrg(e.target.value)}
              className="w-full bg-transparent text-xs font-semibold text-slate-100 focus:outline-none"
            >
              {organizations.map((org) => (
                <option
                  key={org.organizationId}
                  value={org.organizationId}
                  className="bg-[#121726]"
                >
                  {org.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Primary Navigation */}
        <nav aria-label="Primary navigation" className="space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onSelectSection(item.id);
                  setMobileMenuOpen(false);
                }}
                className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-xs font-medium transition ${
                  isActive
                    ? "bg-gradient-to-r from-[#5b6cfa]/20 to-[#6e56cf]/10 text-white ring-1 ring-indigo-400/35"
                    : "text-slate-400 hover:bg-white/5 hover:text-slate-200"
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className={`h-4 w-4 ${isActive ? "text-indigo-300" : "text-slate-400"}`} />
                  {item.label}
                </span>
                {item.badge && (
                  <span className="rounded-full bg-white/8 px-2 py-0.5 text-[10px] text-slate-400">
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Bottom Runtime Card + Active Member Profile */}
      <div className="space-y-3">
        <div className="rounded-xl border border-white/10 bg-[#121726] p-3 text-xs">
          <div className="flex items-center gap-2 font-medium text-indigo-300">
            <Shield className="h-3.5 w-3.5" />
            <span>Local-First RAG</span>
          </div>
          <p className="mt-1.5 text-[11px] text-slate-400">nomic-embed-text · 768 dims</p>
          <p className="text-[11px] text-slate-400">qwen2.5-coder:14b · Ollama</p>
        </div>

        <div className="rounded-xl border border-white/10 bg-[#121726] p-2.5">
          <label
            htmlFor="member-selector"
            className="mb-1 flex items-center gap-1.5 text-[11px] font-medium text-slate-400"
          >
            <UserCircle2 className="h-3.5 w-3.5 text-indigo-300" />
            Active Member (Dev Context)
          </label>
          <select
            id="member-selector"
            aria-label="Select active member"
            value={activeMember?.userId ?? ""}
            onChange={(e) => onSelectUser(e.target.value)}
            className="w-full bg-transparent text-xs font-semibold text-slate-100 focus:outline-none"
          >
            {members.map((member) => (
              <option key={member.userId} value={member.userId} className="bg-[#121726]">
                {member.name} ({member.roles.join(", ") || "MEMBER"})
              </option>
            ))}
          </select>
          {activeMember && (
            <p className="mt-0.5 truncate text-[11px] text-slate-400">{activeMember.email}</p>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-[#0b0e17] text-slate-100">
      {/* Desktop Sidebar */}
      <aside className="hidden w-64 shrink-0 border-r border-white/10 bg-[#0d111c] md:block">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-40 flex md:hidden">
          <div className="w-68 border-r border-white/10 bg-[#0d111c]">{sidebarContent}</div>
          <button
            type="button"
            aria-label="Close navigation menu"
            onClick={() => setMobileMenuOpen(false)}
            className="flex-1 bg-black/60"
          />
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between gap-4 border-b border-white/10 bg-[#0b0e17]/90 px-5 py-4 backdrop-blur">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              aria-label="Toggle navigation menu"
              className="rounded-lg border border-white/10 p-2 text-slate-300 md:hidden"
            >
              {mobileMenuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
            </button>
            <div>
              <h1 className="text-xl font-semibold tracking-tight text-slate-100">
                {sectionHeading.title}
              </h1>
              <p className="text-xs text-slate-400">{sectionHeading.subtitle}</p>
            </div>
          </div>

          {activeMember && (
            <div className="hidden items-center gap-2.5 rounded-full border border-white/10 bg-[#121726] px-3 py-1.5 text-xs sm:flex">
              <span className="h-2 w-2 rounded-full bg-emerald-400" aria-hidden="true" />
              <span className="font-medium text-slate-200">{activeMember.name}</span>
              <span className="text-slate-500">·</span>
              <span className="text-slate-400">{activeOrg?.name}</span>
            </div>
          )}
        </header>

        <main className="mx-auto w-full max-w-6xl flex-1 px-5 py-6">{children}</main>
      </div>
    </div>
  );
}
