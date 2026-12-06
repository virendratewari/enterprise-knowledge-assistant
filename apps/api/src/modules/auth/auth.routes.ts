import type { LoginRequestDto, RefreshTokenRequestDto, RegisterRequestDto } from "@eka/shared";
import { Router } from "express";
import { z } from "zod";
import { ValidationError } from "../../shared/errors.js";
import { sendSuccess } from "../../shared/http.js";
import type { AuthService } from "./auth.service.js";

const registerBodySchema = z.object({
  email: z.string().trim().email("A valid email address is required").max(255),
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(120),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .max(128, "Password cannot exceed 128 characters")
    .refine(
      (val) => /[a-zA-Z]/.test(val) && /\d/.test(val),
      "Password must include at least one letter and one number",
    ),
  organizationName: z.string().trim().min(2).max(120).optional(),
});

const loginBodySchema = z.object({
  email: z.string().trim().email("A valid email address is required"),
  password: z.string().min(1, "Password is required").max(128),
  organizationId: z.string().uuid("organizationId must be a valid UUID").optional(),
});

const refreshBodySchema = z.object({
  refreshToken: z.string().trim().min(1, "refreshToken is required"),
});

export interface AuthRouterDeps {
  authService: AuthService;
}

export function createAuthRouter(deps: AuthRouterDeps): Router {
  const router = Router();

  router.post("/register", async (req, res, next) => {
    try {
      const parsed = registerBodySchema.safeParse(req.body);
      if (!parsed.success) {
        throw new ValidationError(parsed.error.issues.map((issue) => issue.message).join("; "));
      }

      const payload: RegisterRequestDto = {
        email: parsed.data.email,
        name: parsed.data.name,
        password: parsed.data.password,
        ...(parsed.data.organizationName !== undefined
          ? { organizationName: parsed.data.organizationName }
          : {}),
      };

      const session = await deps.authService.register(payload, req.ip ?? null);
      sendSuccess(res, 201, session);
    } catch (error) {
      next(error);
    }
  });

  router.post("/login", async (req, res, next) => {
    try {
      const parsed = loginBodySchema.safeParse(req.body);
      if (!parsed.success) {
        throw new ValidationError(parsed.error.issues.map((issue) => issue.message).join("; "));
      }

      const payload: LoginRequestDto = {
        email: parsed.data.email,
        password: parsed.data.password,
        ...(parsed.data.organizationId !== undefined
          ? { organizationId: parsed.data.organizationId }
          : {}),
      };

      const session = await deps.authService.login(payload, req.ip ?? null);
      sendSuccess(res, 200, session);
    } catch (error) {
      next(error);
    }
  });

  router.post("/refresh", async (req, res, next) => {
    try {
      const parsed = refreshBodySchema.safeParse(req.body);
      if (!parsed.success) {
        throw new ValidationError(parsed.error.issues.map((issue) => issue.message).join("; "));
      }

      const payload: RefreshTokenRequestDto = {
        refreshToken: parsed.data.refreshToken,
      };

      const session = await deps.authService.refresh(payload, req.ip ?? null);
      sendSuccess(res, 200, session);
    } catch (error) {
      next(error);
    }
  });

  return router;
}
