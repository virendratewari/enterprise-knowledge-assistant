import type { IngestDocumentResponseData } from "@eka/shared";
import type { Prisma } from "../../generated/prisma/client.js";
import type { FileStorage } from "../../infrastructure/storage/fileStorage.js";
import type { RequestAuthContext } from "../../middleware/requestContext.js";
import { ConflictError, DocumentExtractionError, NotFoundError } from "../../shared/errors.js";
import type { DocumentRepository } from "../documents/document.repository.js";
import type { EmbeddingProvider } from "../embeddings/embedding.service.js";
import type { ChunkVectorRepository } from "../retrieval/chunkVector.repository.js";
import { chunkText } from "./textChunker.js";
import type { DocumentTextExtractor } from "./textExtractor.js";

export interface IngestionServiceConfig {
  chunkSize: number;
  chunkOverlap: number;
  embedBatchSize: number;
}

export interface IngestionServiceDeps {
  documentRepo: DocumentRepository;
  chunkVectorRepo: ChunkVectorRepository;
  fileStorage: FileStorage;
  textExtractor: DocumentTextExtractor;
  embeddingProvider: EmbeddingProvider;
  config: IngestionServiceConfig;
}

export interface IngestDocumentOptions {
  force?: boolean | undefined;
  existingJobId?: string | undefined;
  shouldRequeueError?: ((error: unknown) => boolean) | undefined;
}

export function createIngestionService(deps: IngestionServiceDeps) {
  const { documentRepo, chunkVectorRepo, fileStorage, textExtractor, embeddingProvider, config } =
    deps;

  return {
    async ingestDocument(
      auth: RequestAuthContext,
      documentId: string,
      options?: IngestDocumentOptions,
    ): Promise<IngestDocumentResponseData> {
      const doc = await documentRepo.findAccessibleById(
        documentId,
        auth.organizationId,
        auth.userId,
      );
      if (!doc) {
        throw new NotFoundError("Document not found");
      }

      const latestJob = await documentRepo.getLatestIngestionJob(doc.id, auth.organizationId);
      if (!options?.existingJobId && latestJob?.status === "PROCESSING") {
        throw new ConflictError("Document ingestion is already in progress");
      }

      const existingChunkCount = await documentRepo.countChunksForDocument(
        doc.id,
        auth.organizationId,
      );
      const existingUnembedded = await chunkVectorRepo.countUnembeddedChunks(
        doc.id,
        auth.organizationId,
      );

      if (
        doc.status === "READY" &&
        existingChunkCount > 0 &&
        existingUnembedded === 0 &&
        !options?.force
      ) {
        if (
          options?.existingJobId &&
          latestJob?.id === options.existingJobId &&
          latestJob.status === "QUEUED"
        ) {
          await documentRepo.markIngestionCompleted(
            doc.id,
            auth.organizationId,
            options.existingJobId,
          );
        }
        return {
          documentId: doc.id,
          jobId: options?.existingJobId ?? latestJob?.id ?? "",
          status: "READY",
          chunkCount: existingChunkCount,
          embeddedChunkCount: existingChunkCount,
          skipped: true,
          errorMessage: null,
        };
      }

      const job =
        (options?.existingJobId && latestJob?.id === options.existingJobId
          ? latestJob
          : undefined) ??
        (latestJob?.status === "QUEUED"
          ? latestJob
          : await documentRepo.createIngestionJob(doc.id, auth.organizationId));

      await documentRepo.markIngestionProcessing(doc.id, auth.organizationId, job.id);

      try {
        const shouldReextract = existingChunkCount === 0 || Boolean(options?.force);

        if (shouldReextract) {
          const fileBuffer = await fileStorage.read(doc.storageKey);
          const extracted = await textExtractor.extract(fileBuffer, doc.mimeType);
          const chunks = chunkText(extracted.text, {
            chunkSize: config.chunkSize,
            chunkOverlap: config.chunkOverlap,
            documentTitle: doc.title,
            mimeType: doc.mimeType,
            pages: extracted.pages,
          });

          if (chunks.length === 0) {
            throw new DocumentExtractionError(
              "Document yielded zero text chunks after normalization",
            );
          }

          await documentRepo.replaceChunksForProcessing({
            documentId: doc.id,
            organizationId: auth.organizationId,
            chunks: chunks.map((chunk) => ({
              chunkIndex: chunk.chunkIndex,
              content: chunk.content,
              tokenCount: chunk.tokenCount,
              metadata: chunk.metadata as unknown as Prisma.InputJsonValue,
            })),
          });
        }

        // Embed only unembedded chunks in controlled batches so partial progress survives failures
        const pendingChunks = await chunkVectorRepo.findUnembeddedChunks(
          doc.id,
          auth.organizationId,
        );
        const batchSize = Math.max(1, config.embedBatchSize);

        for (let start = 0; start < pendingChunks.length; start += batchSize) {
          const batch = pendingChunks.slice(start, start + batchSize);
          const vectors = await embeddingProvider.embedBatch(batch.map((c) => c.content));
          await chunkVectorRepo.updateChunkEmbeddingsBatch(
            batch.map((chunk, idx) => {
              const embedding = vectors[idx];
              if (!embedding) {
                throw new Error(`Missing embedding vector for chunk ${chunk.id}`);
              }
              return {
                chunkId: chunk.id,
                organizationId: auth.organizationId,
                embedding,
              };
            }),
          );
        }

        const totalChunks = await documentRepo.countChunksForDocument(doc.id, auth.organizationId);
        const remainingUnembedded = await chunkVectorRepo.countUnembeddedChunks(
          doc.id,
          auth.organizationId,
        );

        if (totalChunks === 0 || remainingUnembedded > 0) {
          throw new Error(
            `Embedding verification failed: ${remainingUnembedded} chunk(s) remain unembedded`,
          );
        }

        await documentRepo.markIngestionCompleted(doc.id, auth.organizationId, job.id);

        return {
          documentId: doc.id,
          jobId: job.id,
          status: "READY",
          chunkCount: totalChunks,
          embeddedChunkCount: totalChunks,
          skipped: false,
          errorMessage: null,
        };
      } catch (error) {
        const message = error instanceof Error ? error.message : "Document ingestion failed";
        if (options?.shouldRequeueError?.(error)) {
          await documentRepo.markJobQueued(doc.id, auth.organizationId, job.id, message);
        } else {
          await documentRepo.markIngestionFailed(doc.id, auth.organizationId, job.id, message);
        }
        throw error;
      }
    },
  };
}

export type IngestionService = ReturnType<typeof createIngestionService>;
