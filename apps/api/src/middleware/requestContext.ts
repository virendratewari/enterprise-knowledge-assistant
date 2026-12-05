import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import { ForbiddenError, UnauthorizedError } from "../shared/errors.js";
import type { OrganizationRepository } from "../modules/organizations/organization.repository.js";

export interface RequestAuthContext {
  userId: string;
  organizationId: string;
}

const contextHeadersSchema = z.object({
  userId: z.string().uuid("x-user-id header must be a valid UUID"),
  organizationId: z.string().uuid("x-organization-id header must be a valid UUID"),
});

export type RequestContextResolver = (
  req: Request,
  res: Response,
  next: NextFunction,
) => void | Promise<void>;

export function getAuthContext(res: Response): RequestAuthContext {
  const auth = res.locals.authContext as RequestAuthContext | undefined;
  if (!auth) {
    throw new UnauthorizedError();
  }
  return auth;
}

/**
 * Resolves tenant and user identity from request headers and verifies organization membership.
 * Replaced by JWT verification middleware in Phase 8 (SCRUM-24/SCRUM-25).
 */
export function createMembershipContextResolver(
  orgRepo: Pick<OrganizationRepository, "getUserMembership">,
): RequestContextResolver {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const rawUserId = req.header("x-user-id");
      const rawOrgId = req.header("x-organization-id");

      if (!rawUserId || !rawOrgId) {
        throw new UnauthorizedError("Missing x-user-id or x-organization-id header");
      }

      const parsed = contextHeadersSchema.safeParse({
        userId: rawUserId,
        organizationId: rawOrgId,
      });

      if (!parsed.success) {
        throw new UnauthorizedError(parsed.error.issues.map((issue) => issue.message).join("; "));
      }

      const membership = await orgRepo.getUserMembership(
        parsed.data.userId,
        parsed.data.organizationId,
      );
      if (!membership) {
        throw new ForbiddenError("User does not belong to the target organization");
      }

      res.locals.authContext = {
        userId: parsed.data.userId,
        organizationId: parsed.data.organizationId,
      } satisfies RequestAuthContext;

      next();
    } catch (error) {
      next(error);
    }
  };
}
