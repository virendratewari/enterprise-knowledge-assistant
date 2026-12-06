import type { ChatSessionSummaryDto } from "@eka/shared";
import { Loader2, MessageSquare, Plus, Trash2 } from "lucide-react";

interface ChatSessionSidebarProps {
  sessions: ChatSessionSummaryDto[];
  activeSessionId: string | null;
  loading: boolean;
  disabled: boolean;
  onCreateSession: () => void;
  onSelectSession: (sessionId: string) => void;
  onDeleteSession: (sessionId: string) => void;
}

function formatShortTimestamp(iso: string): string {
  const date = new Date(iso);
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function ChatSessionSidebar({
  sessions,
  activeSessionId,
  loading,
  disabled,
  onCreateSession,
  onSelectSession,
  onDeleteSession,
}: ChatSessionSidebarProps) {
  return (
    <aside
      aria-label="Chat sessions"
      className="flex flex-col rounded-2xl border border-white/10 bg-[#121726] p-4"
    >
      <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-3">
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
            Session History
          </h3>
          <p className="mt-0.5 text-[11px] text-slate-400">
            {sessions.length} {sessions.length === 1 ? "thread" : "threads"}
          </p>
        </div>

        <button
          type="button"
          onClick={onCreateSession}
          disabled={disabled}
          className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#5b6cfa] to-[#6e56cf] px-3 py-1.5 text-xs font-semibold text-white shadow-md shadow-indigo-500/20 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Plus className="h-3.5 w-3.5" />
          New Chat
        </button>
      </div>

      <div className="mt-3 flex-1 space-y-1.5">
        {loading ? (
          <div className="flex items-center gap-2 rounded-xl border border-white/8 bg-[#0e1320] px-3 py-4 text-xs text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin text-indigo-300" />
            Loading conversations...
          </div>
        ) : sessions.length === 0 ? (
          <div className="rounded-xl border border-dashed border-white/10 bg-[#0e1320]/60 px-3 py-5 text-center">
            <MessageSquare className="mx-auto h-5 w-5 text-slate-500" />
            <p className="mt-2 text-xs font-medium text-slate-300">No conversations yet</p>
            <p className="mt-1 text-[11px] text-slate-500">
              Ask a question to start a persisted session.
            </p>
          </div>
        ) : (
          <ul className="space-y-1.5">
            {sessions.map((session) => {
              const isActive = session.id === activeSessionId;
              return (
                <li
                  key={session.id}
                  className={`group flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 transition ${
                    isActive
                      ? "border-indigo-400/40 bg-indigo-500/15 text-white"
                      : "border-white/6 bg-[#0e1320] text-slate-300 hover:border-white/15 hover:bg-white/[0.04]"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectSession(session.id)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <p className="truncate text-xs font-medium">{session.title}</p>
                    <p className="mt-0.5 flex items-center gap-2 text-[11px] text-slate-400">
                      <span>{session.messageCount ?? 0} msgs</span>
                      <span aria-hidden="true">·</span>
                      <span>{formatShortTimestamp(session.updatedAt)}</span>
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => onDeleteSession(session.id)}
                    disabled={disabled}
                    aria-label={`Delete session ${session.title}`}
                    className="rounded-lg p-1.5 text-slate-500 transition hover:bg-rose-500/15 hover:text-rose-300 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </aside>
  );
}
