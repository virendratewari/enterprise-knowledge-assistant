import type { AddOrganizationMemberRequestDto, UpdateMemberRolesRequestDto } from "@eka/shared";
import { Router } from "express";
import { z } from "zod";
import { requireRoles } from "../../middleware/rbac.js";
import { getAuthContext, type RequestContextResolver } from "../../middleware/requestContext.js";
import { ValidationError } from "../../shared/errors.js";
import { sendSuccess } from "../../shared/http.js";
import type { OrganizationService } from "./organization.service.js";

const roleNameEnum = z.enum(["ADMIN", "MEMBER", "VIEWER"]);

const userIdParamSchema = z.object({
  userId: z.string().uuid("userId must be a valid UUID"),
});

const addMemberBodySchema = z.object({
  email: z.string().trim().email("A valid email address is required"),
  roleNames: z.array(roleNameEnum).min(1).max(3).optional(),
});

const updateMemberRolesBodySchema = z.object({
  roleNames: z.array(roleNameEnum).min(1, "At least one role is required").max(3),
});

export interface OrganizationsRouterDeps {
  organizationService: OrganizationService;
  resolveAuthContext: RequestContextResolver;
}

function parseUserIdParam(rawId: unknown): string {
  const parsed = userIdParamSchema.safeParse({ userId: rawId });
  if (!parsed.success) {
    throw new ValidationError(parsed.error.issues.map((issue) => issue.message).join("; "));
  }
  return parsed.data.userId;
}

export function createOrganizationsRouter(deps: OrganizationsRouterDeps): Router {
  const router = Router();

  router.use(deps.resolveAuthContext);
  router.use(requireRoles("ADMIN"));

  router.get("/members", async (_req, res, next) => {
    try {
      const auth = getAuthContext(res);
      const result = await deps.organizationService.listMembers(auth);
      sendSuccess(res, 200, result);
    } catch (error) {
      next(error);
    }
  });

  router.post("/members", async (req, res, next) => {
    try {
      const auth = getAuthContext(res);
      const parsed = addMemberBodySchema.safeParse(req.body);
      if (!parsed.success) {
        throw new ValidationError(parsed.error.issues.map((issue) => issue.message).join("; "));
      }

      const payload: AddOrganizationMemberRequestDto = {
        email: parsed.data.email,
        ...(parsed.data.roleNames !== undefined ? { roleNames: parsed.data.roleNames } : {}),
      };

      const member = await deps.organizationService.addMember(auth, payload, req.ip ?? null);
      sendSuccess(res, 201, { member });
    } catch (error) {
      next(error);
    }
  });

  router.patch("/members/:userId/roles", async (req, res, next) => {
    try {
      const auth = getAuthContext(res);
      const userId = parseUserIdParam(req.params.userId);
      const parsed = updateMemberRolesBodySchema.safeParse(req.body);
      if (!parsed.success) {
        throw new ValidationError(parsed.error.issues.map((issue) => issue.message).join("; "));
      }

      const payload: UpdateMemberRolesRequestDto = {
        roleNames: parsed.data.roleNames,
      };

      const member = await deps.organizationService.updateMemberRoles(
        auth,
        userId,
        payload,
        req.ip ?? null,
      );
      sendSuccess(res, 200, { member });
    } catch (error) {
      next(error);
    }
  });

  router.delete("/members/:userId", async (req, res, next) => {
    try {
      const auth = getAuthContext(res);
      const userId = parseUserIdParam(req.params.userId);
      const result = await deps.organizationService.removeMember(auth, userId, req.ip ?? null);
      sendSuccess(res, 200, result);
    } catch (error) {
      next(error);
    }
  });

  return router;
}
