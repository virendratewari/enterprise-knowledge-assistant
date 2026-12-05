import type { DocumentStatusType, IngestionJobStatusType } from "@eka/shared";

type AnyStatus = DocumentStatusType | IngestionJobStatusType | "UP" | "DOWN";

const STATUS_STYLE_MAP: Record<AnyStatus, { container: string; dot: string; label: string }> = {
  READY: {
    container: "bg-emerald-500/10 text-emerald-300 border-emerald-500/30",
    dot: "bg-emerald-400",
    label: "Ready",
  },
  COMPLETED: {
    container: "bg-emerald-500/10 text-emerald-300 border-emerald-500/30",
    dot: "bg-emerald-400",
    label: "Completed",
  },
  UP: {
    container: "bg-emerald-500/10 text-emerald-300 border-emerald-500/30",
    dot: "bg-emerald-400",
    label: "Online",
  },
  PROCESSING: {
    container: "bg-indigo-500/15 text-indigo-300 border-indigo-500/35",
    dot: "bg-indigo-400 animate-pulse",
    label: "Processing",
  },
  PENDING: {
    container: "bg-amber-500/10 text-amber-300 border-amber-500/30",
    dot: "bg-amber-400",
    label: "Pending",
  },
  QUEUED: {
    container: "bg-amber-500/10 text-amber-300 border-amber-500/30",
    dot: "bg-amber-400",
    label: "Queued",
  },
  FAILED: {
    container: "bg-rose-500/10 text-rose-300 border-rose-500/30",
    dot: "bg-rose-400",
    label: "Failed",
  },
  DOWN: {
    container: "bg-rose-500/10 text-rose-300 border-rose-500/30",
    dot: "bg-rose-400",
    label: "Unavailable",
  },
};

export function StatusPill({ status }: { status: AnyStatus }) {
  const style = STATUS_STYLE_MAP[status];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${style.container}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${style.dot}`} aria-hidden="true" />
      {style.label}
    </span>
  );
}
