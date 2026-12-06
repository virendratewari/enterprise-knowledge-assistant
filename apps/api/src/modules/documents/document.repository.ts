import type {
  Document,
  DocumentAccessLevel,
  DocumentPermission,
  DocumentStatus,
  IngestionJob,
  IngestionJobStatus,
  Prisma,
  PrismaClient,
} from "../../generated/prisma/client.js";

export interface CreateDocumentInput {
  organizationId: string;
  uploadedById: string;
  title: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  contentHash: string;
  storageKey: string;
  isRestricted?: boolean;
}

export interface GrantDocumentPermissionInput {
  documentId: string;
  organizationId: string;
  userId?: string;
  roleId?: string;
  accessLevel?: DocumentAccessLevel;
}

export function createDocumentRepository(prisma: PrismaClient) {
  return {
    async createDocument(input: CreateDocumentInput): Promise<Document> {
      return prisma.document.create({
        data: {
          organizationId: input.organizationId,
          uploadedById: input.uploadedById,
          title: input.title,
          originalName: input.originalName,
          mimeType: input.mimeType,
          sizeBytes: input.sizeBytes,
          contentHash: input.contentHash,
          storageKey: input.storageKey,
          isRestricted: input.isRestricted ?? false,
        },
      });
    },

    async upsertDocumentByHash(input: CreateDocumentInput): Promise<Document> {
      return prisma.document.upsert({
        where: {
          organizationId_contentHash: {
            organizationId: input.organizationId,
            contentHash: input.contentHash,
          },
        },
        update: {
          title: input.title,
          isRestricted: input.isRestricted ?? false,
        },
        create: {
          organizationId: input.organizationId,
          uploadedById: input.uploadedById,
          title: input.title,
          originalName: input.originalName,
          mimeType: input.mimeType,
          sizeBytes: input.sizeBytes,
          contentHash: input.contentHash,
          storageKey: input.storageKey,
          isRestricted: input.isRestricted ?? false,
        },
      });
    },

    async findByIdForOrg(id: string, organizationId: string): Promise<Document | null> {
      return prisma.document.findFirst({
        where: { id, organizationId },
      });
    },

    async findByContentHashForOrg(
      organizationId: string,
      contentHash: string,
    ): Promise<Document | null> {
      return prisma.document.findUnique({
        where: {
          organizationId_contentHash: {
            organizationId,
            contentHash,
          },
        },
      });
    },

    async createDocumentWithIngestionJob(
      input: CreateDocumentInput,
    ): Promise<{ document: Document; ingestionJob: IngestionJob }> {
      return prisma.$transaction(async (tx) => {
        const document = await tx.document.create({
          data: {
            organizationId: input.organizationId,
            uploadedById: input.uploadedById,
            title: input.title,
            originalName: input.originalName,
            mimeType: input.mimeType,
            sizeBytes: input.sizeBytes,
            contentHash: input.contentHash,
            storageKey: input.storageKey,
            isRestricted: input.isRestricted ?? false,
          },
        });

        const ingestionJob = await tx.ingestionJob.create({
          data: {
            documentId: document.id,
            organizationId: input.organizationId,
          },
        });

        return { document, ingestionJob };
      });
    },

    async listAccessibleForUser(organizationId: string, userId: string): Promise<Document[]> {
      return prisma.document.findMany({
        where: {
          organizationId,
          OR: [
            { isRestricted: false },
            { uploadedById: userId },
            {
              permissions: {
                some: {
                  organizationId,
                  OR: [
                    { userId },
                    {
                      role: {
                        membershipRoles: {
                          some: {
                            membership: {
                              userId,
                              organizationId,
                            },
                          },
                        },
                      },
                    },
                  ],
                },
              },
            },
          ],
        },
        orderBy: { createdAt: "desc" },
      });
    },

    async findAccessibleById(
      id: string,
      organizationId: string,
      userId: string,
    ): Promise<Document | null> {
      return prisma.document.findFirst({
        where: {
          id,
          organizationId,
          OR: [
            { isRestricted: false },
            { uploadedById: userId },
            {
              permissions: {
                some: {
                  organizationId,
                  OR: [
                    { userId },
                    {
                      role: {
                        membershipRoles: {
                          some: {
                            membership: {
                              userId,
                              organizationId,
                            },
                          },
                        },
                      },
                    },
                  ],
                },
              },
            },
          ],
        },
      });
    },

    async getLatestIngestionJob(
      documentId: string,
      organizationId: string,
    ): Promise<IngestionJob | null> {
      return prisma.ingestionJob.findFirst({
        where: { documentId, organizationId },
        orderBy: { createdAt: "desc" },
      });
    },

    async countChunksForDocument(documentId: string, organizationId: string): Promise<number> {
      return prisma.documentChunk.count({
        where: { documentId, organizationId },
      });
    },

    async markIngestionProcessing(
      documentId: string,
      organizationId: string,
      jobId: string,
    ): Promise<void> {
      const now = new Date();
      await prisma.$transaction([
        prisma.ingestionJob.updateMany({
          where: { id: jobId, organizationId },
          data: {
            status: "PROCESSING",
            attempts: { increment: 1 },
            startedAt: now,
            errorMessage: null,
          },
        }),
        prisma.document.updateMany({
          where: { id: documentId, organizationId },
          data: {
            status: "PROCESSING",
            errorMessage: null,
          },
        }),
      ]);
    },

    async replaceChunksForProcessing(params: {
      documentId: string;
      organizationId: string;
      chunks: Array<{
        chunkIndex: number;
        content: string;
        tokenCount: number;
        metadata: Prisma.InputJsonValue;
      }>;
    }): Promise<void> {
      await prisma.$transaction(async (tx) => {
        await tx.documentChunk.deleteMany({
          where: {
            documentId: params.documentId,
            organizationId: params.organizationId,
          },
        });

        await tx.documentChunk.createMany({
          data: params.chunks.map((chunk) => ({
            documentId: params.documentId,
            organizationId: params.organizationId,
            chunkIndex: chunk.chunkIndex,
            content: chunk.content,
            tokenCount: chunk.tokenCount,
            metadata: chunk.metadata,
          })),
        });
      });
    },

    async markIngestionCompleted(
      documentId: string,
      organizationId: string,
      jobId: string,
    ): Promise<void> {
      const now = new Date();
      await prisma.$transaction([
        prisma.ingestionJob.updateMany({
          where: { id: jobId, organizationId },
          data: {
            status: "COMPLETED",
            errorMessage: null,
            completedAt: now,
          },
        }),
        prisma.document.updateMany({
          where: { id: documentId, organizationId },
          data: {
            status: "READY",
            errorMessage: null,
          },
        }),
      ]);
    },

    async replaceChunksAndMarkReady(params: {
      documentId: string;
      organizationId: string;
      jobId: string;
      chunks: Array<{
        chunkIndex: number;
        content: string;
        tokenCount: number;
        metadata: Prisma.InputJsonValue;
      }>;
    }): Promise<void> {
      const now = new Date();
      await prisma.$transaction(async (tx) => {
        await tx.documentChunk.deleteMany({
          where: {
            documentId: params.documentId,
            organizationId: params.organizationId,
          },
        });

        await tx.documentChunk.createMany({
          data: params.chunks.map((chunk) => ({
            documentId: params.documentId,
            organizationId: params.organizationId,
            chunkIndex: chunk.chunkIndex,
            content: chunk.content,
            tokenCount: chunk.tokenCount,
            metadata: chunk.metadata,
          })),
        });

        await tx.ingestionJob.updateMany({
          where: { id: params.jobId, organizationId: params.organizationId },
          data: {
            status: "COMPLETED",
            errorMessage: null,
            completedAt: now,
          },
        });

        await tx.document.updateMany({
          where: { id: params.documentId, organizationId: params.organizationId },
          data: {
            status: "READY",
            errorMessage: null,
          },
        });
      });
    },

    async markIngestionFailed(
      documentId: string,
      organizationId: string,
      jobId: string,
      errorMessage: string,
    ): Promise<void> {
      const now = new Date();
      await prisma.$transaction([
        prisma.ingestionJob.updateMany({
          where: { id: jobId, organizationId },
          data: {
            status: "FAILED",
            errorMessage,
            completedAt: now,
          },
        }),
        prisma.document.updateMany({
          where: { id: documentId, organizationId },
          data: {
            status: "FAILED",
            errorMessage,
          },
        }),
      ]);
    },

    async listForOrg(organizationId: string): Promise<Document[]> {
      return prisma.document.findMany({
        where: { organizationId },
        orderBy: { createdAt: "desc" },
      });
    },

    async updateStatus(
      id: string,
      organizationId: string,
      status: DocumentStatus,
      errorMessage?: string | null,
    ): Promise<number> {
      const result = await prisma.document.updateMany({
        where: { id, organizationId },
        data: {
          status,
          errorMessage: errorMessage ?? null,
        },
      });
      return result.count;
    },

    async deleteForOrg(id: string, organizationId: string): Promise<number> {
      const result = await prisma.document.deleteMany({
        where: { id, organizationId },
      });
      return result.count;
    },

    async grantPermission(input: GrantDocumentPermissionInput): Promise<DocumentPermission> {
      const hasUser = input.userId !== undefined;
      const hasRole = input.roleId !== undefined;
      if (hasUser === hasRole) {
        throw new Error("Document permission must target exactly one of userId or roleId");
      }

      return prisma.documentPermission.create({
        data: {
          documentId: input.documentId,
          organizationId: input.organizationId,
          userId: input.userId ?? null,
          roleId: input.roleId ?? null,
          accessLevel: input.accessLevel ?? "READ",
        },
      });
    },

    async listPermissionsForDocument(documentId: string, organizationId: string) {
      return prisma.documentPermission.findMany({
        where: { documentId, organizationId },
        orderBy: { createdAt: "asc" },
        include: {
          user: {
            select: {
              id: true,
              email: true,
              name: true,
            },
          },
          role: {
            select: {
              id: true,
              name: true,
            },
          },
        },
      });
    },

    async upsertPermission(input: GrantDocumentPermissionInput) {
      const hasUser = input.userId !== undefined;
      const hasRole = input.roleId !== undefined;
      if (hasUser === hasRole) {
        throw new Error("Document permission must target exactly one of userId or roleId");
      }

      const accessLevel = input.accessLevel ?? "READ";

      const existing = await prisma.documentPermission.findFirst({
        where: {
          documentId: input.documentId,
          organizationId: input.organizationId,
          ...(input.userId !== undefined ? { userId: input.userId } : { roleId: input.roleId! }),
        },
      });

      const permission = existing
        ? await prisma.documentPermission.update({
            where: { id: existing.id },
            data: { accessLevel },
            include: {
              user: { select: { id: true, email: true, name: true } },
              role: { select: { id: true, name: true } },
            },
          })
        : await prisma.documentPermission.create({
            data: {
              documentId: input.documentId,
              organizationId: input.organizationId,
              userId: input.userId ?? null,
              roleId: input.roleId ?? null,
              accessLevel,
            },
            include: {
              user: { select: { id: true, email: true, name: true } },
              role: { select: { id: true, name: true } },
            },
          });

      return permission;
    },

    async deletePermission(
      permissionId: string,
      documentId: string,
      organizationId: string,
    ): Promise<number> {
      const result = await prisma.documentPermission.deleteMany({
        where: {
          id: permissionId,
          documentId,
          organizationId,
        },
      });
      return result.count;
    },

    async createIngestionJob(documentId: string, organizationId: string): Promise<IngestionJob> {
      return prisma.ingestionJob.create({
        data: {
          documentId,
          organizationId,
        },
      });
    },

    async updateIngestionJobStatus(
      jobId: string,
      organizationId: string,
      status: IngestionJobStatus,
      options?: {
        attempts?: number;
        errorMessage?: string | null;
        startedAt?: Date;
        completedAt?: Date;
      },
    ): Promise<number> {
      const result = await prisma.ingestionJob.updateMany({
        where: { id: jobId, organizationId },
        data: {
          status,
          ...(options?.attempts !== undefined ? { attempts: options.attempts } : {}),
          ...(options?.errorMessage !== undefined ? { errorMessage: options.errorMessage } : {}),
          ...(options?.startedAt !== undefined ? { startedAt: options.startedAt } : {}),
          ...(options?.completedAt !== undefined ? { completedAt: options.completedAt } : {}),
        },
      });
      return result.count;
    },

    async markJobQueued(
      documentId: string,
      organizationId: string,
      jobId: string,
      errorMessage: string | null = null,
    ): Promise<void> {
      await prisma.$transaction([
        prisma.ingestionJob.updateMany({
          where: { id: jobId, organizationId },
          data: {
            status: "QUEUED",
            errorMessage,
          },
        }),
        prisma.document.updateMany({
          where: { id: documentId, organizationId },
          data: {
            status: "PENDING",
            errorMessage,
          },
        }),
      ]);
    },

    async findRecoverableJobs(staleBefore: Date): Promise<
      Array<{
        id: string;
        documentId: string;
        organizationId: string;
        status: IngestionJobStatus;
        document: { uploadedById: string };
      }>
    > {
      return prisma.ingestionJob.findMany({
        where: {
          OR: [
            { status: "QUEUED" },
            {
              status: "PROCESSING",
              updatedAt: { lt: staleBefore },
            },
          ],
        },
        select: {
          id: true,
          documentId: true,
          organizationId: true,
          status: true,
          document: {
            select: { uploadedById: true },
          },
        },
        orderBy: { createdAt: "asc" },
        take: 100,
      });
    },

    async countIngestionJobsByStatusForOrg(organizationId: string): Promise<{
      queuedJobs: number;
      processingJobs: number;
      completedJobs: number;
      failedJobs: number;
    }> {
      const grouped = await prisma.ingestionJob.groupBy({
        by: ["status"],
        where: { organizationId },
        _count: { _all: true },
      });

      const counts = {
        queuedJobs: 0,
        processingJobs: 0,
        completedJobs: 0,
        failedJobs: 0,
      };
      for (const row of grouped) {
        if (row.status === "QUEUED") {
          counts.queuedJobs = row._count._all;
        } else if (row.status === "PROCESSING") {
          counts.processingJobs = row._count._all;
        } else if (row.status === "COMPLETED") {
          counts.completedJobs = row._count._all;
        } else if (row.status === "FAILED") {
          counts.failedJobs = row._count._all;
        }
      }
      return counts;
    },
  };
}

export type DocumentRepository = ReturnType<typeof createDocumentRepository>;
