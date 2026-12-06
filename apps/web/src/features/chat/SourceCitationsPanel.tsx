import type { RagCitationDto } from "@eka/shared";
import { BookOpen, Clock, Cpu, FileText, Layers, ShieldCheck, X } from "lucide-react";
import type { ChatTelemetrySummary } from "../../hooks/useChatWorkspace";

interface SourceCitationsPanelProps {
  citations: RagCitationDto[];
  selectedCitation: RagCitationDto | null;
  telemetry: ChatTelemetrySummary | null;
  streaming: boolean;
  onSelectCitation: (citation: RagCitationDto | null) => void;
  onOpenDocument?: (documentId: string) => void;
}

function formatLatency(latencyMs: number): string {
  if (latencyMs < 1000) {
    return `${latencyMs}ms`;
  }
  return `${(latencyMs / 1000).toFixed(1)}s`;
}

export function SourceCitationsPanel({
  citations,
  selectedCitation,
  telemetry,
  streaming,
  onSelectCitation,
  onOpenDocument,
}: SourceCitationsPanelProps) {
  return (
    <aside
      aria-label="Source citations"
      className="flex flex-col gap-4 rounded-2xl border border-white/10 bg-[#121726] p-4"
    >
      {/* Metrics Row mirroring Dribbble summary cards */}
      <div className="grid grid-cols-3 gap-2">
        <div className="rounded-xl border border-white/8 bg-[#0e1320] p-2.5">
          <div className="flex items-center gap-1 text-[11px] text-slate-400">
            <Clock className="h-3 w-3 text-indigo-300" />
            <span>Latency</span>
          </div>
          <p className="mt-1 text-sm font-semibold text-slate-100">
            {telemetry ? formatLatency(telemetry.latencyMs.totalMs) : streaming ? "Live" : "—"}
          </p>
        </div>

        <div className="rounded-xl border border-white/8 bg-[#0e1320] p-2.5">
          <div className="flex items-center gap-1 text-[11px] text-slate-400">
            <Layers className="h-3 w-3 text-indigo-300" />
            <span>Sources</span>
          </div>
          <p className="mt-1 text-sm font-semibold text-slate-100">{citations.length}</p>
        </div>

        <div className="rounded-xl border border-white/8 bg-[#0e1320] p-2.5">
          <div className="flex items-center gap-1 text-[11px] text-slate-400">
            <Cpu className="h-3 w-3 text-emerald-300" />
            <span>Tokens</span>
          </div>
          <p className="mt-1 text-sm font-semibold text-slate-100">
            {telemetry ? telemetry.tokenUsage.totalTokens : "—"}
          </p>
        </div>
      </div>

      {/* Sources Header */}
      <div className="flex items-center justify-between border-b border-white/10 pb-2">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-emerald-400" />
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-200">Sources</h3>
        </div>
        {telemetry && (
          <span className="rounded-full border border-white/10 bg-[#0e1320] px-2 py-0.5 text-[10px] font-medium text-slate-300">
            {telemetry.mode} · {telemetry.model}
          </span>
        )}
      </div>

      {/* Citation Cards List */}
      {citations.length === 0 ? (
        <div className="rounded-xl border border-dashed border-white/10 bg-[#0e1320]/60 px-3 py-6 text-center">
          <FileText className="mx-auto h-5 w-5 text-slate-500" />
          <p className="mt-2 text-xs font-medium text-slate-300">No source citations yet</p>
          <p className="mt-1 text-[11px] text-slate-500">
            Verified document chunks referenced in AI answers appear here.
          </p>
        </div>
      ) : (
        <ul className="space-y-2">
          {citations.map((citation) => {
            const isSelected =
              selectedCitation?.chunkId === citation.chunkId &&
              selectedCitation?.citationIndex === citation.citationIndex;

            return (
              <li key={`${citation.chunkId}-${citation.citationIndex}`}>
                <button
                  type="button"
                  onClick={() => onSelectCitation(isSelected ? null : citation)}
                  className={`w-full rounded-xl border p-3 text-left transition ${
                    isSelected
                      ? "border-indigo-400/50 bg-indigo-500/15"
                      : "border-white/8 bg-[#0e1320] hover:border-white/20"
                  }`}
                >
                  <div className="flex items-start gap-2.5">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-indigo-500/20 text-[11px] font-bold text-indigo-200 ring-1 ring-indigo-400/35">
                      {citation.citationIndex}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <p className="truncate text-xs font-semibold text-slate-100">
                          {citation.documentTitle}
                        </p>
                        <span className="shrink-0 text-[10px] font-medium text-slate-400">
                          Chunk #{citation.chunkIndex}
                        </span>
                      </div>
                      <p className="mt-0.5 truncate text-[11px] text-slate-400">
                        {citation.documentOriginalName}
                      </p>
                      <p className="mt-1.5 line-clamp-2 text-[11px] leading-relaxed text-slate-300">
                        {citation.excerpt}
                      </p>
                    </div>
                  </div>
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {/* Selected Source Chunk Detail Inspector */}
      {selectedCitation && (
        <div
          aria-label="Selected citation detail"
          className="rounded-xl border border-indigo-400/35 bg-[#0e1320] p-3.5"
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-xs font-semibold text-indigo-200">
                Source [{selectedCitation.citationIndex}] · {selectedCitation.documentTitle}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-400">
                {selectedCitation.documentOriginalName} · Chunk #{selectedCitation.chunkIndex}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onSelectCitation(null)}
              aria-label="Close citation detail"
              className="rounded-md p-1 text-slate-400 hover:bg-white/10 hover:text-slate-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <p className="mt-2.5 whitespace-pre-wrap rounded-lg border border-white/8 bg-[#0b0e17] p-2.5 text-[11px] leading-relaxed text-slate-200">
            {selectedCitation.excerpt}
          </p>

          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
            <span>
              Similarity:{" "}
              <strong className="text-slate-200">
                {(selectedCitation.similarity * 100).toFixed(0)}%
              </strong>
            </span>
            {onOpenDocument && (
              <button
                type="button"
                onClick={() => onOpenDocument(selectedCitation.documentId)}
                className="inline-flex items-center gap-1 rounded-lg border border-indigo-400/30 bg-indigo-500/15 px-2.5 py-1 text-[11px] font-medium text-indigo-200 transition hover:bg-indigo-500/25"
              >
                <BookOpen className="h-3 w-3" />
                Open in Source Library
              </button>
            )}
          </div>
        </div>
      )}
    </aside>
  );
}
