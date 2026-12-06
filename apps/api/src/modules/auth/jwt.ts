import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { UnauthorizedError } from "../../shared/errors.js";

export type JwtTokenKind = "access" | "refresh";

export interface JwtClaimsPayload {
  sub: string;
  orgId: string;
  email: string;
  typ: JwtTokenKind;
  iat: number;
  exp: number;
  jti: string;
}

export interface JwtManagerConfig {
  accessSecret: string;
  refreshSecret: string;
  accessTtlSeconds: number;
  refreshTtlSeconds: number;
}

export interface SignUserTokensInput {
  userId: string;
  organizationId: string;
  email: string;
}

export interface SignedTokenPair {
  accessToken: string;
  refreshToken: string;
  expiresInSeconds: number;
}

function encodeBase64Url(value: string | Buffer): string {
  return Buffer.from(value).toString("base64url");
}

function decodeBase64UrlJson<T>(segment: string): T | null {
  try {
    const decoded = Buffer.from(segment, "base64url").toString("utf8");
    return JSON.parse(decoded) as T;
  } catch {
    return null;
  }
}

function signSegment(signingInput: string, secret: string): string {
  return createHmac("sha256", secret).update(signingInput).digest("base64url");
}

function signToken(
  payload: Omit<JwtClaimsPayload, "iat" | "exp" | "jti">,
  ttlSeconds: number,
  secret: string,
  nowEpochSeconds?: number,
): string {
  const iat = nowEpochSeconds ?? Math.floor(Date.now() / 1000);
  const fullPayload: JwtClaimsPayload = {
    ...payload,
    iat,
    exp: iat + ttlSeconds,
    jti: randomUUID(),
  };

  const encodedHeader = encodeBase64Url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const encodedPayload = encodeBase64Url(JSON.stringify(fullPayload));
  const signingInput = `${encodedHeader}.${encodedPayload}`;
  const signature = signSegment(signingInput, secret);
  return `${signingInput}.${signature}`;
}

function verifyTokenWithSecret(
  token: string,
  expectedKind: JwtTokenKind,
  secret: string,
  nowEpochSeconds?: number,
): JwtClaimsPayload {
  const parts = token.split(".");
  if (parts.length !== 3) {
    throw new UnauthorizedError("Invalid authentication token format");
  }

  const [encodedHeader, encodedPayload, providedSignature] = parts;
  if (!encodedHeader || !encodedPayload || !providedSignature) {
    throw new UnauthorizedError("Invalid authentication token format");
  }

  const header = decodeBase64UrlJson<{ alg?: unknown; typ?: unknown }>(encodedHeader);
  if (!header || header.alg !== "HS256" || header.typ !== "JWT") {
    throw new UnauthorizedError("Unsupported token header");
  }

  const expectedSignature = signSegment(`${encodedHeader}.${encodedPayload}`, secret);
  const providedBuf = Buffer.from(providedSignature, "utf8");
  const expectedBuf = Buffer.from(expectedSignature, "utf8");

  if (providedBuf.length !== expectedBuf.length || !timingSafeEqual(providedBuf, expectedBuf)) {
    throw new UnauthorizedError("Invalid token signature");
  }

  const payload = decodeBase64UrlJson<Partial<JwtClaimsPayload>>(encodedPayload);
  if (
    !payload ||
    typeof payload.sub !== "string" ||
    typeof payload.orgId !== "string" ||
    typeof payload.email !== "string" ||
    typeof payload.exp !== "number" ||
    typeof payload.iat !== "number" ||
    payload.typ !== expectedKind
  ) {
    throw new UnauthorizedError("Invalid token claims");
  }

  const now = nowEpochSeconds ?? Math.floor(Date.now() / 1000);
  if (payload.exp <= now) {
    throw new UnauthorizedError("Authentication token has expired");
  }

  return payload as JwtClaimsPayload;
}

export function createJwtTokenManager(config: JwtManagerConfig) {
  return {
    signUserTokenPair(input: SignUserTokensInput, nowEpochSeconds?: number): SignedTokenPair {
      const accessToken = signToken(
        {
          sub: input.userId,
          orgId: input.organizationId,
          email: input.email,
          typ: "access",
        },
        config.accessTtlSeconds,
        config.accessSecret,
        nowEpochSeconds,
      );

      const refreshToken = signToken(
        {
          sub: input.userId,
          orgId: input.organizationId,
          email: input.email,
          typ: "refresh",
        },
        config.refreshTtlSeconds,
        config.refreshSecret,
        nowEpochSeconds,
      );

      return {
        accessToken,
        refreshToken,
        expiresInSeconds: config.accessTtlSeconds,
      };
    },

    verifyAccessToken(token: string, nowEpochSeconds?: number): JwtClaimsPayload {
      return verifyTokenWithSecret(token, "access", config.accessSecret, nowEpochSeconds);
    },

    verifyRefreshToken(token: string, nowEpochSeconds?: number): JwtClaimsPayload {
      return verifyTokenWithSecret(token, "refresh", config.refreshSecret, nowEpochSeconds);
    },
  };
}

export type JwtTokenManager = ReturnType<typeof createJwtTokenManager>;
