import type { AuditLogEntryDto, OrganizationMemberSummaryDto, RoleNameType } from "@eka/shared";
import {
  AlertCircle,
  Building2,
  CheckCircle2,
  FileClock,
  KeyRound,
  Loader2,
  RefreshCw,
  Shield,
  ShieldAlert,
  Trash2,
  UserPlus,
  Users,
} from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useAuth } from "../../app/AuthContext";
import {
  addOrganizationMember,
  listAuditLogs,
  listOrganizationMembers,
  removeOrganizationMember,
  updateOrganizationMemberRoles,
} from "../../services/accessApi";
import { refreshJwtSession } from "../../services/authSessionManager";

const ALL_ROLES: RoleNameType[] = ["ADMIN", "MEMBER", "VIEWER"];

const AUDIT_ACTION_FILTERS = [
  "",
  "AUTH_LOGIN",
  "AUTH_REGISTER",
  "AUTH_REFRESH",
  "AUTH_LOGIN_FAILED",
  "ORG_MEMBER_ADDED",
  "ORG_MEMBER_ROLES_UPDATED",
  "ORG_MEMBER_REMOVED",
  "DOCUMENT_UPLOADED",
  "DOCUMENT_DELETED",
  "DOCUMENT_PERMISSION_GRANTED",
  "DOCUMENT_PERMISSION_REVOKED",
];

function toggleRoleSelection(current: RoleNameType[], target: RoleNameType): RoleNameType[] {
  if (current.includes(target)) {
    return current.filter((role) => role !== target);
  }
  return [...current, target];
}

