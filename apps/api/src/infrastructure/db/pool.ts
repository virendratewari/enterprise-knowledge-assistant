import type { DependencyCheckResult } from "@eka/shared";
import { Pool } from "pg";

export function createDatabasePool(connectionString: string): Pool {
  return new Pool({
    connectionString,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
  });
}

export type DependencyChecker = () => Promise<DependencyCheckResult>;

/**
 * Verifies PostgreSQL connectivity and confirms that the pgvector extension is installed.
 */
export function createDatabaseHealthChecker(pool: Pool): DependencyChecker {
  return async (): Promise<DependencyCheckResult> => {
    const start = performance.now();
    try {
      const result = await pool.query<{ extversion: string }>(
        "SELECT extversion FROM pg_extension WHERE extname = 'vector'",
      );
      const latencyMs = Math.round(performance.now() - start);
      const extensionRow = result.rows[0];

      if (!extensionRow) {
        return {
          status: "down",
          latencyMs,
          error: "pgvector extension is not installed in the target database",
        };
      }

      return {
        status: "up",
        latencyMs,
        details: {
          pgvectorVersion: extensionRow.extversion,
        },
      };
    } catch (error) {
      const latencyMs = Math.round(performance.now() - start);
      return {
        status: "down",
        latencyMs,
        error: error instanceof Error ? error.message : "Database connection failed",
      };
    }
  };
}
