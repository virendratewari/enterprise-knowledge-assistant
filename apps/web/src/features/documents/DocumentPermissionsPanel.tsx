import type {
  DocumentAccessLevelType,
  DocumentPermissionDto,
  DocumentSummaryDto,
  OrganizationMemberSummaryDto,
  RoleNameType,
} from "@eka/shared";
import {
  AlertCircle,
  CheckCircle2,
  Key,
  Loader2,
  Lock,
  Plus,
  Shield,
  Trash2,
  Users,
} from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import {
  grantDocumentPermission,
  listDocumentPermissions,
  listOrganizationMembers,
  revokeDocumentPermission,
} from "../../services/accessApi";
import type { ClientAuthSession } from "../../services/authApi";

interface DocumentPermissionsPanelProps {
  auth: ClientAuthSession;
  document: DocumentSummaryDto;
  isAdmin: boolean;
}

const ROLE_OPTIONS: RoleNameType[] = ["ADMIN", "MEMBER", "VIEWER"];
const ACCESS_LEVELS: DocumentAccessLevelType[] = ["READ", "WRITE", "ADMIN"];

export function DocumentPermissionsPanel({
  auth,
  document,
  isAdmin,
}: DocumentPermissionsPanelProps) {
  const canManage = isAdmin || document.uploadedById === auth.user.id;

  const [permissions, setPermissions] = useState<DocumentPermissionDto[]>([]);
  const [members, setMembers] = useState<OrganizationMemberSummaryDto[]>([]);
  const [loading, setLoading] = useState(() => canManage);
  const [submitting, setSubmitting] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const [targetType, setTargetType] = useState<"role" | "user">("role");
  const [selectedRole, setSelectedRole] = useState<RoleNameType>("MEMBER");
  const [selectedUserId, setSelectedUserId] = useState("");
  const [manualUserId, setManualUserId] = useState("");
  const [accessLevel, setAccessLevel] = useState<DocumentAccessLevelType>("READ");

  useEffect(() => {
    if (!canManage) {
      return;
    }

    let active = true;
    const controller = new AbortController();

    void listDocumentPermissions(auth, document.id, controller.signal)
      .then((res) => {
        if (active) {
          setPermissions(res.permissions);
          setErrorMessage(null);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (active && !(err instanceof DOMException && err.name === "AbortError")) {
          setErrorMessage(err instanceof Error ? err.message : "Failed to load permissions");
          setLoading(false);
        }
      });

    if (isAdmin) {
      void listOrganizationMembers(auth, controller.signal)
        .then((res) => {
          if (active) {
            setMembers(res.members);
            if (res.members[0]) {
              setSelectedUserId((prev) => prev || res.members[0]!.userId);
            }
          }
        })
        .catch(() => {
          // Non-fatal; manual UUID fallback remains available
        });
    }

    return () => {
      active = false;
      controller.abort();
    };
  }, [auth, canManage, document.id, isAdmin]);

  async function reloadPermissions() {
    const res = await listDocumentPermissions(auth, document.id);
    setPermissions(res.permissions);
  }

  async function handleGrant(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canManage || submitting) {
      return;
    }

    setErrorMessage(null);
    setStatusMessage(null);

    const targetUserId = (members.length > 0 ? selectedUserId : manualUserId).trim();
    if (targetType === "user" && !targetUserId) {
      setErrorMessage("Please select an organization member or enter a user ID.");
      return;
    }

    setSubmitting(true);
    try {
      await grantDocumentPermission(auth, document.id, {
        ...(targetType === "role" ? { roleName: selectedRole } : { userId: targetUserId }),
        accessLevel,
      });
      await reloadPermissions();
      setStatusMessage("Document access grant saved.");
      if (members.length === 0) {
        setManualUserId("");
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to grant permission");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRevoke(permissionId: string) {
    if (!canManage || revokingId) {
      return;
    }

    setErrorMessage(null);
    setStatusMessage(null);
    setRevokingId(permissionId);
    try {
      await revokeDocumentPermission(auth, document.id, permissionId);
      await reloadPermissions();
      setStatusMessage("Permission grant revoked.");
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to revoke permission");
    } finally {
      setRevokingId(null);
    }
  }

  return (
    <section
      aria-label="Sharing and permissions"
      className="mt-4 rounded-xl border border-white/8 bg-[#0e1320] p-3.5"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          {document.isRestricted ? (
            <Lock className="h-3.5 w-3.5 text-amber-300" />
          ) : (
            <Shield className="h-3.5 w-3.5 text-indigo-300" />
          )}
          <h4 className="text-xs font-semibold tracking-wide text-slate-300 uppercase">
            Sharing &amp; Permissions
          </h4>
        </div>
        <span
          className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${
            document.isRestricted
              ? "border-amber-500/30 bg-amber-500/10 text-amber-200"
              : "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
          }`}
        >
          {document.isRestricted ? "Restricted ACL" : "Org-wide"}
        </span>
      </div>

      <p className="mt-1.5 text-[11px] text-slate-400">
        {document.isRestricted
          ? "Only admins and members/roles listed below can search or cite this document."
          : "All members of this organization can read and cite this document. Explicit grants still appear below."}
      </p>

      {!canManage ? (
        <p className="mt-3 rounded-lg border border-white/8 bg-[#121726] px-3 py-2 text-[11px] text-slate-400">
          Only the document uploader or an organization admin can view or modify permission grants.
        </p>
      ) : (
        <div className="mt-3 space-y-3">
          {statusMessage && (
            <div
              role="status"
              className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-2 text-[11px] text-emerald-200"
            >
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
              <span>{statusMessage}</span>
            </div>
          )}

          {errorMessage && (
            <div
              role="alert"
              className="flex items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-2 text-[11px] text-rose-200"
            >
              <AlertCircle className="h-3.5 w-3.5 shrink-0 text-rose-400" />
              <span>{errorMessage}</span>
            </div>
          )}

          {/* Existing Grants */}
          {loading ? (
            <div className="flex items-center gap-2 py-2 text-xs text-slate-400">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-300" />
              Loading permission grants...
            </div>
          ) : permissions.length === 0 ? (
            <p className="rounded-lg border border-white/8 bg-[#121726] px-3 py-2 text-[11px] text-slate-400">
              No explicit user or role grants recorded yet.
            </p>
          ) : (
            <ul className="space-y-1.5">
              {permissions.map((perm) => (
                <li
                  key={perm.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-white/8 bg-[#121726] px-2.5 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      {perm.roleName ? (
                        <Key className="h-3 w-3 shrink-0 text-indigo-300" />
                      ) : (
                        <Users className="h-3 w-3 shrink-0 text-sky-300" />
                      )}
                      <span className="truncate font-medium text-slate-100">
                        {perm.roleName
                          ? `Role: ${perm.roleName}`
                          : perm.userName || perm.userEmail || perm.userId}
                      </span>
                    </div>
                    {perm.userEmail && perm.userName && (
                      <p className="truncate pl-4 text-[10px] text-slate-400">{perm.userEmail}</p>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    <span className="rounded border border-indigo-400/30 bg-indigo-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-200">
                      {perm.accessLevel}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleRevoke(perm.id)}
                      disabled={revokingId === perm.id}
                      aria-label={`Revoke permission for ${perm.roleName ?? perm.userEmail ?? perm.id}`}
                      className="rounded p-1 text-slate-400 transition hover:bg-rose-500/15 hover:text-rose-300 disabled:opacity-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}

          {/* Add / Update Grant Form */}
          <form
            onSubmit={(e) => void handleGrant(e)}
            className="space-y-2.5 rounded-lg border border-white/8 bg-[#121726] p-3"
          >
            <p className="text-[11px] font-semibold text-slate-300">Grant or Update Access</p>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label htmlFor="perm-target-type" className="mb-1 block text-[10px] text-slate-400">
                  Principal Type
                </label>
                <select
                  id="perm-target-type"
                  value={targetType}
                  onChange={(e) => setTargetType(e.target.value as "role" | "user")}
                  className="w-full rounded-lg border border-white/10 bg-[#0b0e17] px-2 py-1.5 text-xs text-slate-100 focus:border-indigo-400 focus:outline-none"
                >
                  <option value="role">Role</option>
                  <option value="user">Member</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="perm-access-level"
                  className="mb-1 block text-[10px] text-slate-400"
                >
                  Access Level
                </label>
                <select
                  id="perm-access-level"
                  value={accessLevel}
                  onChange={(e) => setAccessLevel(e.target.value as DocumentAccessLevelType)}
                  className="w-full rounded-lg border border-white/10 bg-[#0b0e17] px-2 py-1.5 text-xs text-slate-100 focus:border-indigo-400 focus:outline-none"
                >
                  {ACCESS_LEVELS.map((lvl) => (
                    <option key={lvl} value={lvl}>
                      {lvl}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {targetType === "role" ? (
              <div>
                <label htmlFor="perm-role-select" className="mb-1 block text-[10px] text-slate-400">
                  Target Role
                </label>
                <select
                  id="perm-role-select"
                  value={selectedRole}
                  onChange={(e) => setSelectedRole(e.target.value as RoleNameType)}
                  className="w-full rounded-lg border border-white/10 bg-[#0b0e17] px-2 py-1.5 text-xs text-slate-100 focus:border-indigo-400 focus:outline-none"
                >
                  {ROLE_OPTIONS.map((role) => (
                    <option key={role} value={role}>
                      {role}
                    </option>
                  ))}
                </select>
              </div>
            ) : members.length > 0 ? (
              <div>
                <label
                  htmlFor="perm-member-select"
                  className="mb-1 block text-[10px] text-slate-400"
                >
                  Target Member
                </label>
                <select
                  id="perm-member-select"
                  value={selectedUserId}
                  onChange={(e) => setSelectedUserId(e.target.value)}
                  className="w-full rounded-lg border border-white/10 bg-[#0b0e17] px-2 py-1.5 text-xs text-slate-100 focus:border-indigo-400 focus:outline-none"
                >
                  {members.map((member) => (
                    <option key={member.userId} value={member.userId}>
                      {member.name} ({member.email})
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div>
                <label htmlFor="perm-user-uuid" className="mb-1 block text-[10px] text-slate-400">
                  Target User UUID
                </label>
                <input
                  id="perm-user-uuid"
                  type="text"
                  value={manualUserId}
                  onChange={(e) => setManualUserId(e.target.value)}
                  placeholder="Enter organization member UUID"
                  className="w-full rounded-lg border border-white/10 bg-[#0b0e17] px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-indigo-400 focus:outline-none"
                />
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-gradient-to-r from-[#5b6cfa] to-[#6e56cf] px-3 py-1.5 text-xs font-semibold text-white transition hover:brightness-110 disabled:opacity-50"
            >
              {submitting ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Saving grant...
                </>
              ) : (
                <>
                  <Plus className="h-3.5 w-3.5" />
                  Grant Access
                </>
              )}
            </button>
          </form>
        </div>
      )}
    </section>
  );
}
