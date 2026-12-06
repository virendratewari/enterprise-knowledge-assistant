import type { AuditLogEntryDto, AuditLogListResponseData } from "@eka/shared";
import type { Prisma } from "../../generated/prisma/client.js";
import type { AuditRepository } from "./audit.repository.js";

export interface RecordAuditEventParams {
  organizationId?: string | null;
  userId?: string | null;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  metadata?: Record<string, unknown>;
  ipAddress?: string | null;
}

const SENSITIVE_METADATA_KEYS = new Set([
  "password",
  "passwordhash",
  "accesstoken",
  "refreshtoken",
  "token",
  "secret",
  "authorization",
]);

function sanitizeMetadata(raw?: Record<string, unknown>): Record<string, unknown> {
  if (!raw) {
    return {};
  }
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (SENSITIVE_METADATA_KEYS.has(key.toLowerCase())) {
      continue;
    }
    clean[key] = value;
  }
  return clean;
}

export function createAuditService(auditRepo: AuditRepository) {
  return {
    async recordEvent(params: RecordAuditEventParams): Promise<void> {
      try {
        await auditRepo.record({
          organizationId: params.organizationId ?? null,
          userId: params.userId ?? null,
          action: params.action,
          resourceType: params.resourceType,
          resourceId: params.resourceId ?? null,
          metadata: sanitizeMetadata(params.metadata) as Prisma.InputJsonValue,
          ipAddress: params.ipAddress ?? null,
        });
      } catch (err) {
        // Audit telemetry failure must never crash primary API paths
        console.error(
          JSON.stringify({
            level: "error",
            message: "Failed to persist audit log event",
            action: params.action,
            error: err instanceof Error ? err.message : "unknown",
            timestamp: new Date().toISOString(),
          }),
        );
      }
    },

    async listOrganizationAuditLogs(params: {
      organizationId: string;
      action?: string | undefined;
      limit?: number | undefined;
    }): Promise<AuditLogListResponseData> {
      const rows = await auditRepo.listForOrganization({
        organizationId: params.organizationId,
        action: params.action,
        limit: params.limit,
      });

      const logs: AuditLogEntryDto[] = rows.map((row) => ({
        id: row.id,
        organizationId: row.organizationId,
        userId: row.userId,
        userEmail: row.user?.email ?? null,
        userName: row.user?.name ?? null,
        action: row.action,
        resourceType: row.resourceType,
        resourceId: row.resourceId,
        metadata:
          row.metadata && typeof row.metadata === "object" && !Array.isArray(row.metadata)
            ? (row.metadata as Record<string, unknown>)
            : {},
        ipAddress: row.ipAddress,
        createdAt: row.createdAt.toISOString(),
      }));

      return { logs };
    },
  };
}

export type AuditService = ReturnType<typeof createAuditService>;
