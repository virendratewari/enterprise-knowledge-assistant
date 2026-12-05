import type { ApiSuccessResponse } from "@eka/shared";
import type { Response } from "express";

export function sendSuccess<T>(res: Response, statusCode: number, data: T): void {
  const payload: ApiSuccessResponse<T> = {
    success: true,
    data,
    timestamp: new Date().toISOString(),
  };
  res.status(statusCode).json(payload);
}
