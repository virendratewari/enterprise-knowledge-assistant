export interface ApiErrorDetail {
  code: string;
  message: string;
  details?: unknown;
}

export interface ApiSuccessResponse<T> {
  success: true;
  data: T;
  timestamp: string;
}

export interface ApiErrorResponse {
  success: false;
  error: ApiErrorDetail;
  timestamp: string;
}

export interface HealthResponseData {
  status: "ok";
  service: string;
  environment: string;
  uptimeSeconds: number;
}

export interface DependencyCheckResult {
  status: "up" | "down";
  latencyMs: number;
  details?: Record<string, unknown>;
  error?: string;
}

export interface ReadinessResponseData {
  status: "ready" | "degraded";
  checks: {
    database: DependencyCheckResult;
    ollama: DependencyCheckResult;
  };
}
