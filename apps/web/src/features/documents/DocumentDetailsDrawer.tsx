import type { DocumentStatusResponseData, DocumentSummaryDto } from "@eka/shared";
import { AlertTriangle, FileText, Lock, RefreshCw, Trash2, X } from "lucide-react";
import { useState } from "react";
import { StatusPill } from "../../components/StatusPill";
import type { ClientAuthSession } from "../../services/authApi";
import { DocumentPermissionsPanel } from "./DocumentPermissionsPanel";

interface DocumentDetailsDrawerProps {
  auth: ClientAuthSession;
  isAdmin: boolean;
  canWrite: boolean;
  document: DocumentSummaryDto | null;
  statusDetail: DocumentStatusResponseData | null;
  loadingStatus: boolean;
  busyAction: boolean;
  onClose: () => void;
  onRefreshStatus: (documentId: string) => Promise<void>;
  onReingest: (documentId: string, force: boolean) => Promise<void>;
  onDelete: (documentId: string) => Promise<void>;
}

function formatDate(iso: string | null): string {
  if (!iso) {
    return "—";
  }
  return new Date(iso).toLocaleString();
}

export function DocumentDetailsDrawer({
  auth,
  isAdmin,
  canWrite,
  document,
  statusDetail,
  loadingStatus,
  busyAction,
  onClose,
  onRefreshStatus,
  onReingest,
  onDelete,
}: DocumentDetailsDrawerProps) {
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  if (!document) {
    return null;
  }

  const latestJob = statusDetail?.latestJob ?? null;
  const activeError = statusDetail?.errorMessage ?? document.errorMessage;
  const isReady = document.status === "READY";
  const canDeleteDoc = canWrite && (isAdmin || document.uploadedById === auth.user.id);

  return (
    <aside
      aria-label="Document details"
      className="rounded-2xl border border-white/10 bg-[#121726] p-5 shadow-[0_18px_40px_rgba(0,0,0,0.45)]"
    >
      <div className="flex items-start justify-between gap-3 border-b border-white/10 pb-4">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-300 ring-1 ring-indigo-500/30">
            <FileText className="h-5 w-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base font-semibold text-slate-100">{document.title}</h3>
              <StatusPill status={statusDetail?.status ?? document.status} />
            </div>
            <p className="mt-0.5 text-xs text-slate-400">{document.originalName}</p>
          </div>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close document details"
          className="rounded-lg p-1.5 text-slate-400 transition hover:bg-white/10 hover:text-slate-100"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {activeError && (
        <div
          role="alert"
          className="mt-4 flex items-start gap-2.5 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3.5 text-xs text-rose-200"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
          <div>
            <p className="font-semibold text-rose-100">Ingestion Error</p>
            <p className="mt-0.5 text-rose-200/90">{activeError}</p>
          </div>
        </div>
      )}

      <dl className="mt-4 grid grid-cols-2 gap-3 text-xs">
        <div className="rounded-xl border border-white/8 bg-[#0e1320] p-3">
          <dt className="text-slate-400">Document ID</dt>
          <dd className="mt-1 truncate font-mono text-slate-200" title={document.id}>
            {document.id}
          </dd>
        </div>
        <div className="rounded-xl border border-white/8 bg-[#0e1320] p-3">
          <dt className="text-slate-400">Access Scope</dt>
          <dd className="mt-1 flex items-center gap-1.5 font-medium text-slate-200">
            {document.isRestricted ? (
              <>
                <Lock className="h-3.5 w-3.5 text-amber-300" />
                Restricted
              </>
            ) : (
              "Organization-wide"
            )}
          </dd>
        </div>
        <div className="rounded-xl border border-white/8 bg-[#0e1320] p-3">
          <dt className="text-slate-400">MIME Type</dt>
          <dd className="mt-1 truncate text-slate-200" title={document.mimeType}>
            {document.mimeType}
          </dd>
        </div>
        <div className="rounded-xl border border-white/8 bg-[#0e1320] p-3">
          <dt className="text-slate-400">Size</dt>
          <dd className="mt-1 font-medium text-slate-200">
            {(document.sizeBytes / 1024).toFixed(1)} KB
          </dd>
        </div>
      </dl>

      <div className="mt-4 rounded-xl border border-white/8 bg-[#0e1320] p-3.5">
        <div className="flex items-center justify-between">
          <h4 className="text-xs font-semibold tracking-wide text-slate-300 uppercase">
            Latest Ingestion Job
          </h4>
          <button
            type="button"
            onClick={() => void onRefreshStatus(document.id)}
            disabled={loadingStatus || busyAction}
            className="inline-flex items-center gap-1 text-xs text-indigo-300 hover:text-indigo-200 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingStatus ? "animate-spin" : ""}`} />
            Check status
          </button>
        </div>

        {latestJob ? (
          <div className="mt-3 space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-slate-400">Job Status</span>
              <StatusPill status={latestJob.status} />
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-400">Attempts</span>
              <span className="font-medium text-slate-200">{latestJob.attempts}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-400">Started</span>
              <span className="text-slate-300">{formatDate(latestJob.startedAt)}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-400">Completed</span>
              <span className="text-slate-300">{formatDate(latestJob.completedAt)}</span>
            </div>
          </div>
        ) : (
          <p className="mt-2 text-xs text-slate-400">
            {loadingStatus ? "Loading ingestion telemetry..." : "No job telemetry recorded yet."}
          </p>
        )}
      </div>

      <DocumentPermissionsPanel auth={auth} document={document} isAdmin={isAdmin} />

      <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-4">
        <button
          type="button"
          onClick={() => void onReingest(document.id, isReady)}
          disabled={!canWrite || busyAction || document.status === "PROCESSING"}
          className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-400/30 bg-indigo-500/15 px-3 py-2 text-xs font-semibold text-indigo-200 transition hover:bg-indigo-500/25 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${busyAction ? "animate-spin" : ""}`} />
          {isReady ? "Re-index Document" : "Run / Retry Ingestion"}
        </button>

        {!canDeleteDoc ? (
          <span className="text-[11px] text-slate-400">Delete restricted to uploader or Admin</span>
        ) : !confirmingDelete ? (
          <button
            type="button"
            onClick={() => setConfirmingDelete(true)}
            disabled={busyAction}
            className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/20 disabled:opacity-50"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Delete
          </button>
        ) : (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setConfirmingDelete(false);
                void onDelete(document.id);
              }}
              disabled={busyAction}
              className="rounded-lg bg-rose-600 px-3 py-2 text-xs font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
            >
              Confirm delete
            </button>
            <button
              type="button"
              onClick={() => setConfirmingDelete(false)}
              disabled={busyAction}
              className="rounded-lg border border-white/10 px-2.5 py-2 text-xs text-slate-300 hover:bg-white/10"
            >
              Cancel
            </button>
          </div>
        )}
      </div>
    </aside>
  );
}
