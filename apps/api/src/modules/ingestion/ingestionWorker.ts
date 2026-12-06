import type {
  IngestDocumentResponseData,
  IngestionQueueTelemetryDto,
  QueuedIngestionResponseData,
} from "@eka/shared";
import type { RequestAuthContext } from "../../middleware/requestContext.js";
import {
  ConflictError,
  DocumentExtractionError,
  EmbeddingError,
  NotFoundError,
  ServiceUnavailableError,
  TooManyRequestsError,
} from "../../shared/errors.js";
import { redactSensitiveText } from "../../shared/securityRedaction.js";
import type { DocumentRepository } from "../documents/document.repository.js";
import type { IngestionService } from "./ingestion.service.js";

export interface IngestionWorkerConfig {
  maxConcurrency: number;
  maxQueueSize: number;
  maxAttempts: number;
  retryDelayMs: number;
  staleJobTimeoutMs: number;
}

export interface IngestionWorkerDeps {
  ingestionService: Pick<IngestionService, "ingestDocument">;
  documentRepo: Pick<
    DocumentRepository,
    | "findAccessibleById"
    | "getLatestIngestionJob"
    | "createIngestionJob"
    | "markJobQueued"
    | "findRecoverableJobs"
  >;
  config: IngestionWorkerConfig;
}

interface QueuedTask {
  documentId: string;
  auth: RequestAuthContext;
  jobId: string;
  force: boolean;
  attempt: number;
  maxAttempts: number;
  promise: Promise<IngestDocumentResponseData>;
  resolve: (result: IngestDocumentResponseData) => void;
  reject: (err: unknown) => void;
}

export function isTransientIngestionError(error: unknown): boolean {
  if (
    error instanceof DocumentExtractionError ||
    error instanceof NotFoundError ||
    error instanceof ConflictError
  ) {
    return false;
  }
  if (error instanceof EmbeddingError || error instanceof ServiceUnavailableError) {
    return true;
  }
  if (error instanceof Error) {
    const msg = error.message.toLowerCase();
    return (
      msg.includes("timeout") ||
      msg.includes("timed out") ||
      msg.includes("econnrefused") ||
      msg.includes("econnreset") ||
      msg.includes("etimedout") ||
      msg.includes("connection terminated") ||
      msg.includes("deadlock detected")
    );
  }
  return false;
}

