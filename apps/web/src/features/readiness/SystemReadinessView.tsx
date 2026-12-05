import { Cpu, Database, RefreshCw, Server } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { StatusPill } from "../../components/StatusPill";
import { fetchSystemStatus, type SystemStatusSnapshot } from "../../services/healthApi";

export function SystemReadinessView() {
  const [snapshot, setSnapshot] = useState<SystemStatusSnapshot | null>(null);
  const [loading, setLoading] = useState(true);

  const refreshStatus = useCallback(async () => {
    setLoading(true);
    const result = await fetchSystemStatus();
    setSnapshot(result);
    setLoading(false);
  }, []);

  useEffect(() => {
    let active = true;
    void fetchSystemStatus().then((result) => {
      if (active) {
        setSnapshot(result);
        setLoading(false);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const health = snapshot?.health?.data;
  const readiness = snapshot?.readiness?.data;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-100">System Diagnostics</h2>
          <p className="text-xs text-slate-400">
            Live verification of the Express API, PostgreSQL + pgvector, and local Ollama models.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void refreshStatus()}
          disabled={loading}
          className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-[#171d30] px-3.5 py-2 text-xs font-semibold text-slate-200 transition hover:border-indigo-400/40 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          {loading ? "Checking..." : "Refresh status"}
        </button>
      </div>

      {snapshot?.error && (
        <div
          role="alert"
          className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200"
        >
          <strong>API unreachable:</strong> {snapshot.error}
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-3">
        <article className="rounded-2xl border border-white/10 bg-[#121726] p-5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <Server className="h-4 w-4 text-indigo-300" />
              <h3 className="text-sm font-semibold text-slate-100">API Liveness</h3>
            </div>
            <StatusPill status={health ? "UP" : "DOWN"} />
          </div>
          {health ? (
            <dl className="mt-4 space-y-2.5 text-xs">
              <div className="flex justify-between border-t border-white/8 pt-2">
                <dt className="text-slate-400">Service</dt>
                <dd className="font-medium text-slate-100">{health.service}</dd>
              </div>
              <div className="flex justify-between border-t border-white/8 pt-2">
                <dt className="text-slate-400">Environment</dt>
                <dd className="font-medium text-slate-100">{health.environment}</dd>
              </div>
              <div className="flex justify-between border-t border-white/8 pt-2">
                <dt className="text-slate-400">Uptime</dt>
                <dd className="font-medium text-slate-100">{health.uptimeSeconds}s</dd>
              </div>
            </dl>
          ) : (
            <p className="mt-4 text-xs text-slate-400">Waiting for `/api/health` response.</p>
          )}
        </article>

        <article className="rounded-2xl border border-white/10 bg-[#121726] p-5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <Database className="h-4 w-4 text-indigo-300" />
              <h3 className="text-sm font-semibold text-slate-100">PostgreSQL + pgvector</h3>
            </div>
            <StatusPill status={readiness?.checks.database.status === "up" ? "UP" : "DOWN"} />
          </div>
          {readiness?.checks.database ? (
            <dl className="mt-4 space-y-2.5 text-xs">
              <div className="flex justify-between border-t border-white/8 pt-2">
                <dt className="text-slate-400">Latency</dt>
                <dd className="font-medium text-slate-100">
                  {readiness.checks.database.latencyMs} ms
                </dd>
              </div>
              <div className="flex justify-between border-t border-white/8 pt-2">
                <dt className="text-slate-400">pgvector</dt>
                <dd className="font-medium text-slate-100">
                  {String(readiness.checks.database.details?.pgvectorVersion ?? "Not detected")}
                </dd>
              </div>
              {readiness.checks.database.error && (
                <div className="border-t border-white/8 pt-2 text-rose-300">
                  {readiness.checks.database.error}
                </div>
              )}
            </dl>
          ) : (
            <p className="mt-4 text-xs text-slate-400">Waiting for `/api/ready` response.</p>
          )}
        </article>

        <article className="rounded-2xl border border-white/10 bg-[#121726] p-5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <Cpu className="h-4 w-4 text-indigo-300" />
              <h3 className="text-sm font-semibold text-slate-100">Ollama Runtime</h3>
            </div>
            <StatusPill status={readiness?.checks.ollama.status === "up" ? "UP" : "DOWN"} />
          </div>
          {readiness?.checks.ollama ? (
            <dl className="mt-4 space-y-2.5 text-xs">
              <div className="flex justify-between border-t border-white/8 pt-2">
                <dt className="text-slate-400">Latency</dt>
                <dd className="font-medium text-slate-100">
                  {readiness.checks.ollama.latencyMs} ms
                </dd>
              </div>
              <div className="flex justify-between border-t border-white/8 pt-2">
                <dt className="text-slate-400">Embed Model</dt>
                <dd className="font-medium text-slate-100">
                  {String(readiness.checks.ollama.details?.embedModel ?? "Not configured")}
                </dd>
              </div>
              <div className="flex justify-between border-t border-white/8 pt-2">
                <dt className="text-slate-400">Chat Model</dt>
                <dd className="font-medium text-slate-100">
                  {String(readiness.checks.ollama.details?.chatModel ?? "Not configured")}
                </dd>
              </div>
              {readiness.checks.ollama.error && (
                <div className="border-t border-white/8 pt-2 text-rose-300">
                  {readiness.checks.ollama.error}
                </div>
              )}
            </dl>
          ) : (
            <p className="mt-4 text-xs text-slate-400">Waiting for `/api/ready` response.</p>
          )}
        </article>
      </div>
    </div>
  );
}
