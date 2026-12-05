import type { DependencyCheckResult } from "@eka/shared";

export interface OllamaModelInfo {
  name: string;
  model?: string;
}

interface OllamaTagsResponse {
  models?: OllamaModelInfo[];
}

export interface OllamaClientConfig {
  baseUrl: string;
  embedModel: string;
  chatModel: string;
  timeoutMs: number;
}

export interface AiProviderHealthClient {
  checkHealth(): Promise<DependencyCheckResult>;
}

function normalizeModelName(name: string): string {
  return name.includes(":") ? name : `${name}:latest`;
}

function hasModel(installedNames: Set<string>, expectedName: string): boolean {
  if (installedNames.has(expectedName)) {
    return true;
  }
  return installedNames.has(normalizeModelName(expectedName));
}

export function createOllamaClient(config: OllamaClientConfig): AiProviderHealthClient {
  const baseUrl = config.baseUrl.replace(/\/+$/, "");

  return {
    async checkHealth(): Promise<DependencyCheckResult> {
      const start = performance.now();
      try {
        const response = await fetch(`${baseUrl}/api/tags`, {
          method: "GET",
          signal: AbortSignal.timeout(config.timeoutMs),
        });
        const latencyMs = Math.round(performance.now() - start);

        if (!response.ok) {
          return {
            status: "down",
            latencyMs,
            error: `Ollama returned HTTP ${response.status}`,
          };
        }

        const payload = (await response.json()) as OllamaTagsResponse;
        const models = payload.models ?? [];
        const installedNames = new Set(models.map((item) => item.name));

        const missingModels: string[] = [];
        if (!hasModel(installedNames, config.embedModel)) {
          missingModels.push(config.embedModel);
        }
        if (!hasModel(installedNames, config.chatModel)) {
          missingModels.push(config.chatModel);
        }

        if (missingModels.length > 0) {
          return {
            status: "down",
            latencyMs,
            details: {
              baseUrl,
              missingModels,
            },
            error: `Required Ollama model(s) not installed: ${missingModels.join(", ")}`,
          };
        }

        return {
          status: "up",
          latencyMs,
          details: {
            baseUrl,
            embedModel: config.embedModel,
            chatModel: config.chatModel,
            installedModelCount: models.length,
          },
        };
      } catch (error) {
        const latencyMs = Math.round(performance.now() - start);
        return {
          status: "down",
          latencyMs,
          error: error instanceof Error ? error.message : "Ollama request failed",
        };
      }
    },
  };
}