export function createIngestionWorker(deps: IngestionWorkerDeps) {
  const { ingestionService, documentRepo, config } = deps;
  const maxConcurrency = Math.max(1, config.maxConcurrency);
  const maxQueueSize = Math.max(1, config.maxQueueSize);
  const defaultMaxAttempts = Math.max(1, config.maxAttempts);
  const retryDelayMs = Math.max(0, config.retryDelayMs);

  let running = false;
  let stopping = false;
  let activeWorkers = 0;

  let enqueuedTotal = 0;
  let completedTotal = 0;
  let retriedTotal = 0;
  let failedTotal = 0;
  let rejectedBackpressureTotal = 0;
  let recoveredOnStartup = 0;
  let totalDurationMs = 0;

  const pendingQueue: QueuedTask[] = [];
  const inflightByDoc = new Map<string, QueuedTask>();
  const activeRunPromises = new Set<Promise<void>>();
  const retryTimers = new Set<ReturnType<typeof setTimeout>>();

  function scheduleTaskRetry(task: QueuedTask): void {
    if (stopping) {
      inflightByDoc.delete(task.documentId);
      failedTotal += 1;
      task.reject(new ServiceUnavailableError("Ingestion worker is shutting down"));
      return;
    }

    const delayMs = retryDelayMs * Math.max(1, task.attempt);
    retriedTotal += 1;
    const timer = setTimeout(() => {
      retryTimers.delete(timer);
      if (stopping) {
        inflightByDoc.delete(task.documentId);
        task.reject(new ServiceUnavailableError("Ingestion worker is shutting down"));
        return;
      }
      pendingQueue.push(task);
      pump();
    }, delayMs);
    retryTimers.add(timer);
  }

  async function executeTask(task: QueuedTask): Promise<void> {
    const startedAt = performance.now();
    task.attempt += 1;

    try {
      const result = await ingestionService.ingestDocument(task.auth, task.documentId, {
        force: task.force,
        existingJobId: task.jobId,
        shouldRequeueError: (error) =>
          !stopping && task.attempt < task.maxAttempts && isTransientIngestionError(error),
      });

      totalDurationMs += Math.round(performance.now() - startedAt);
      completedTotal += 1;
      inflightByDoc.delete(task.documentId);
      task.resolve(result);
    } catch (error) {
      if (!stopping && task.attempt < task.maxAttempts && isTransientIngestionError(error)) {
        scheduleTaskRetry(task);
        return;
      }

      totalDurationMs += Math.round(performance.now() - startedAt);
      failedTotal += 1;
      inflightByDoc.delete(task.documentId);
      task.reject(error);
    }
  }

  function pump(): void {
    if (stopping) {
      return;
    }

    while (activeWorkers < maxConcurrency && pendingQueue.length > 0) {
      const task = pendingQueue.shift();
      if (!task) {
        break;
      }

      activeWorkers += 1;
      const runPromise = executeTask(task).finally(() => {
        activeWorkers -= 1;
        activeRunPromises.delete(runPromise);
        pump();
      });
      activeRunPromises.add(runPromise);
    }
  }

  async function submitInternal(
    auth: RequestAuthContext,
    documentId: string,
    options: { force?: boolean | undefined; maxAttempts: number },
  ): Promise<{ task: QueuedTask; queuePosition: number }> {
    if (stopping) {
      throw new ServiceUnavailableError("Ingestion worker is shutting down");
    }

    const doc = await documentRepo.findAccessibleById(documentId, auth.organizationId, auth.userId);
    if (!doc) {
      throw new NotFoundError("Document not found");
    }

    const existingTask = inflightByDoc.get(documentId);
    if (existingTask) {
      const existingPos = pendingQueue.indexOf(existingTask);
      return {
        task: existingTask,
        queuePosition: existingPos >= 0 ? existingPos + 1 : 0,
      };
    }

    if (pendingQueue.length >= maxQueueSize) {
      rejectedBackpressureTotal += 1;
      throw new TooManyRequestsError("Ingestion queue is at capacity; please retry shortly");
    }

    const latestJob = await documentRepo.getLatestIngestionJob(doc.id, auth.organizationId);
    const raceTask = inflightByDoc.get(documentId);
    if (raceTask) {
      const existingPos = pendingQueue.indexOf(raceTask);
      return {
        task: raceTask,
        queuePosition: existingPos >= 0 ? existingPos + 1 : 0,
      };
    }

    if (latestJob?.status === "PROCESSING") {
      throw new ConflictError("Document ingestion is already in progress");
    }

    const job =
      latestJob?.status === "QUEUED"
        ? latestJob
        : await documentRepo.createIngestionJob(doc.id, auth.organizationId);

    if (latestJob?.status !== "QUEUED") {
      await documentRepo.markJobQueued(doc.id, auth.organizationId, job.id, null);
    }

    let resolveTask!: (res: IngestDocumentResponseData) => void;
    let rejectTask!: (err: unknown) => void;
    const promise = new Promise<IngestDocumentResponseData>((res, rej) => {
      resolveTask = res;
      rejectTask = rej;
    });
    // Avoid unhandled rejection warnings when callers fire-and-forget via enqueue()
    promise.catch(() => {});

    const task: QueuedTask = {
      documentId: doc.id,
      auth,
      jobId: job.id,
      force: Boolean(options.force),
      attempt: 0,
      maxAttempts: options.maxAttempts,
      promise,
      resolve: resolveTask,
      reject: rejectTask,
    };

    inflightByDoc.set(doc.id, task);
    pendingQueue.push(task);
    enqueuedTotal += 1;
    const queuePosition = pendingQueue.length;
    pump();

    return { task, queuePosition };
  }

  return {
    async start(): Promise<void> {
      stopping = false;
      running = true;

      try {
        const staleBefore = new Date(Date.now() - Math.max(1000, config.staleJobTimeoutMs));
        const recoverable = await documentRepo.findRecoverableJobs(staleBefore);

        for (const row of recoverable) {
          if (
            stopping ||
            pendingQueue.length >= maxQueueSize ||
            inflightByDoc.has(row.documentId)
          ) {
            break;
          }

          if (row.status === "PROCESSING") {
            await documentRepo.markJobQueued(
              row.documentId,
              row.organizationId,
              row.id,
              "Recovered after worker restart",
            );
          }

          const auth: RequestAuthContext = {
            userId: row.document.uploadedById,
            organizationId: row.organizationId,
            roles: ["MEMBER"],
          };

          await submitInternal(auth, row.documentId, {
            force: false,
            maxAttempts: defaultMaxAttempts,
          });
          recoveredOnStartup += 1;
        }
      } catch (err) {
        console.error(
          JSON.stringify({
            level: "error",
            message: redactSensitiveText(
              err instanceof Error ? err.message : "Failed to recover ingestion jobs on startup",
            ),
            timestamp: new Date().toISOString(),
          }),
        );
      }
    },

    async stop(): Promise<void> {
      stopping = true;
      running = false;

      for (const timer of retryTimers) {
        clearTimeout(timer);
      }
      retryTimers.clear();

      while (pendingQueue.length > 0) {
        const pending = pendingQueue.shift();
        if (pending) {
          inflightByDoc.delete(pending.documentId);
          pending.reject(new ServiceUnavailableError("Ingestion worker stopped before processing"));
        }
      }

      if (activeRunPromises.size > 0) {
        await Promise.allSettled(Array.from(activeRunPromises));
      }
    },

    async enqueue(
      auth: RequestAuthContext,
      documentId: string,
      options?: { force?: boolean | undefined },
    ): Promise<QueuedIngestionResponseData> {
      running = true;
      const { task, queuePosition } = await submitInternal(auth, documentId, {
        force: options?.force,
        maxAttempts: defaultMaxAttempts,
      });

      return {
        documentId: task.documentId,
        jobId: task.jobId,
        status: activeWorkers > 0 && queuePosition === 0 ? "PROCESSING" : "PENDING",
        queued: true,
        queuePosition,
      };
    },

    async runAndWait(
      auth: RequestAuthContext,
      documentId: string,
      options?: { force?: boolean | undefined; retryTransient?: boolean | undefined },
    ): Promise<IngestDocumentResponseData> {
      running = true;
      const { task } = await submitInternal(auth, documentId, {
        force: options?.force,
        maxAttempts: options?.retryTransient ? defaultMaxAttempts : 1,
      });
      return task.promise;
    },

    getTelemetry(): IngestionQueueTelemetryDto {
      const totalFinished = completedTotal + failedTotal;
      return {
        running,
        activeWorkers,
        maxConcurrency,
        queuedCount: pendingQueue.length,
        maxQueueSize,
        enqueuedTotal,
        completedTotal,
        retriedTotal,
        failedTotal,
        rejectedBackpressureTotal,
        recoveredOnStartup,
        averageDurationMs: totalFinished > 0 ? Math.round(totalDurationMs / totalFinished) : 0,
      };
    },
  };
}

export type IngestionWorker = ReturnType<typeof createIngestionWorker>;
