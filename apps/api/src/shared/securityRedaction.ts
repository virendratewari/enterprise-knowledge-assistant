const SENSITIVE_METADATA_KEYS = new Set([
  "password",
  "passwordhash",
  "accesstoken",
  "refreshtoken",
  "token",
  "secret",
  "secretkey",
  "apikey",
  "authorization",
  "databaseurl",
  "privatekey",
  "credential",
  "credentials",
]);

/**
 * Redacts connection-string credentials, Bearer JWTs, and common inline secret assignments
 * before strings are emitted to HTTP error envelopes or structured logs.
 */
export function redactSensitiveText(input: string): string {
  return input
    .replace(/postgres(?:ql)?:\/\/[^/\s:@]+:[^/\s@]+@[^\s"']+/gi, "postgresql://[REDACTED]")
    .replace(
      /Bearer\s+[A-Za-z0-9\-_=]+\.[A-Za-z0-9\-_=]+\.?[A-Za-z0-9\-_=]*/gi,
      "Bearer [REDACTED]",
    )
    .replace(/Bearer\s+\S+/gi, "Bearer [REDACTED]")
    .replace(
      /\b(password|passwordHash|accessToken|access_token|refreshToken|refresh_token|jwt_secret|jwt_refresh_secret|apiKey|api_key|secret|token|authorization)\s*[:=]\s*("[^"]*"|'[^']*'|[^\s,;&]+)/gi,
      "$1=[REDACTED]",
    );
}

function sanitizeMetadataValue(value: unknown, depth: number): unknown {
  if (depth > 5) {
    return "[TRUNCATED]";
  }
  if (typeof value === "string") {
    return redactSensitiveText(value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeMetadataValue(item, depth + 1));
  }
  if (value !== null && typeof value === "object") {
    return sanitizeAuditMetadata(value as Record<string, unknown>, depth + 1);
  }
  return value;
}

/**
 * Recursively strips sensitive credential keys and scrubs inline secrets from audit metadata.
 */
export function sanitizeAuditMetadata(
  raw?: Record<string, unknown>,
  depth = 0,
): Record<string, unknown> {
  if (!raw) {
    return {};
  }
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (SENSITIVE_METADATA_KEYS.has(key.toLowerCase())) {
      continue;
    }
    clean[key] = sanitizeMetadataValue(value, depth);
  }
  return clean;
}
