import type { NextFunction, Request, Response } from "express";
import { TooManyRequestsError } from "../shared/errors.js";

export interface RateLimitConfig {
  windowMs: number;
  maxRequests: number;
  keyPrefix: string;
  keyGenerator?: (req: Request, res: Response) => string;
  skip?: (req: Request) => boolean;
}

interface RateLimitBucket {
  count: number;
  resetAtMs: number;
}

function defaultKeyGenerator(req: Request, res: Response): string {
  const auth = res.locals.authContext as { userId?: string; organizationId?: string } | undefined;
  if (auth?.userId && auth?.organizationId) {
    return `${auth.organizationId}:${auth.userId}`;
  }
  const forwarded = req.header("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || req.ip || req.socket.remoteAddress || "unknown";
}

export function createRateLimiter(config: RateLimitConfig) {
  const buckets = new Map<string, RateLimitBucket>();

  return (req: Request, res: Response, next: NextFunction): void => {
    if (config.skip?.(req)) {
      next();
      return;
    }

    const now = Date.now();
    if (buckets.size > 2000) {
      for (const [k, b] of buckets.entries()) {
        if (b.resetAtMs <= now) {
          buckets.delete(k);
        }
      }
    }

    const identity = (config.keyGenerator ?? defaultKeyGenerator)(req, res);
    const key = `${config.keyPrefix}:${identity}`;
    const existing = buckets.get(key);

    let bucket: RateLimitBucket;
    if (!existing || existing.resetAtMs <= now) {
      bucket = {
        count: 1,
        resetAtMs: now + config.windowMs,
      };
      buckets.set(key, bucket);
    } else {
      existing.count += 1;
      bucket = existing;
    }

    const remaining = Math.max(0, config.maxRequests - bucket.count);
    const retryAfterSeconds = Math.max(1, Math.ceil((bucket.resetAtMs - now) / 1000));

    res.setHeader("X-RateLimit-Limit", String(config.maxRequests));
    res.setHeader("X-RateLimit-Remaining", String(remaining));
    res.setHeader("X-RateLimit-Reset", String(Math.ceil(bucket.resetAtMs / 1000)));

    if (bucket.count > config.maxRequests) {
      res.setHeader("Retry-After", String(retryAfterSeconds));
      next(
        new TooManyRequestsError(
          `Rate limit exceeded for ${config.keyPrefix}. Retry after ${retryAfterSeconds}s.`,
          { retryAfterSeconds, limit: config.maxRequests },
        ),
      );
      return;
    }

    next();
  };
}
