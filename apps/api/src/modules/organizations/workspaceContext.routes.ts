import type { WorkspaceContextResponseData } from "@eka/shared";
import { Router } from "express";
import type { PrismaClient } from "../../generated/prisma/client.js";
import { sendSuccess } from "../../shared/http.js";

/**
 * Development-only workspace context discovery endpoint for switching seeded tenants/users
 * before Phase 8 JWT authentication is added.
 */
export function createWorkspaceContextRouter(prisma: PrismaClient): Router {
  const router = Router();

  router.get("/context", async (_req, res, next) => {
    try {
      const organizations = await prisma.organization.findMany({
        orderBy: { createdAt: "asc" },
        include: {
          memberships: {
            include: {
              user: {
                select: {
                  id: true,
                  name: true,
                  email: true,
                  isActive: true,
                },
              },
              membershipRoles: {
                include: {
                  role: {
                    select: { name: true },
                  },
                },
              },
            },
          },
        },
      });

      const data: WorkspaceContextResponseData = {
        organizations: organizations.map((org) => ({
          organizationId: org.id,
          name: org.name,
          slug: org.slug,
          members: org.memberships
            .filter((m) => m.user.isActive)
            .map((m) => ({
              userId: m.user.id,
              name: m.user.name,
              email: m.user.email,
              roles: m.membershipRoles.map((mr) => mr.role.name),
            })),
        })),
      };

      sendSuccess(res, 200, data);
    } catch (error) {
      next(error);
    }
  });

  return router;
}
