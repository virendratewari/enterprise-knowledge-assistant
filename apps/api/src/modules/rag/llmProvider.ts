import { LlmGenerationError } from "../../shared/errors.js";

export interface LlmChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface LlmGenerationOptions {
  temperature?: number | undefined;
  maxTokens?: number | undefined;
  signal?: AbortSignal | undefined;
}

export interface LlmGenerationResult {
  content: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface LlmStreamChunk {
  delta: string;
  done: boolean;
  model?: string;
  promptTokens?: number;
  completionTokens?: number;
}

export interface LlmProvider {
  readonly modelName: string;
  generateChat(
    messages: readonly LlmChatMessage[],
    options?: LlmGenerationOptions,
  ): Promise<LlmGenerationResult>;
  streamChat(
    messages: readonly LlmChatMessage[],
    options?: LlmGenerationOptions,
  ): AsyncIterable<LlmStreamChunk>;
}

export interface OllamaLlmConfig {
  baseUrl: string;
  modelName: string;
  timeoutMs: number;
  defaultTemperature: number;
}

interface OllamaChatApiResponse {
  model?: string;
  message?: {
    role?: string;
    content?: string;
  };
  done?: boolean;
  prompt_eval_count?: number;
  eval_count?: number;
  error?: string;
}

function createCombinedSignal(timeoutMs: number, externalSignal?: AbortSignal): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  if (!externalSignal) {
    return timeoutSignal;
  }
  return AbortSignal.any([timeoutSignal, externalSignal]);
}

function buildOllamaRequestBody(
  modelName: string,
  messages: readonly LlmChatMessage[],
  stream: boolean,
  temperature: number,
  maxTokens?: number,
): string {
  return JSON.stringify({
    model: modelName,
    messages: messages.map((m) => ({ role: m.role, content: m.content })),
    stream,
    options: {
      temperature,
      ...(maxTokens !== undefined ? { num_predict: maxTokens } : {}),
    },
  });
}

async function parseErrorDetail(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as OllamaChatApiResponse;
    if (body.error) {
      return body.error;
    }
  } catch {
    // Ignore non-JSON error responses
  }
  return `HTTP ${response.status}`;
}

export function createOllamaLlmProvider(config: OllamaLlmConfig): LlmProvider {
  const baseUrl = config.baseUrl.replace(/\/+$/, "");

  return {
    modelName: config.modelName,

    async generateChat(
      messages: readonly LlmChatMessage[],
      options?: LlmGenerationOptions,
    ): Promise<LlmGenerationResult> {
      const temperature = options?.temperature ?? config.defaultTemperature;

      let response: Response;
      try {
        response = await fetch(`${baseUrl}/api/chat`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: buildOllamaRequestBody(
            config.modelName,
            messages,
            false,
            temperature,
            options?.maxTokens,
          ),
          signal: createCombinedSignal(config.timeoutMs, options?.signal),
        });
      } catch (error) {
        if (error instanceof DOMException && error.name === "TimeoutError") {
          throw new LlmGenerationError(`Ollama chat request timed out after ${config.timeoutMs}ms`);
        }
        throw new LlmGenerationError(
          error instanceof Error ? error.message : "Failed to reach Ollama chat endpoint",
        );
      }

      if (!response.ok) {
        const detail = await parseErrorDetail(response);
        throw new LlmGenerationError(`Ollama chat request failed (${response.status}): ${detail}`);
      }

      const payload = (await response.json()) as OllamaChatApiResponse;
      if (payload.error) {
        throw new LlmGenerationError(`Ollama chat error: ${payload.error}`);
      }

      const content = payload.message?.content?.trim();
      if (!content) {
        throw new LlmGenerationError("Ollama chat response returned empty content");
      }

      const promptTokens = payload.prompt_eval_count ?? 0;
      const completionTokens = payload.eval_count ?? 0;

      return {
        content,
        model: payload.model ?? config.modelName,
        promptTokens,
        completionTokens,
        totalTokens: promptTokens + completionTokens,
      };
    },

    async *streamChat(
      messages: readonly LlmChatMessage[],
      options?: LlmGenerationOptions,
    ): AsyncIterable<LlmStreamChunk> {
      const temperature = options?.temperature ?? config.defaultTemperature;

      let response: Response;
      try {
        response = await fetch(`${baseUrl}/api/chat`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: buildOllamaRequestBody(
            config.modelName,
            messages,
            true,
            temperature,
            options?.maxTokens,
          ),
          signal: createCombinedSignal(config.timeoutMs, options?.signal),
        });
      } catch (error) {
        if (error instanceof DOMException && error.name === "TimeoutError") {
          throw new LlmGenerationError(`Ollama chat stream timed out after ${config.timeoutMs}ms`);
        }
        throw new LlmGenerationError(
          error instanceof Error ? error.message : "Failed to stream from Ollama chat endpoint",
        );
      }

      if (!response.ok) {
        const detail = await parseErrorDetail(response);
        throw new LlmGenerationError(`Ollama chat stream failed (${response.status}): ${detail}`);
      }

      if (!response.body) {
        throw new LlmGenerationError("Ollama chat stream returned no response body");
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) {
            break;
          }

          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";

          for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line) {
              continue;
            }
            const parsed = JSON.parse(line) as OllamaChatApiResponse;
            if (parsed.error) {
              throw new LlmGenerationError(`Ollama chat stream error: ${parsed.error}`);
            }

            const chunk: LlmStreamChunk = {
              delta: parsed.message?.content ?? "",
              done: Boolean(parsed.done),
              ...(parsed.model !== undefined ? { model: parsed.model } : {}),
              ...(parsed.prompt_eval_count !== undefined
                ? { promptTokens: parsed.prompt_eval_count }
                : {}),
              ...(parsed.eval_count !== undefined ? { completionTokens: parsed.eval_count } : {}),
            };
            yield chunk;
          }
        }

        const trailing = buffer.trim();
        if (trailing) {
          const parsed = JSON.parse(trailing) as OllamaChatApiResponse;
          if (parsed.error) {
            throw new LlmGenerationError(`Ollama chat stream error: ${parsed.error}`);
          }
          yield {
            delta: parsed.message?.content ?? "",
            done: Boolean(parsed.done),
            ...(parsed.model !== undefined ? { model: parsed.model } : {}),
            ...(parsed.prompt_eval_count !== undefined
              ? { promptTokens: parsed.prompt_eval_count }
              : {}),
            ...(parsed.eval_count !== undefined ? { completionTokens: parsed.eval_count } : {}),
          };
        }
      } finally {
        reader.releaseLock();
      }
    },
  };
}
