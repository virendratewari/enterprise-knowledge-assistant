import type { ApiErrorDetail, ApiErrorResponse } from "@eka/shared";
import type { NextFunction, Request, Response } from "express";
import multer from "multer";
import {
  AppError,
  NotFoundError,
  PayloadTooLargeError,
  ValidationError,
} from "../shared/errors.js";
import { redactSensitiveText } from "../shared/securityRedaction.js";

export function notFoundHandler(req: Request, _res: Response, next: NextFunction): void {
  next(new NotFoundError(`Route not found: ${req.method} ${req.originalUrl}`));
}

function normalizeError(err: unknown): unknown {
  if (err instanceof multer.MulterError) {
    if (err.code === "LIMIT_FILE_SIZE") {
      return new PayloadTooLargeError("Uploaded file exceeds the configured size limit");
    }
    return new ValidationError(err.message);
  }
  return err;
}

export function createErrorHandler(isProduction: boolean) {
  return (rawErr: unknown, _req: Request, res: Response, _next: NextFunction): void => {
    const err = normalizeError(rawErr);
    const isAppError = err instanceof AppError;
    const statusCode = isAppError ? err.statusCode : 500;
    const code = isAppError ? err.code : "INTERNAL_SERVER_ERROR";
    const rawMessage = err instanceof Error ? err.message : "Unexpected server error";
    const safeMessage = redactSensitiveText(rawMessage);
    const message =
      isAppError || !isProduction ? safeMessage : "An unexpected internal error occurred";

    if (!isAppError || !err.isOperational) {
      console.error(
        JSON.stringify({
          level: "error",
          code,
          message: safeMessage,
          timestamp: new Date().toISOString(),
        }),
      );
    }

    const errorDetail: ApiErrorDetail = {
      code,
      message,
    };

    if (isAppError && err.details !== undefined) {
      errorDetail.details = err.details;
    }

    const payload: ApiErrorResponse = {
      success: false,
      error: errorDetail,
      timestamp: new Date().toISOString(),
    };

    res.status(statusCode).json(payload);
  };
}
