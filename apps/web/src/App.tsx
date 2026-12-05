import { useCallback, useEffect, useState } from "react";
import "./App.css";
import { fetchSystemStatus, type SystemStatusSnapshot } from "./services/healthApi";

function StatusBadge({ ok, label }: { ok: boolean; label: string }) {
  return <span className={`badge ${ok ? "badge-ok" : "badge-down"}`}>{label}</span>;
}

export function App() {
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
    <main className="dashboard">
      <header className="dashboard-header">
        <div>
          <p className="eyebrow">Phase 1 · Project Foundation</p>
          <h1>Enterprise Knowledge Assistant</h1>
          <p className="subtitle">
            Local-first RAG workspace powered by Express, PostgreSQL + pgvector, and Ollama.
          </p>
        </div>
        <button className="refresh-btn" onClick={() => void refreshStatus()} disabled={loading}>
          {loading ? "Checking..." : "Refresh status"}
        </button>
      </header>

      {snapshot?.error && (
        <section className="alert-error" role="alert">
          <strong>API unreachable:</strong> {snapshot.error}
        </section>
      )}

      <section className="cards-grid">
        <article className="card">
          <div className="card-header">
            <h2>API Liveness</h2>
            <StatusBadge ok={Boolean(health)} label={health ? "Online" : "Offline"} />
          </div>
          {health ? (
            <dl className="meta-list">
              <div>
                <dt>Service</dt>
                <dd>{health.service}</dd>
              </div>
              <div>
                <dt>Environment</dt>
                <dd>{health.environment}</dd>
              </div>
              <div>
                <dt>Uptime</dt>
                <dd>{health.uptimeSeconds}s</dd>
              </div>
            </dl>
          ) : (
            <p className="muted">Waiting for `/api/health` response.</p>
          )}
        </article>

        <article className="card">
          <div className="card-header">
            <h2>PostgreSQL + pgvector</h2>
            <StatusBadge
              ok={readiness?.checks.database.status === "up"}
              label={readiness?.checks.database.status === "up" ? "Connected" : "Unavailable"}
            />
          </div>
          {readiness?.checks.database ? (
            <dl className="meta-list">
              <div>
                <dt>Latency</dt>
                <dd>{readiness.checks.database.latencyMs} ms</dd>
              </div>
              <div>
                <dt>pgvector</dt>
                <dd>
                  {String(readiness.checks.database.details?.pgvectorVersion ?? "Not detected")}
                </dd>
              </div>
              {readiness.checks.database.error && (
                <div>
                  <dt>Error</dt>
                  <dd className="error-text">{readiness.checks.database.error}</dd>
                </div>
              )}
            </dl>
          ) : (
            <p className="muted">Waiting for `/api/ready` response.</p>
          )}
        </article>

        <article className="card">
          <div className="card-header">
            <h2>Ollama Runtime</h2>
            <StatusBadge
              ok={readiness?.checks.ollama.status === "up"}
              label={readiness?.checks.ollama.status === "up" ? "Ready" : "Unavailable"}
            />
          </div>
          {readiness?.checks.ollama ? (
            <dl className="meta-list">
              <div>
                <dt>Latency</dt>
                <dd>{readiness.checks.ollama.latencyMs} ms</dd>
              </div>
              <div>
                <dt>Embed Model</dt>
                <dd>{String(readiness.checks.ollama.details?.embedModel ?? "Not configured")}</dd>
              </div>
              <div>
                <dt>Chat Model</dt>
                <dd>{String(readiness.checks.ollama.details?.chatModel ?? "Not configured")}</dd>
              </div>
              {readiness.checks.ollama.error && (
                <div>
                  <dt>Error</dt>
                  <dd className="error-text">{readiness.checks.ollama.error}</dd>
                </div>
              )}
            </dl>
          ) : (
            <p className="muted">Waiting for `/api/ready` response.</p>
          )}
        </article>
      </section>
    </main>
  );
}

export default App;
