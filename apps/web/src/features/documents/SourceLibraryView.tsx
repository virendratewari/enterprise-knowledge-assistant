import type {
  DocumentStatusResponseData,
  DocumentStatusType,
  DocumentSummaryDto,
} from "@eka/shared";
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  Clock,
  FileText,
  Lock,
  RefreshCw,
  Search,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { StatusPill } from "../../components/StatusPill";
import type { ClientAuthSession } from "../../services/authApi";
import {
  deleteDocument,
  getDocumentStatus,
  ingestDocument,
  listDocuments,
  uploadDocument,
} from "../../services/documentsApi";
import { DocumentDetailsDrawer } from "./DocumentDetailsDrawer";
import { UploadDropzoneCard, type UploadSubmission } from "./UploadDropzoneCard";

interface SourceLibraryViewProps {
  auth: ClientAuthSession | null;
  isAdmin?: boolean;
  canWrite?: boolean;
  initialSelectedDocumentId?: string | null;
}

type StatusFilter = "ALL" | DocumentStatusType;

function getFileTypeBadge(
  mimeType: string,
  originalName: string,
): { label: string; color: string } {
  const lower = originalName.toLowerCase();
  if (mimeType === "application/pdf" || lower.endsWith(".pdf")) {
    return { label: "PDF", color: "bg-rose-500/15 text-rose-300 border-rose-500/30" };
  }
  if (lower.endsWith(".docx") || mimeType.includes("wordprocessingml")) {
    return { label: "DOCX", color: "bg-sky-500/15 text-sky-300 border-sky-500/30" };
  }
  return { label: "TXT", color: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30" };
}

export function SourceLibraryView({
  auth,
  isAdmin = false,
  canWrite = true,
  initialSelectedDocumentId = null,
}: SourceLibraryViewProps) {
  const [documents, setDocuments] = useState<DocumentSummaryDto[]>([]);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [bannerMessage, setBannerMessage] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("ALL");

  const [selectedId, setSelectedId] = useState<string | null>(() => initialSelectedDocumentId);
  const [statusDetail, setStatusDetail] = useState<DocumentStatusResponseData | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(false);

  const fetchDocuments = useCallback(async (targetAuth: ClientAuthSession) => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const items = await listDocuments(targetAuth);
      setDocuments(items);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to load documents");
    } finally {
      setLoading(false);
    }
  }, []);

  const loadSelectedStatus = useCallback(
    async (targetAuth: ClientAuthSession, documentId: string) => {
      setLoadingStatus(true);
      try {
        const detail = await getDocumentStatus(targetAuth, documentId);
        setStatusDetail(detail);
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : "Failed to load status");
      } finally {
        setLoadingStatus(false);
      }
    },
    [],
  );

  // Load documents when active org/user context changes
  useEffect(() => {
    if (!auth) {
      return;
    }
    let active = true;
    const controller = new AbortController();

    void listDocuments(auth, controller.signal)
      .then((items) => {
        if (active) {
          setDocuments(items);
          setErrorMessage(null);
          setLoading(false);
          if (initialSelectedDocumentId) {
            void getDocumentStatus(auth, initialSelectedDocumentId, controller.signal)
              .then((detail) => {
                if (active) {
                  setStatusDetail(detail);
                }
              })
              .catch(() => {
                // Ignore status fetch failure when jumping from citation
              });
          }
        }
      })
      .catch((err) => {
        if (active && !(err instanceof DOMException && err.name === "AbortError")) {
          setErrorMessage(err instanceof Error ? err.message : "Failed to load documents");
          setLoading(false);
        }
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [auth, initialSelectedDocumentId]);

  // Poll status automatically while any document is PENDING or PROCESSING
  const hasInFlightDocs = useMemo(
    () => documents.some((doc) => doc.status === "PENDING" || doc.status === "PROCESSING"),
    [documents],
  );

  useEffect(() => {
    if (!auth || !hasInFlightDocs) {
      return;
    }
    let active = true;
    const timer = window.setInterval(() => {
      void listDocuments(auth)
        .then((items) => {
          if (active) {
            setDocuments(items);
          }
        })
        .catch(() => {
          // Transient polling errors are surfaced on manual refresh
        });

      if (selectedId) {
        void getDocumentStatus(auth, selectedId)
          .then((detail) => {
            if (active) {
              setStatusDetail(detail);
            }
          })
          .catch(() => {
            // Ignore transient poll error
          });
      }
    }, 2000);

    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [auth, hasInFlightDocs, selectedId]);

  const selectedDocument = useMemo(
    () => documents.find((doc) => doc.id === selectedId) ?? null,
    [documents, selectedId],
  );

  const stats = useMemo(() => {
    let ready = 0;
    let inProgress = 0;
    let failed = 0;
    for (const doc of documents) {
      if (doc.status === "READY") {
        ready += 1;
      } else if (doc.status === "FAILED") {
        failed += 1;
      } else {
        inProgress += 1;
      }
    }
    return { total: documents.length, ready, inProgress, failed };
  }, [documents]);

  const filteredDocuments = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return documents.filter((doc) => {
      if (statusFilter !== "ALL" && doc.status !== statusFilter) {
        return false;
      }
      if (!query) {
        return true;
      }
      return (
        doc.title.toLowerCase().includes(query) ||
        doc.originalName.toLowerCase().includes(query) ||
        doc.mimeType.toLowerCase().includes(query)
      );
    });
  }, [documents, searchQuery, statusFilter]);

  async function handleSelectDocument(docId: string) {
    setSelectedId(docId);
    setStatusDetail(null);
    if (auth) {
      await loadSelectedStatus(auth, docId);
    }
  }

  async function handleUpload(submission: UploadSubmission) {
    if (!auth) {
      return;
    }
    setUploading(true);
    setErrorMessage(null);
    setBannerMessage(null);
    try {
      const uploaded = await uploadDocument(auth, submission);
      const documentId = uploaded.document.id;
      setSelectedId(documentId);
      setBannerMessage(
        `Uploaded "${uploaded.document.title}". Running extraction and embeddings...`,
      );
      await fetchDocuments(auth);

      try {
        const ingested = await ingestDocument(auth, documentId, false);
        setBannerMessage(
          `Indexed "${uploaded.document.title}" (${ingested.chunkCount} chunks, ${ingested.embeddedChunkCount} embeddings).`,
        );
      } catch (ingestErr) {
        setErrorMessage(
          ingestErr instanceof Error ? ingestErr.message : "Document ingestion failed",
        );
      }

      await Promise.all([fetchDocuments(auth), loadSelectedStatus(auth, documentId)]);
    } finally {
      setUploading(false);
    }
  }

  async function handleReingest(documentId: string, force: boolean) {
    if (!auth) {
      return;
    }
    setBusyAction(true);
    setErrorMessage(null);
    setBannerMessage(null);
    try {
      const res = await ingestDocument(auth, documentId, force);
      setBannerMessage(
        res.skipped
          ? `Document already indexed (${res.chunkCount} chunks).`
          : `Indexed ${res.chunkCount} chunks (${res.embeddedChunkCount} embeddings).`,
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Ingestion failed");
    } finally {
      await Promise.all([fetchDocuments(auth), loadSelectedStatus(auth, documentId)]);
      setBusyAction(false);
    }
  }

  async function handleDelete(documentId: string) {
    if (!auth) {
      return;
    }
    setBusyAction(true);
    setErrorMessage(null);
    setBannerMessage(null);
    try {
      await deleteDocument(auth, documentId);
      if (selectedId === documentId) {
        setSelectedId(null);
        setStatusDetail(null);
      }
      setBannerMessage("Document and associated chunks removed.");
      await fetchDocuments(auth);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to delete document");
    } finally {
      setBusyAction(false);
    }
  }

  if (!auth) {
    return (
      <div className="rounded-2xl border border-white/10 bg-[#121726] p-8 text-center text-sm text-slate-300">
        Loading workspace membership context...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* KPI Metric Cards */}
      <section className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
        <article className="rounded-2xl border border-white/10 bg-[#121726] p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Total Sources</span>
            <BookOpen className="h-4 w-4 text-indigo-300" />
          </div>
          <p className="mt-2 text-2xl font-semibold text-slate-100">{stats.total}</p>
        </article>

        <article className="rounded-2xl border border-white/10 bg-[#121726] p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Ready &amp; Embedded</span>
            <CheckCircle2 className="h-4 w-4 text-emerald-400" />
          </div>
          <p className="mt-2 text-2xl font-semibold text-emerald-300">{stats.ready}</p>
        </article>

        <article className="rounded-2xl border border-white/10 bg-[#121726] p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Pending / Processing</span>
            <Clock className="h-4 w-4 text-amber-400" />
          </div>
          <p className="mt-2 text-2xl font-semibold text-amber-300">{stats.inProgress}</p>
        </article>

        <article className="rounded-2xl border border-white/10 bg-[#121726] p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Failed</span>
            <AlertCircle className="h-4 w-4 text-rose-400" />
          </div>
          <p className="mt-2 text-2xl font-semibold text-rose-300">{stats.failed}</p>
        </article>
      </section>

      {/* Upload Dropzone */}
      {canWrite ? (
        <UploadDropzoneCard onUpload={handleUpload} uploading={uploading} />
      ) : (
        <div
          role="note"
          className="flex items-center gap-2.5 rounded-2xl border border-amber-500/25 bg-amber-500/10 px-4 py-3 text-xs text-amber-200"
        >
          <Lock className="h-4 w-4 shrink-0 text-amber-300" />
          <span>
            You have read-only <strong className="font-semibold">VIEWER</strong> access in this
            organization. Uploading, re-indexing, and deleting documents require{" "}
            <strong className="font-semibold">MEMBER</strong> or{" "}
            <strong className="font-semibold">ADMIN</strong> role.
          </span>
        </div>
      )}

      {bannerMessage && (
        <div
          role="status"
          className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-200"
        >
          {bannerMessage}
        </div>
      )}

      {errorMessage && (
        <div
          role="alert"
          className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200"
        >
          {errorMessage}
        </div>
      )}

      {/* Search, Filter & Document Library Split Layout */}
      <div className={`grid gap-5 ${selectedDocument ? "xl:grid-cols-[1.45fr_1fr]" : ""}`}>
        <section className="min-w-0 rounded-2xl border border-white/10 bg-[#121726] p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-4">
            <div className="relative w-full min-w-0 flex-1 sm:min-w-[220px]">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-500" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search source library..."
                aria-label="Search source library"
                className="w-full rounded-xl border border-white/10 bg-[#0d111c] py-2 pr-3 pl-9 text-xs text-slate-100 placeholder:text-slate-500 focus:border-indigo-400 focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {(["ALL", "READY", "PENDING", "PROCESSING", "FAILED"] as const).map((filter) => (
                <button
                  key={filter}
                  type="button"
                  onClick={() => setStatusFilter(filter)}
                  className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${
                    statusFilter === filter
                      ? "bg-indigo-500/20 text-indigo-200 ring-1 ring-indigo-400/40"
                      : "bg-[#171d30] text-slate-400 hover:text-slate-200"
                  }`}
                >
                  {filter === "ALL" ? "All" : filter.charAt(0) + filter.slice(1).toLowerCase()}
                </button>
              ))}

              <button
                type="button"
                onClick={() => void fetchDocuments(auth)}
                disabled={loading}
                aria-label="Refresh document library"
                className="ml-1 inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#171d30] px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:border-indigo-400/40 disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
                Refresh
              </button>
            </div>
          </div>

          {loading && documents.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-400">
              Loading organization documents...
            </div>
          ) : filteredDocuments.length === 0 ? (
            <div className="py-12 text-center">
              <FileText className="mx-auto h-8 w-8 text-slate-600" />
              <p className="mt-2 text-sm font-medium text-slate-300">
                {documents.length === 0
                  ? "No documents uploaded yet"
                  : "No documents match your filter"}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {documents.length === 0
                  ? "Upload a PDF, DOCX, or TXT document above to start building your knowledge base."
                  : "Try clearing the search query or selecting All statuses."}
              </p>
            </div>
          ) : (
            <ul className="mt-4 divide-y divide-white/8">
              {filteredDocuments.map((doc) => {
                const badge = getFileTypeBadge(doc.mimeType, doc.originalName);
                const isSelected = doc.id === selectedId;
                return (
                  <li
                    key={doc.id}
                    className={`flex flex-wrap items-center justify-between gap-3 rounded-xl px-3 py-3 transition ${
                      isSelected ? "bg-indigo-500/12 ring-1 ring-indigo-400/35" : "hover:bg-white/4"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => void handleSelectDocument(doc.id)}
                      className="flex min-w-0 flex-1 items-center gap-3 text-left"
                    >
                      <span
                        className={`inline-flex h-9 w-11 shrink-0 items-center justify-center rounded-lg border text-[11px] font-bold ${badge.color}`}
                      >
                        {badge.label}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-sm font-medium text-slate-100">
                            {doc.title}
                          </span>
                          {doc.isRestricted && (
                            <Lock
                              className="h-3.5 w-3.5 shrink-0 text-amber-300"
                              aria-label="Restricted document"
                            />
                          )}
                        </div>
                        <p className="truncate text-xs text-slate-400">
                          {doc.originalName} · {(doc.sizeBytes / 1024).toFixed(1)} KB
                        </p>
                        {doc.errorMessage && (
                          <p className="mt-0.5 truncate text-xs text-rose-300">
                            {doc.errorMessage}
                          </p>
                        )}
                      </div>
                    </button>

                    <div className="flex items-center gap-2.5">
                      <StatusPill status={doc.status} />
                      <button
                        type="button"
                        onClick={() => void handleSelectDocument(doc.id)}
                        className="rounded-lg border border-white/10 bg-[#171d30] px-2.5 py-1 text-xs font-medium text-slate-300 hover:border-indigo-400/40 hover:text-white"
                      >
                        Details
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {selectedDocument && (
          <DocumentDetailsDrawer
            auth={auth}
            isAdmin={isAdmin}
            canWrite={canWrite}
            document={selectedDocument}
            statusDetail={statusDetail}
            loadingStatus={loadingStatus}
            busyAction={busyAction}
            onClose={() => {
              setSelectedId(null);
              setStatusDetail(null);
            }}
            onRefreshStatus={(id) => loadSelectedStatus(auth, id)}
            onReingest={handleReingest}
            onDelete={handleDelete}
          />
        )}
      </div>
    </div>
  );
}
