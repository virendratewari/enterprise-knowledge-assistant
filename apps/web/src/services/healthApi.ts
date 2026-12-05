import type { ApiSuccessResponse, HealthResponseData, ReadinessResponseData } from "@eka/shared";

export interface SystemStatusSnapshot {
  health: ApiSuccessResponse<HealthResponseData> | null;
  readiness: ApiSuccessResponse<ReadinessResponseData> | null;
  readinessHttpStatus: number | null;
  error: string | null;
}

export async function fetchSystemStatus(): Promise<SystemStatusSnapshot> {
  try {
    const [healthRes, readyRes] = await Promise.all([fetch("/api/health"), fetch("/api/ready")]);

    const health = healthRes.ok
      ? ((await healthRes.json()) as ApiSuccessResponse<HealthResponseData>)
      : null;

    let readiness: ApiSuccessResponse<ReadinessResponseData> | null = null;
    try {
      readiness = (await readyRes.json()) as ApiSuccessResponse<ReadinessResponseData>;
    } catch {
      readiness = null;
    }

    return {
      health,
      readiness,
      readinessHttpStatus: readyRes.status,
      error: healthRes.ok ? null : `Health endpoint returned HTTP ${healthRes.status}`,
    };
  } catch (err) {
    return {
      health: null,
      readiness: null,
      readinessHttpStatus: null,
      error: err instanceof Error ? err.message : "Failed to reach API",
    };
  }
}
