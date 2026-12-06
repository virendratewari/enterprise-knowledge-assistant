import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import type { JwtTokenManager } from "../modules/auth/jwt.js";
import type { OrganizationRepository } from "../modules/organizations/organization.repository.js";
import type { UserRepository } from "../modules/users/user.repository.js";
import { ForbiddenError, UnauthorizedError } from "../shared/errors.js";

export interface RequestAuthContext {
  userId: string;
  organizationId: string;
  roles?: string[];
  authMethod?: "jwt" | "dev-headers";
}

export interface AuthContextResolverDeps {
  jwtManager: Pick<JwtTokenManager, "verifyAccessToken">;
  userRepo: Pick<UserRepository, "findById">;
  orgRepo: Pick<OrganizationRepository, "getUserMembership">;
  allowDevHeaderBypass: boolean;
}

const uuidSchema = z.string().uuid();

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
 * Resolves tenant and user identity from a Bearer JWT access token (or explicit non-production
 * workspace switcher headers when allowed and no Authorization header is provided).
 */
export function createAuthContextResolver(deps: AuthContextResolverDeps): RequestContextResolver {
  const { jwtManager, userRepo, orgRepo, allowDevHeaderBypass } = deps;

  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const rawAuthorization = req.header("authorization");
      if (rawAuthorization !== undefined) {
        const match = /^Bearer\s+(\S+)$/i.exec(rawAuthorization.trim());
        if (!match?.[1]) {
          throw new UnauthorizedError("Authorization header must use Bearer token scheme");
        }

        const claims = jwtManager.verifyAccessToken(match[1]);
        const user = await userRepo.findById(claims.sub);
        if (!user || !user.isActive) {
          throw new UnauthorizedError("User account is inactive or no longer exists");
        }

        const headerOrgId = req.header("x-organization-id");
        let targetOrgId = claims.orgId;
        if (headerOrgId !== undefined) {
          const parsedOrg = uuidSchema.safeParse(headerOrgId);
          if (!parsedOrg.success) {
            throw new UnauthorizedError("x-organization-id header must be a valid UUID");
          }
          targetOrgId = parsedOrg.data;
        }

        const membership = await orgRepo.getUserMembership(claims.sub, targetOrgId);
        if (!membership) {
          throw new ForbiddenError("User does not belong to the target organization");
        }

        res.locals.authContext = {
          userId: claims.sub,
          organizationId: targetOrgId,
          roles: membership.membershipRoles.map((mr) => mr.role.name),
          authMethod: "jwt",
        } satisfies RequestAuthContext;

        next();
        return;
      }

      if (!allowDevHeaderBypass) {
        throw new UnauthorizedError("Bearer authentication token is required");
      }

      const rawUserId = req.header("x-user-id");
      const rawOrgId = req.header("x-organization-id");
      if (!rawUserId || !rawOrgId) {
        throw new UnauthorizedError("Missing authentication credentials");
      }

      const parsed = contextHeadersSchema.safeParse({
        userId: rawUserId,
        organizationId: rawOrgId,
      });
      if (!parsed.success) {
        throw new UnauthorizedError(parsed.error.issues.map((issue) => issue.message).join("; "));
      }

      const user = await userRepo.findById(parsed.data.userId);
      if (!user || !user.isActive) {
        throw new UnauthorizedError("User account is inactive or does not exist");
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
        roles: membership.membershipRoles.map((mr) => mr.role.name),
        authMethod: "dev-headers",
      } satisfies RequestAuthContext;

      next();
    } catch (error) {
      next(error);
    }
  };
}

/**
 * Legacy header-only membership resolver kept for isolated test harnesses.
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
        roles: membership.membershipRoles.map((mr) => mr.role.name),
        authMethod: "dev-headers",
      } satisfies RequestAuthContext;

      next();
    } catch (error) {
      next(error);
    }
  };
}
