import { randomUUID } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { redactSensitiveText } from "../shared/securityRedaction.js";

export function requestLogger(req: Request, res: Response, next: NextFunction): void {
  const start = performance.now();
  const incomingId = req.header("x-request-id");
  const requestId = incomingId && incomingId.trim().length > 0 ? incomingId.trim() : randomUUID();

  res.setHeader("x-request-id", requestId);

  res.on("finish", () => {
    const durationMs = Math.round(performance.now() - start);
    const entry = {
      level: res.statusCode >= 500 ? "error" : "info",
      requestId,
      method: req.method,
      path: redactSensitiveText(req.originalUrl),
      statusCode: res.statusCode,
      durationMs,
      timestamp: new Date().toISOString(),
    };
    console.log(JSON.stringify(entry));
  });

  next();
}
