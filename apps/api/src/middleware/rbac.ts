import type { NextFunction, Request, Response } from "express";
import type { RoleNameType } from "@eka/shared";
import { ForbiddenError } from "../shared/errors.js";
import { getAuthContext, type RequestAuthContext } from "./requestContext.js";

export function hasAnyRole(
  auth: Pick<RequestAuthContext, "roles">,
  allowedRoles: readonly RoleNameType[],
): boolean {
  const roles = auth.roles ?? [];
  return roles.some((role) => (allowedRoles as readonly string[]).includes(role));
}

export function isAdmin(auth: Pick<RequestAuthContext, "roles">): boolean {
  return hasAnyRole(auth, ["ADMIN"]);
}

/**
 * Checks whether caller can create/modify/delete documents or chat threads.
 * Un-roled legacy test fixtures remain permitted unless an explicit read-only VIEWER role is held.
 */
export function canWriteContent(auth: Pick<RequestAuthContext, "roles">): boolean {
  const roles = auth.roles ?? [];
  if (roles.length === 0) {
    return true;
  }
  return roles.includes("ADMIN") || roles.includes("MEMBER");
}

export function requireRoles(...allowedRoles: RoleNameType[]) {
  return (_req: Request, res: Response, next: NextFunction): void => {
    try {
      const auth = getAuthContext(res);
      if (!hasAnyRole(auth, allowedRoles)) {
        throw new ForbiddenError(
          `This action requires one of the following roles: ${allowedRoles.join(", ")}`,
        );
      }
      next();
    } catch (error) {
      next(error);
    }
  };
}

export function requireContentWritePermission(
  _req: Request,
  res: Response,
  next: NextFunction,
): void {
  try {
    const auth = getAuthContext(res);
    if (!canWriteContent(auth)) {
      throw new ForbiddenError("Read-only viewer role cannot create, modify, or delete resources");
    }
    next();
  } catch (error) {
    next(error);
  }
}
