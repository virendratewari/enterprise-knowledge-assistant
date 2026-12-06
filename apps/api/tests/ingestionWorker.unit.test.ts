import type { IngestDocumentResponseData } from "@eka/shared";
import { describe, expect, it, vi } from "vitest";
import type { RequestAuthContext } from "../src/middleware/requestContext.js";
import { createIngestionWorker } from "../src/modules/ingestion/ingestionWorker.js";
import {
  DocumentExtractionError,
  EmbeddingError,
  TooManyRequestsError,
} from "../src/shared/errors.js";

const AUTH: RequestAuthContext = {
  userId: "11111111-1111-4111-8111-111111111111",
  organizationId: "22222222-2222-4222-8222-222222222222",
  roles: ["ADMIN"],
};

function createDocRepoStub() {
  const jobs = new Map<
    string,
    {
      id: string;
      documentId: string;
      organizationId: string;
      status: "QUEUED" | "PROCESSING" | "COMPLETED" | "FAILED";
    }
  >();
  let seq = 0;

  return {
    jobs,
    findAccessibleById: vi.fn(async (id: string, organizationId: string) => ({
      id,
      organizationId,
      uploadedById: AUTH.userId,
      title: `Doc ${id}`,
      originalName: `${id}.txt`,
      mimeType: "text/plain",
      sizeBytes: 100,
      contentHash: `hash-${id}`,
      storageKey: `key-${id}`,
      status: "PENDING" as const,
      isRestricted: false,
      errorMessage: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    })),
    getLatestIngestionJob: vi.fn(async (documentId: string) => {
      for (const job of jobs.values()) {
        if (job.documentId === documentId) {
          return {
            ...job,
            attempts: 0,
            errorMessage: null,
            startedAt: null,
            completedAt: null,
            createdAt: new Date(),
            updatedAt: new Date(),
          };
        }
      }
      return null;
    }),
    createIngestionJob: vi.fn(async (documentId: string, organizationId: string) => {
      seq += 1;
      const job = {
        id: `job-${seq}`,
        documentId,
        organizationId,
        status: "QUEUED" as const,
      };
      jobs.set(job.id, job);
      return {
        ...job,
        attempts: 0,
        errorMessage: null,
        startedAt: null,
        completedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
    }),
    markJobQueued: vi.fn(async (_docId: string, _orgId: string, jobId: string) => {
      const existing = jobs.get(jobId);
      if (existing) {
        existing.status = "QUEUED";
      }
    }),
    findRecoverableJobs: vi.fn(async () => []),
  };
}

describe("createIngestionWorker unit tests", () => {
  it("enforces bounded worker concurrency and tracks telemetry counters", async () => {
    const repo = createDocRepoStub();
    let inFlight = 0;
    let peakConcurrency = 0;
    let releaseFirstWave!: () => void;
    const firstWaveGate = new Promise<void>((resolve) => {
      releaseFirstWave = resolve;
    });

    const worker = createIngestionWorker({
      documentRepo: repo,
      ingestionService: {
        ingestDocument: vi.fn(async (_auth, docId) => {
          inFlight += 1;
          peakConcurrency = Math.max(peakConcurrency, inFlight);
          if (docId === "doc-1" || docId === "doc-2") {
            await firstWaveGate;
          }
          inFlight -= 1;
          return {
            documentId: docId,
            jobId: `job-${docId}`,
            status: "READY",
            chunkCount: 2,
            embeddedChunkCount: 2,
            skipped: false,
            errorMessage: null,
          } satisfies IngestDocumentResponseData;
        }),
      },
      config: {
        maxConcurrency: 2,
        maxQueueSize: 10,
        maxAttempts: 2,
        retryDelayMs: 10,
        staleJobTimeoutMs: 60_000,
      },
    });

    const p1 = worker.runAndWait(AUTH, "doc-1");
    const p2 = worker.runAndWait(AUTH, "doc-2");
    const p3 = worker.runAndWait(AUTH, "doc-3");

    await new Promise((r) => setTimeout(r, 25));
    const midTelemetry = worker.getTelemetry();
    expect(midTelemetry.activeWorkers).toBe(2);
    expect(midTelemetry.queuedCount).toBe(1);

    releaseFirstWave();
    await Promise.all([p1, p2, p3]);

    expect(peakConcurrency).toBe(2);
    const endTelemetry = worker.getTelemetry();
    expect(endTelemetry.activeWorkers).toBe(0);
    expect(endTelemetry.queuedCount).toBe(0);
    expect(endTelemetry.completedTotal).toBe(3);
    expect(endTelemetry.enqueuedTotal).toBe(3);

    await worker.stop();
  });

  it("applies backpressure (TooManyRequestsError) when queue capacity is saturated and deduplicates identical documents", async () => {
    const repo = createDocRepoStub();
    let releaseWork!: () => void;
    const workGate = new Promise<void>((resolve) => {
      releaseWork = resolve;
    });

    const worker = createIngestionWorker({
      documentRepo: repo,
      ingestionService: {
        ingestDocument: vi.fn(async (_auth, docId) => {
          await workGate;
          return {
            documentId: docId,
            jobId: "j",
            status: "READY",
            chunkCount: 1,
            embeddedChunkCount: 1,
            skipped: false,
            errorMessage: null,
          };
        }),
      },
      config: {
        maxConcurrency: 1,
        maxQueueSize: 1,
        maxAttempts: 1,
        retryDelayMs: 10,
        staleJobTimeoutMs: 60_000,
      },
    });

    // doc-active immediately starts on worker #1; pending queue now has 0 items
    const activePromise = worker.runAndWait(AUTH, "doc-active");
    await new Promise((r) => setTimeout(r, 15));

    // doc-queued-1 occupies the single pending queue slot (maxQueueSize = 1)
    const queuedRes = await worker.enqueue(AUTH, "doc-queued-1");
    expect(queuedRes.queued).toBe(true);

    // Duplicate enqueue for already-queued doc-queued-1 deduplicates cleanly
    const dupRes = await worker.enqueue(AUTH, "doc-queued-1");
    expect(dupRes.jobId).toBe(queuedRes.jobId);

    // Third distinct doc overflows maxQueueSize and triggers backpressure
    await expect(worker.enqueue(AUTH, "doc-overflow")).rejects.toBeInstanceOf(TooManyRequestsError);
    expect(worker.getTelemetry().rejectedBackpressureTotal).toBe(1);

    releaseWork();
    await activePromise;
    await worker.stop();
  });

  it("automatically retries transient EmbeddingError failures while failing immediately on deterministic extraction errors", async () => {
    const repo = createDocRepoStub();
    let transientCalls = 0;

    const worker = createIngestionWorker({
      documentRepo: repo,
      ingestionService: {
        ingestDocument: vi.fn(async (_auth, docId, options) => {
          if (docId === "doc-perm") {
            const err = new DocumentExtractionError("Corrupt PDF structure");
            expect(options?.shouldRequeueError?.(err)).toBe(false);
            throw err;
          }

          transientCalls += 1;
          if (transientCalls === 1) {
            const err = new EmbeddingError("Ollama temporary 503");
            expect(options?.shouldRequeueError?.(err)).toBe(true);
            throw err;
          }

          return {
            documentId: docId,
            jobId: "j-ok",
            status: "READY",
            chunkCount: 4,
            embeddedChunkCount: 4,
            skipped: false,
            errorMessage: null,
          };
        }),
      },
      config: {
        maxConcurrency: 1,
        maxQueueSize: 10,
        maxAttempts: 3,
        retryDelayMs: 15,
        staleJobTimeoutMs: 60_000,
      },
    });

    const recovered = await worker.runAndWait(AUTH, "doc-transient", { retryTransient: true });
    expect(recovered.status).toBe("READY");
    expect(transientCalls).toBe(2);
    expect(worker.getTelemetry().retriedTotal).toBe(1);

    await expect(
      worker.runAndWait(AUTH, "doc-perm", { retryTransient: true }),
    ).rejects.toBeInstanceOf(DocumentExtractionError);
    expect(worker.getTelemetry().failedTotal).toBe(1);

    await worker.stop();
  });

  it("recovers queued and stale PROCESSING jobs during startup()", async () => {
    const repo = createDocRepoStub();
    repo.jobs.set("job-stale", {
      id: "job-stale",
      documentId: "doc-stale",
      organizationId: AUTH.organizationId,
      status: "PROCESSING",
    });
    repo.findRecoverableJobs.mockResolvedValueOnce([
      {
        id: "job-stale",
        documentId: "doc-stale",
        organizationId: AUTH.organizationId,
        status: "PROCESSING",
        document: { uploadedById: AUTH.userId },
      },
    ]);

    const worker = createIngestionWorker({
      documentRepo: repo,
      ingestionService: {
        ingestDocument: vi.fn(async (_auth, docId) => ({
          documentId: docId,
          jobId: "job-stale",
          status: "READY",
          chunkCount: 3,
          embeddedChunkCount: 3,
          skipped: false,
          errorMessage: null,
        })),
      },
      config: {
        maxConcurrency: 1,
        maxQueueSize: 10,
        maxAttempts: 2,
        retryDelayMs: 10,
        staleJobTimeoutMs: 5_000,
      },
    });

    await worker.start();
    await new Promise((r) => setTimeout(r, 30));

    expect(repo.markJobQueued).toHaveBeenCalledWith(
      "doc-stale",
      AUTH.organizationId,
      "job-stale",
      "Recovered after worker restart",
    );
    const telemetry = worker.getTelemetry();
    expect(telemetry.recoveredOnStartup).toBe(1);
    expect(telemetry.completedTotal).toBe(1);

    await worker.stop();
  });
});
