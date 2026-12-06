import { Router } from "express";
import { getAuthContext, type RequestContextResolver } from "../../middleware/requestContext.js";
import { sendSuccess } from "../../shared/http.js";
import type { AuthService } from "../auth/auth.service.js";

export interface UsersRouterDeps {
  authService: Pick<AuthService, "getCurrentUserProfile">;
  resolveAuthContext: RequestContextResolver;
}

export function createUsersRouter(deps: UsersRouterDeps): Router {
  const router = Router();

  router.use(deps.resolveAuthContext);

  router.get("/me", async (_req, res, next) => {
    try {
      const auth = getAuthContext(res);
      const profile = await deps.authService.getCurrentUserProfile({
        userId: auth.userId,
        organizationId: auth.organizationId,
      });
      sendSuccess(res, 200, profile);
    } catch (error) {
      next(error);
    }
  });

  return router;
}