export function AccessManagementView() {
  const { session, activeMembership, isAdmin, canWriteContent, refreshProfile } = useAuth();

  const [members, setMembers] = useState<OrganizationMemberSummaryDto[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntryDto[]>([]);
  const [loadingAdminData, setLoadingAdminData] = useState(() => isAdmin);
  const [adminError, setAdminError] = useState<string | null>(null);
  const [bannerMessage, setBannerMessage] = useState<string | null>(null);

  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRoles, setInviteRoles] = useState<RoleNameType[]>(["MEMBER"]);
  const [inviting, setInviting] = useState(false);

  const [editingMemberId, setEditingMemberId] = useState<string | null>(null);
  const [draftRoles, setDraftRoles] = useState<RoleNameType[]>(["MEMBER"]);
  const [busyMemberId, setBusyMemberId] = useState<string | null>(null);

  const [actionFilter, setActionFilter] = useState("");
  const [refreshingToken, setRefreshingToken] = useState(false);

  const loadAdminWorkspace = useCallback(
    async (action: string) => {
      if (!session || !isAdmin) {
        return;
      }
      setLoadingAdminData(true);
      setAdminError(null);
      try {
        const [membersRes, logsRes] = await Promise.all([
          listOrganizationMembers(session),
          listAuditLogs(session, { ...(action ? { action } : {}), limit: 50 }),
        ]);
        setMembers(membersRes.members);
        setAuditLogs(logsRes.logs);
      } catch (err) {
        setAdminError(err instanceof Error ? err.message : "Failed to load admin security data");
      } finally {
        setLoadingAdminData(false);
      }
    },
    [isAdmin, session],
  );

  useEffect(() => {
    if (!session || !isAdmin) {
      return;
    }
    let active = true;
    const controller = new AbortController();

    void Promise.all([
      listOrganizationMembers(session, controller.signal),
      listAuditLogs(
        session,
        { ...(actionFilter ? { action: actionFilter } : {}), limit: 50 },
        controller.signal,
      ),
    ])
      .then(([membersRes, logsRes]) => {
        if (active) {
          setMembers(membersRes.members);
          setAuditLogs(logsRes.logs);
          setAdminError(null);
          setLoadingAdminData(false);
        }
      })
      .catch((err) => {
        if (active && !(err instanceof DOMException && err.name === "AbortError")) {
          setAdminError(err instanceof Error ? err.message : "Failed to load admin security data");
          setLoadingAdminData(false);
        }
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [actionFilter, isAdmin, session]);

  if (!session) {
    return null;
  }

  const activeRoles = session.roles.length > 0 ? session.roles : (activeMembership?.roles ?? []);

  async function handleManualTokenRefresh() {
    if (!session || session.mode !== "jwt" || refreshingToken) {
      return;
    }
    setRefreshingToken(true);
    setAdminError(null);
    setBannerMessage(null);
    try {
      await refreshJwtSession(session);
      setBannerMessage("JWT access and refresh token pair rotated cleanly.");
    } catch (err) {
      setAdminError(err instanceof Error ? err.message : "Failed to refresh token");
    } finally {
      setRefreshingToken(false);
    }
  }

  async function handleInviteMember(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!session || !isAdmin || inviting) {
      return;
    }
    const email = inviteEmail.trim();
    if (!email) {
      setAdminError("Please enter the existing user's email address.");
      return;
    }
    if (inviteRoles.length === 0) {
      setAdminError("Select at least one role for the new member.");
      return;
    }

    setInviting(true);
    setAdminError(null);
    setBannerMessage(null);
    try {
      const added = await addOrganizationMember(session, {
        email,
        roleNames: inviteRoles,
      });
      setInviteEmail("");
      setInviteRoles(["MEMBER"]);
      setBannerMessage(
        `Added ${added.name} (${added.email}) to ${activeMembership?.organizationName ?? "workspace"}.`,
      );
      await loadAdminWorkspace(actionFilter);
    } catch (err) {
      setAdminError(err instanceof Error ? err.message : "Failed to add member");
    } finally {
      setInviting(false);
    }
  }

  async function handleSaveMemberRoles(memberUserId: string) {
    if (!session || !isAdmin || busyMemberId) {
      return;
    }
    if (draftRoles.length === 0) {
      setAdminError("A member must keep at least one assigned role.");
      return;
    }
    setBusyMemberId(memberUserId);
    setAdminError(null);
    setBannerMessage(null);
    try {
      const updated = await updateOrganizationMemberRoles(session, memberUserId, {
        roleNames: draftRoles,
      });
      setEditingMemberId(null);
      setBannerMessage(`Updated roles for ${updated.name}: ${updated.roles.join(", ")}.`);
      if (memberUserId === session.user.id) {
        await refreshProfile();
      }
      await loadAdminWorkspace(actionFilter);
    } catch (err) {
      setAdminError(err instanceof Error ? err.message : "Failed to update member roles");
    } finally {
      setBusyMemberId(null);
    }
  }

  async function handleRemoveMember(member: OrganizationMemberSummaryDto) {
    if (!session || !isAdmin || busyMemberId) {
      return;
    }
    setBusyMemberId(member.userId);
    setAdminError(null);
    setBannerMessage(null);
    try {
      await removeOrganizationMember(session, member.userId);
      setBannerMessage(`Removed ${member.name} from organization.`);
      await loadAdminWorkspace(actionFilter);
    } catch (err) {
      setAdminError(err instanceof Error ? err.message : "Failed to remove member");
    } finally {
      setBusyMemberId(null);
    }
  }

  return (
    <div className="space-y-6">
      {/* Current User Session & RBAC Profile Card */}
      <section
        aria-label="Current user access profile"
        className="rounded-2xl border border-white/10 bg-[#121726] p-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-300 ring-1 ring-indigo-500/30">
              <Shield className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-100">
                Workspace Access &amp; Session Security
              </h2>
              <p className="mt-0.5 text-xs text-slate-400">
                Signed in as <span className="font-medium text-slate-200">{session.user.name}</span>{" "}
                ({session.user.email})
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-[#0b0e17] px-3 py-1 text-xs font-medium text-slate-200">
              <KeyRound className="h-3.5 w-3.5 text-indigo-300" />
              {session.mode === "jwt" ? "JWT Bearer Session" : "Local Dev Context"}
            </span>
            {session.mode === "jwt" && (
              <button
                type="button"
                onClick={() => void handleManualTokenRefresh()}
                disabled={refreshingToken}
                className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-400/30 bg-indigo-500/15 px-3 py-1.5 text-xs font-semibold text-indigo-200 transition hover:bg-indigo-500/25 disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${refreshingToken ? "animate-spin" : ""}`} />
                Rotate Token Pair
              </button>
            )}
          </div>
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          <div className="rounded-xl border border-white/8 bg-[#0e1320] p-3.5">
            <p className="flex items-center gap-1.5 text-[11px] font-medium text-slate-400">
              <Building2 className="h-3.5 w-3.5 text-indigo-300" />
              Active Organization
            </p>
            <p className="mt-1 text-sm font-semibold text-slate-100">
              {activeMembership?.organizationName ?? session.activeOrganizationId}
            </p>
            <p className="mt-0.5 font-mono text-[11px] text-slate-400">
              {activeMembership?.organizationSlug ?? session.activeOrganizationId}
            </p>
          </div>

          <div className="rounded-xl border border-white/8 bg-[#0e1320] p-3.5">
            <p className="text-[11px] font-medium text-slate-400">Assigned Roles</p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {(activeRoles.length > 0 ? activeRoles : ["MEMBER"]).map((role) => (
                <span
                  key={role}
                  className="rounded-full border border-indigo-400/35 bg-indigo-500/15 px-2.5 py-0.5 text-xs font-semibold text-indigo-200"
                >
                  {role}
                </span>
              ))}
            </div>
          </div>

          <div className="rounded-xl border border-white/8 bg-[#0e1320] p-3.5">
            <p className="text-[11px] font-medium text-slate-400">Effective Capabilities</p>
            <ul className="mt-1.5 space-y-1 text-xs text-slate-300">
              <li>Search &amp; AI Chat: Allowed</li>
              <li>
                Upload &amp; Document Edit:{" "}
                <span className={canWriteContent ? "text-emerald-300" : "text-amber-300"}>
                  {canWriteContent ? "Allowed" : "Read-only (VIEWER)"}
                </span>
              </li>
              <li>
                Org Members &amp; Audit Logs:{" "}
                <span className={isAdmin ? "text-emerald-300" : "text-slate-400"}>
                  {isAdmin ? "Admin Enabled" : "Admin Only"}
                </span>
              </li>
            </ul>
          </div>
        </div>
      </section>

      {bannerMessage && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-200"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
          <span>{bannerMessage}</span>
        </div>
      )}

      {adminError && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200"
        >
          <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
          <span>{adminError}</span>
        </div>
      )}

      {!isAdmin ? (
        <section
          aria-label="Admin access notice"
          className="rounded-2xl border border-white/10 bg-[#121726] p-6 text-center"
        >
          <ShieldAlert className="mx-auto h-8 w-8 text-amber-300" />
          <h3 className="mt-3 text-sm font-semibold text-slate-100">
            Administrator Role Required for Org Governance
          </h3>
          <p className="mx-auto mt-1 max-w-md text-xs text-slate-400">
            Managing organization memberships, role assignments, and viewing tenant security audit
            logs requires the <span className="font-semibold text-slate-200">ADMIN</span> role.
          </p>
        </section>
      ) : (
        <div className="grid gap-6 lg:grid-cols-12">
          {/* Organization Members & RBAC */}
          <section
            aria-label="Organization members management"
            className="space-y-4 rounded-2xl border border-white/10 bg-[#121726] p-5 lg:col-span-7"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Users className="h-4 w-4 text-indigo-300" />
                <h3 className="text-sm font-semibold text-slate-100">
                  Organization Members ({members.length})
                </h3>
              </div>
              <button
                type="button"
                onClick={() => void loadAdminWorkspace(actionFilter)}
                disabled={loadingAdminData}
                className="inline-flex items-center gap-1 rounded-lg border border-white/10 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-white/5 disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loadingAdminData ? "animate-spin" : ""}`} />
                Refresh
              </button>
            </div>

            {/* Add Member Form */}
            <form
              onSubmit={(e) => void handleInviteMember(e)}
              className="space-y-3 rounded-xl border border-white/8 bg-[#0e1320] p-3.5"
            >
              <p className="text-xs font-semibold text-slate-200">Add Existing User to Tenant</p>
              <div className="flex flex-wrap gap-2">
                <input
                  type="email"
                  required
                  aria-label="Member email"
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  placeholder="colleague@company.com"
                  className="min-w-48 flex-1 rounded-lg border border-white/10 bg-[#0b0e17] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-indigo-400 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={inviting}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-[#5b6cfa] to-[#6e56cf] px-3.5 py-2 text-xs font-semibold text-white transition hover:brightness-110 disabled:opacity-50"
                >
                  {inviting ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <UserPlus className="h-3.5 w-3.5" />
                  )}
                  Add Member
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-xs text-slate-300">
                <span className="text-[11px] text-slate-400">Assign roles:</span>
                {ALL_ROLES.map((role) => (
                  <label key={role} className="inline-flex items-center gap-1.5 text-[11px]">
                    <input
                      type="checkbox"
                      checked={inviteRoles.includes(role)}
                      onChange={() => setInviteRoles((prev) => toggleRoleSelection(prev, role))}
                      className="rounded border-white/20 bg-[#0b0e17] text-indigo-500"
                    />
                    {role}
                  </label>
                ))}
              </div>
            </form>

            {/* Member List */}
            {loadingAdminData && members.length === 0 ? (
              <div className="flex items-center gap-2 py-4 text-xs text-slate-400">
                <Loader2 className="h-4 w-4 animate-spin text-indigo-300" />
                Loading organization members...
              </div>
            ) : (
              <ul className="space-y-2.5">
                {members.map((member) => {
                  const isEditing = editingMemberId === member.userId;
                  const isBusy = busyMemberId === member.userId;
                  return (
                    <li
                      key={member.membershipId}
                      className="rounded-xl border border-white/8 bg-[#0e1320] p-3.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate text-xs font-semibold text-slate-100">
                            {member.name}
                            {member.userId === session.user.id && (
                              <span className="ml-1.5 text-[10px] font-normal text-indigo-300">
                                (You)
                              </span>
                            )}
                          </p>
                          <p className="truncate text-[11px] text-slate-400">{member.email}</p>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          {member.roles.map((role) => (
                            <span
                              key={role}
                              className="rounded-full border border-indigo-400/30 bg-indigo-500/15 px-2 py-0.5 text-[10px] font-semibold text-indigo-200"
                            >
                              {role}
                            </span>
                          ))}

                          {!isEditing ? (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingMemberId(member.userId);
                                  setDraftRoles(
                                    member.roles.filter((r): r is RoleNameType =>
                                      ALL_ROLES.includes(r as RoleNameType),
                                    ),
                                  );
                                }}
                                disabled={isBusy}
                                className="ml-1 rounded-lg border border-white/10 px-2 py-1 text-[11px] font-medium text-slate-300 hover:bg-white/5"
                              >
                                Edit Roles
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleRemoveMember(member)}
                                disabled={isBusy}
                                aria-label={`Remove ${member.name}`}
                                className="rounded-lg border border-rose-500/25 bg-rose-500/10 p-1.5 text-rose-300 hover:bg-rose-500/20 disabled:opacity-50"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </>
                          ) : null}
                        </div>
                      </div>

                      {isEditing && (
                        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-white/8 pt-3">
                          <div className="flex flex-wrap gap-3">
                            {ALL_ROLES.map((role) => (
                              <label
                                key={role}
                                className="inline-flex items-center gap-1.5 text-xs text-slate-200"
                              >
                                <input
                                  type="checkbox"
                                  checked={draftRoles.includes(role)}
                                  onChange={() =>
                                    setDraftRoles((prev) => toggleRoleSelection(prev, role))
                                  }
                                />
                                {role}
                              </label>
                            ))}
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => void handleSaveMemberRoles(member.userId)}
                              disabled={isBusy}
                              className="rounded-lg bg-indigo-600 px-3 py-1 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
                            >
                              Save
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingMemberId(null)}
                              disabled={isBusy}
                              className="rounded-lg border border-white/10 px-2.5 py-1 text-xs text-slate-300 hover:bg-white/5"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* Tenant Audit Logs */}
          <section
            aria-label="Tenant audit logs"
            className="space-y-4 rounded-2xl border border-white/10 bg-[#121726] p-5 lg:col-span-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex shrink-0 items-center gap-2">
                <FileClock className="h-4 w-4 text-indigo-300" />
                <h3 className="whitespace-nowrap text-sm font-semibold text-slate-100">
                  Security Audit Logs
                </h3>
              </div>
              <select
                aria-label="Filter audit logs by action"
                value={actionFilter}
                onChange={(e) => setActionFilter(e.target.value)}
                className="max-w-[165px] rounded-lg border border-white/10 bg-[#0b0e17] px-2 py-1 text-[11px] text-slate-200 focus:border-indigo-400 focus:outline-none"
              >
                {AUDIT_ACTION_FILTERS.map((action) => (
                  <option key={action || "all"} value={action}>
                    {action || "All actions"}
                  </option>
                ))}
              </select>
            </div>

            {loadingAdminData && auditLogs.length === 0 ? (
              <div className="flex items-center gap-2 py-4 text-xs text-slate-400">
                <Loader2 className="h-4 w-4 animate-spin text-indigo-300" />
                Loading audit events...
              </div>
            ) : auditLogs.length === 0 ? (
              <p className="rounded-xl border border-white/8 bg-[#0e1320] p-4 text-center text-xs text-slate-400">
                No audit events recorded for this filter yet.
              </p>
            ) : (
              <ul className="max-h-[460px] space-y-2 overflow-y-auto pr-1">
                {auditLogs.map((entry) => (
                  <li
                    key={entry.id}
                    className="rounded-xl border border-white/8 bg-[#0e1320] p-3 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="rounded-md border border-indigo-400/30 bg-indigo-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-indigo-200">
                        {entry.action}
                      </span>
                      <span className="text-[10px] text-slate-400">
                        {new Date(entry.createdAt).toLocaleString()}
                      </span>
                    </div>
                    <p className="mt-1.5 text-[11px] text-slate-300">
                      Actor:{" "}
                      <span className="font-medium text-slate-100">
                        {entry.userName ?? entry.userEmail ?? "System / Anonymous"}
                      </span>
                    </p>
                    <p className="mt-0.5 truncate font-mono text-[10px] text-slate-400">
                      {entry.resourceType}
                      {entry.resourceId ? ` · ${entry.resourceId}` : ""}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
