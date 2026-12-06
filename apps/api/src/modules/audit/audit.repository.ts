import type { Prisma, PrismaClient } from "../../generated/prisma/client.js";

export interface CreateAuditLogInput {
  organizationId?: string | null;
  userId?: string | null;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  metadata?: Prisma.InputJsonValue;
  ipAddress?: string | null;
}

export interface ListAuditLogsQuery {
  organizationId: string;
  action?: string | undefined;
  limit?: number | undefined;
}

export function createAuditRepository(prisma: PrismaClient) {
  return {
    async record(input: CreateAuditLogInput) {
      return prisma.auditLog.create({
        data: {
          organizationId: input.organizationId ?? null,
          userId: input.userId ?? null,
          action: input.action,
          resourceType: input.resourceType,
          resourceId: input.resourceId ?? null,
          metadata: input.metadata ?? {},
          ipAddress: input.ipAddress ?? null,
        },
      });
    },

    async listForOrganization(query: ListAuditLogsQuery) {
      const take = Math.max(1, Math.min(200, query.limit ?? 50));
      return prisma.auditLog.findMany({
        where: {
          organizationId: query.organizationId,
          ...(query.action ? { action: query.action } : {}),
        },
        orderBy: { createdAt: "desc" },
        take,
        include: {
          user: {
            select: {
              email: true,
              name: true,
            },
          },
        },
      });
    },
  };
}

export type AuditRepository = ReturnType<typeof createAuditRepository>;
