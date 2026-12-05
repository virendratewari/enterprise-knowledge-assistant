import type { ApiErrorDetail, ApiErrorResponse } from "@eka/shared";
import type { NextFunction, Request, Response } from "express";
import { AppError, NotFoundError } from "../shared/errors.js";

export function notFoundHandler(req: Request, _res: Response, next: NextFunction): void {
  next(new NotFoundError(`Route not found: ${req.method} ${req.originalUrl}`));
}

export function createErrorHandler(isProduction: boolean) {
  return (err: unknown, _req: Request, res: Response, _next: NextFunction): void => {
    const isAppError = err instanceof AppError;
    const statusCode = isAppError ? err.statusCode : 500;
    const code = isAppError ? err.code : "INTERNAL_SERVER_ERROR";
    const message =
      isAppError || !isProduction
        ? err instanceof Error
          ? err.message
          : "Unexpected server error"
        : "An unexpected internal error occurred";

    if (!isAppError || !err.isOperational) {
      console.error(
        JSON.stringify({
          level: "error",
          code,
          message: err instanceof Error ? err.message : String(err),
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
