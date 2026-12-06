import { Router } from "express";
import { z } from "zod";
import { requireRoles } from "../../middleware/rbac.js";
import { getAuthContext, type RequestContextResolver } from "../../middleware/requestContext.js";
import { ValidationError } from "../../shared/errors.js";
import { sendSuccess } from "../../shared/http.js";
import type { AuditService } from "./audit.service.js";

const listAuditQuerySchema = z.object({
  action: z.string().trim().min(1).max(100).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
});

export interface AuditRouterDeps {
  auditService: AuditService;
  resolveAuthContext: RequestContextResolver;
}

export function createAuditRouter(deps: AuditRouterDeps): Router {
  const router = Router();

  router.use(deps.resolveAuthContext);
  router.use(requireRoles("ADMIN"));

  router.get("/", async (req, res, next) => {
    try {
      const auth = getAuthContext(res);
      const parsed = listAuditQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        throw new ValidationError(parsed.error.issues.map((issue) => issue.message).join("; "));
      }

      const data = await deps.auditService.listOrganizationAuditLogs({
        organizationId: auth.organizationId,
        action: parsed.data.action,
        limit: parsed.data.limit,
      });

      sendSuccess(res, 200, data);
    } catch (error) {
      next(error);
    }
  });

  return router;
}
