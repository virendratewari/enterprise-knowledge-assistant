import type { ChatMessageDto, RagCitationDto, RetrievalMode } from "@eka/shared";
import {
  AlertCircle,
  AlertTriangle,
  Bot,
  Loader2,
  Send,
  SlidersHorizontal,
  Sparkles,
  Square,
  User,
} from "lucide-react";
import { Fragment, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { useChatWorkspace } from "../../hooks/useChatWorkspace";
import type { ClientAuthSession } from "../../services/authApi";
import { ChatSessionSidebar } from "./ChatSessionSidebar";
import { SourceCitationsPanel } from "./SourceCitationsPanel";

interface ChatWorkspaceViewProps {
  auth: ClientAuthSession | null;
  canWrite?: boolean;
  onOpenDocument?: (documentId: string) => void;
}

const SUGGESTED_QUESTIONS = [
  "What is our remote work policy?",
  "What tech stack powers Enterprise Knowledge Assistant?",
  "Summarize expense or onboarding rules in our workspace docs.",
];

const RETRIEVAL_MODES: Array<{ value: RetrievalMode; label: string }> = [
  { value: "hybrid", label: "Focus: Hybrid" },
  { value: "semantic", label: "Focus: Semantic" },
  { value: "keyword", label: "Focus: Keyword" },
];

function formatMessageTime(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

/**
 * Safely renders assistant text and turns inline [N] markers into interactive citation pills
 * without ever interpreting HTML.
 */
function renderAnswerWithCitations(
  content: string,
  citations: readonly RagCitationDto[],
  onSelectCitation: (citation: RagCitationDto) => void,
): ReactNode {
  const citationMap = new Map<number, RagCitationDto>(
    citations.map((citation) => [citation.citationIndex, citation]),
  );

  const lines = content.split("\n");
  return lines.map((line, lineIdx) => {
    const segments = line.split(/(\[\d+\])/g);
    return (
      <Fragment key={`line-${lineIdx}`}>
        {segments.map((segment, segIdx) => {
          const match = /^\[(\d+)\]$/.exec(segment);
          if (match) {
            const index = Number(match[1]);
            const target = citationMap.get(index);
            if (target) {
              return (
                <button
                  key={`cit-${lineIdx}-${segIdx}`}
                  type="button"
                  onClick={() => onSelectCitation(target)}
                  title={`${target.documentTitle} (Chunk #${target.chunkIndex})`}
                  className="mx-0.5 inline-flex items-center rounded-md border border-indigo-400/40 bg-indigo-500/20 px-1.5 py-0 text-[11px] font-semibold text-indigo-200 transition hover:bg-indigo-500/35"
                >
                  [{index}]
                </button>
              );
            }
          }
          return <Fragment key={`txt-${lineIdx}-${segIdx}`}>{segment}</Fragment>;
        })}
        {lineIdx < lines.length - 1 ? <br /> : null}
      </Fragment>
    );
  });
}

function MessageCard({
  message,
  onSelectCitation,
}: {
  message: ChatMessageDto;
  onSelectCitation: (citation: RagCitationDto) => void;
}) {
  const isUser = message.role === "USER";
  const citations = message.citations ?? [];
  const isInsufficient =
    !isUser && message.content.trim().toLowerCase().startsWith("insufficient evidence:");

  return (
    <article
      className={`rounded-2xl border p-4 ${
        isUser ? "border-white/8 bg-[#0e1320]" : "border-white/10 bg-[#121726]"
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <span
            className={`flex h-7 w-7 items-center justify-center rounded-lg ${
              isUser
                ? "bg-white/10 text-slate-200"
                : "bg-gradient-to-br from-[#5b6cfa] to-[#7c3aed] text-white"
            }`}
          >
            {isUser ? <User className="h-3.5 w-3.5" /> : <Bot className="h-3.5 w-3.5" />}
          </span>
          <div>
            <p className="text-xs font-semibold text-slate-100">{isUser ? "You" : "AI Answer"}</p>
            <p className="text-[11px] text-slate-400">{formatMessageTime(message.createdAt)}</p>
          </div>
        </div>

        {!isUser && (
          <div className="flex items-center gap-2">
            {isInsufficient ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-medium text-amber-300">
                <AlertTriangle className="h-3 w-3" />
                Insufficient evidence
              </span>
            ) : citations.length > 0 ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
                Grounded · {citations.length} {citations.length === 1 ? "source" : "sources"}
              </span>
            ) : null}
          </div>
        )}
      </div>

      <div className="mt-3 text-sm leading-relaxed text-slate-200">
        {isUser
          ? message.content
          : renderAnswerWithCitations(message.content, citations, onSelectCitation)}
      </div>

      {!isUser && citations.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1.5 border-t border-white/8 pt-3">
          {citations.map((citation) => (
            <button
              key={`${message.id}-${citation.chunkId}-${citation.citationIndex}`}
              type="button"
              onClick={() => onSelectCitation(citation)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#0b0e17] px-2.5 py-1 text-[11px] text-slate-300 transition hover:border-indigo-400/40 hover:text-indigo-200"
            >
              <span className="font-semibold text-indigo-300">[{citation.citationIndex}]</span>
              <span className="max-w-[180px] truncate">{citation.documentTitle}</span>
              <span className="text-slate-500">#{citation.chunkIndex}</span>
            </button>
          ))}
        </div>
      )}
    </article>
  );
}

export function ChatWorkspaceView({
  auth,
  canWrite = true,
  onOpenDocument,
}: ChatWorkspaceViewProps) {
  const {
    sessions,
    activeSession,
    activeSessionId,
    loadingSessions,
    messages,
    loadingMessages,
    streamingState,
    lastTelemetry,
    latestCitations,
    selectedCitation,
    setSelectedCitation,
    errorMessage,
    clearError,
    selectSession,
    createNewSession,
    removeSession,
    submitQuestion,
    stopStreaming,
  } = useChatWorkspace(auth);

  const [queryInput, setQueryInput] = useState("");
  const [retrievalMode, setRetrievalMode] = useState<RetrievalMode>("hybrid");

  async function handleSubmit(event?: FormEvent) {
    event?.preventDefault();
    if (streamingState.active || !auth) {
      return;
    }
    const question = queryInput.trim();
    if (!question) {
      return;
    }
    const succeeded = await submitQuestion({ query: question, mode: retrievalMode });
    if (succeeded) {
      setQueryInput("");
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void handleSubmit();
    }
  }

  function handleSelectSuggested(promptText: string) {
    setQueryInput(promptText);
    void submitQuestion({ query: promptText, mode: retrievalMode }).then((ok) => {
      if (ok) {
        setQueryInput("");
      }
    });
  }

  return (
    <div className="space-y-5">
      {/* Top Ask AI Composer Card matching Dribbble reference */}
      <section className="rounded-2xl border border-white/10 bg-[#121726] p-4 sm:p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-indigo-300" />
            <h2 className="text-sm font-semibold text-slate-100">Ask AI Workspace</h2>
            {activeSession && (
              <span className="rounded-full border border-white/10 bg-[#0e1320] px-2.5 py-0.5 text-[11px] text-slate-300">
                {activeSession.title}
              </span>
            )}
          </div>
          {!auth && (
            <span className="text-xs text-amber-300">
              Select a workspace tenant &amp; member to start asking questions.
            </span>
          )}
        </div>

        <form onSubmit={(e) => void handleSubmit(e)}>
          <label htmlFor="chat-query-input" className="sr-only">
            Ask a question about company knowledge
          </label>
          <textarea
            id="chat-query-input"
            rows={3}
            value={queryInput}
            disabled={!auth || streamingState.active}
            onChange={(e) => setQueryInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Ask a question about company knowledge..."
            className="w-full resize-none rounded-xl border border-white/10 bg-[#0b0e17] px-3.5 py-3 text-sm text-slate-100 placeholder-slate-500 focus:border-indigo-400/50 focus:outline-none disabled:opacity-60"
          />

          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#0e1320] px-2.5 py-1.5 text-xs text-slate-300">
                <SlidersHorizontal className="h-3.5 w-3.5 text-indigo-300" />
                <label htmlFor="retrieval-mode-select" className="sr-only">
                  Retrieval mode
                </label>
                <select
                  id="retrieval-mode-select"
                  aria-label="Retrieval mode"
                  value={retrievalMode}
                  onChange={(e) => setRetrievalMode(e.target.value as RetrievalMode)}
                  disabled={streamingState.active}
                  className="bg-transparent text-xs font-medium text-slate-200 focus:outline-none"
                >
                  {RETRIEVAL_MODES.map((option) => (
                    <option key={option.value} value={option.value} className="bg-[#121726]">
                      {option.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {streamingState.active ? (
              <button
                type="button"
                onClick={stopStreaming}
                className="inline-flex items-center gap-2 rounded-xl border border-rose-500/40 bg-rose-500/15 px-4 py-2 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/25"
              >
                <Square className="h-3.5 w-3.5 fill-current" />
                Stop Streaming
              </button>
            ) : (
              <button
                type="submit"
                disabled={!auth || queryInput.trim().length === 0}
                className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#5b6cfa] to-[#6e56cf] px-4 py-2 text-xs font-semibold text-white shadow-lg shadow-indigo-500/25 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Send className="h-3.5 w-3.5" />
                Ask AI
              </button>
            )}
          </div>
        </form>

        {/* Suggested Questions Strip */}
        <div className="mt-4 border-t border-white/8 pt-3">
          <p className="mb-2 text-[11px] font-medium text-slate-400">Suggested questions</p>
          <div className="flex flex-wrap gap-2">
            {SUGGESTED_QUESTIONS.map((suggestion) => (
              <button
                key={suggestion}
                type="button"
                disabled={!auth || streamingState.active}
                onClick={() => handleSelectSuggested(suggestion)}
                className="rounded-xl border border-white/10 bg-[#0e1320] px-3 py-1.5 text-left text-xs text-slate-300 transition hover:border-indigo-400/40 hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
              >
                {suggestion}
              </button>
            ))}
          </div>
        </div>
      </section>

      {errorMessage && (
        <div
          role="alert"
          className="flex items-start justify-between gap-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200"
        >
          <div className="flex items-start gap-2">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
            <p>{errorMessage}</p>
          </div>
          <button
            type="button"
            onClick={clearError}
            className="rounded-md px-2 py-0.5 text-[11px] text-rose-200 hover:bg-rose-500/20"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Main 3-Column Responsive Workspace */}
      <div className="grid gap-5 lg:grid-cols-12">
        <div className="min-w-0 lg:col-span-3">
          <ChatSessionSidebar
            sessions={sessions}
            activeSessionId={activeSessionId}
            loading={loadingSessions}
            disabled={!auth || !canWrite || streamingState.active}
            onCreateSession={() => void createNewSession()}
            onSelectSession={(id) => void selectSession(id)}
            onDeleteSession={(id) => void removeSession(id)}
          />
        </div>

        <section
          aria-label="Conversation thread"
          className="flex min-w-0 flex-col gap-3 lg:col-span-6"
        >
          {loadingMessages ? (
            <div className="flex items-center justify-center gap-2 rounded-2xl border border-white/10 bg-[#121726] p-10 text-xs text-slate-400">
              <Loader2 className="h-4 w-4 animate-spin text-indigo-300" />
              Loading conversation history...
            </div>
          ) : messages.length === 0 && !streamingState.active ? (
            <div className="rounded-2xl border border-dashed border-white/10 bg-[#121726]/70 p-8 text-center">
              <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-indigo-500/15 text-indigo-300 ring-1 ring-indigo-500/30">
                <Bot className="h-5 w-5" />
              </div>
              <h3 className="mt-3 text-sm font-semibold text-slate-100">
                Ready for grounded Q&amp;A
              </h3>
              <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-slate-400">
                Ask any question or choose a suggested prompt above. Answers stream live from Ollama
                and include clickable citations to indexed source chunks.
              </p>
            </div>
          ) : (
            <>
              {messages.map((msg) => (
                <MessageCard key={msg.id} message={msg} onSelectCitation={setSelectedCitation} />
              ))}

              {streamingState.active && (
                <>
                  <article className="rounded-2xl border border-white/8 bg-[#0e1320] p-4">
                    <div className="flex items-center gap-2.5">
                      <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-white/10 text-slate-200">
                        <User className="h-3.5 w-3.5" />
                      </span>
                      <p className="text-xs font-semibold text-slate-100">You</p>
                    </div>
                    <p className="mt-3 text-sm leading-relaxed text-slate-200">
                      {streamingState.query}
                    </p>
                  </article>

                  <article
                    aria-live="polite"
                    className="rounded-2xl border border-indigo-400/35 bg-[#121726] p-4"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-[#5b6cfa] to-[#7c3aed] text-white">
                          <Bot className="h-3.5 w-3.5" />
                        </span>
                        <p className="text-xs font-semibold text-slate-100">AI Answer</p>
                      </div>
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-indigo-400/35 bg-indigo-500/15 px-2.5 py-0.5 text-[11px] font-medium text-indigo-200">
                        <Loader2 className="h-3 w-3 animate-spin" />
                        Streaming...
                      </span>
                    </div>

                    <div className="mt-3 text-sm leading-relaxed text-slate-200">
                      {streamingState.partialAnswer ? (
                        renderAnswerWithCitations(
                          streamingState.partialAnswer,
                          streamingState.citations,
                          setSelectedCitation,
                        )
                      ) : (
                        <span className="text-xs text-slate-400">
                          Retrieving authorized chunks and generating response...
                        </span>
                      )}
                    </div>
                  </article>
                </>
              )}
            </>
          )}
        </section>

        <div className="min-w-0 lg:col-span-3">
          <SourceCitationsPanel
            citations={latestCitations}
            selectedCitation={selectedCitation}
            telemetry={lastTelemetry}
            streaming={streamingState.active}
            onSelectCitation={setSelectedCitation}
            {...(onOpenDocument ? { onOpenDocument } : {})}
          />
        </div>
      </div>
    </div>
  );
}
