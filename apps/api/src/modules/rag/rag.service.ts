import type {
  RagCitationDto,
  RagQueryRequestDto,
  RagQueryResponseData,
  RetrievalMode,
} from "@eka/shared";
import type { RequestAuthContext } from "../../middleware/requestContext.js";
import { LlmGenerationError, ValidationError } from "../../shared/errors.js";
import { normalizeExtractedText } from "../ingestion/textNormalizer.js";
import type { RetrievalService } from "../retrieval/retrieval.service.js";
import {
  INSUFFICIENT_EVIDENCE_PREFIX,
  assembleRagContext,
  buildRagPromptMessages,
} from "./contextAssembler.js";
import type { LlmChatMessage, LlmProvider } from "./llmProvider.js";

export const DEFAULT_INSUFFICIENT_EVIDENCE_MESSAGE = `${INSUFFICIENT_EVIDENCE_PREFIX} I could not find enough authorized evidence in your organization's indexed documents to answer this question reliably.`;

export interface RagServiceConfig {
  maxContextTokens: number;
  maxHistoryTurns: number;
  minEvidenceScore: number;
  temperature: number;
}

export interface RagServiceDeps {
  retrievalService: Pick<RetrievalService, "search">;
  llmProvider: LlmProvider;
  config: RagServiceConfig;
}

export interface RagAnswerOptions {
  history?: readonly LlmChatMessage[] | undefined;
  signal?: AbortSignal | undefined;
}

export interface PreparedRagPrompt {
  query: string;
  mode: RetrievalMode;
  retrievalMs: number;
  hasSufficientEvidence: boolean;
  contextTokens: number;
  citations: RagCitationDto[];
  messages: LlmChatMessage[];
}

export type RagStreamEvent =
  | {
      type: "meta";
      mode: RetrievalMode;
      model: string;
      citations: RagCitationDto[];
      insufficientEvidence: boolean;
    }
  | {
      type: "token";
      delta: string;
    }
  | {
      type: "complete";
      response: RagQueryResponseData;
    };

export function isInsufficientEvidenceAnswer(answer: string): boolean {
  const normalized = answer.trim().toLowerCase();
  return (
    normalized.startsWith(INSUFFICIENT_EVIDENCE_PREFIX.toLowerCase()) ||
    normalized.startsWith("i don't have enough information") ||
    normalized.startsWith("i do not have enough information") ||
    normalized.startsWith("i could not find enough authorized evidence")
  );
}

export function createRagService(deps: RagServiceDeps) {
  const { retrievalService, llmProvider, config } = deps;

  async function prepareQuestion(
    auth: RequestAuthContext,
    input: RagQueryRequestDto,
    options?: Pick<RagAnswerOptions, "history">,
  ): Promise<PreparedRagPrompt> {
    const normalizedQuery = normalizeExtractedText(input.query);
    if (normalizedQuery.length === 0) {
      throw new ValidationError("Question must not be empty");
    }

    const retrieval = await retrievalService.search(auth, {
      query: normalizedQuery,
      ...(input.mode !== undefined ? { mode: input.mode } : {}),
      ...(input.topK !== undefined ? { topK: input.topK } : {}),
      ...(input.minSimilarity !== undefined ? { minSimilarity: input.minSimilarity } : {}),
      ...(input.documentIds !== undefined ? { documentIds: input.documentIds } : {}),
    });

    const hasEvidence =
      retrieval.results.length > 0 &&
      retrieval.results.some((chunk) => {
        if (chunk.matchedBy?.includes("keyword")) {
          return true;
        }
        return chunk.similarity >= config.minEvidenceScore;
      });

    if (!hasEvidence) {
      return {
        query: retrieval.query,
        mode: retrieval.mode,
        retrievalMs: retrieval.latencyMs,
        hasSufficientEvidence: false,
        contextTokens: 0,
        citations: [],
        messages: [],
      };
    }

    const assembled = assembleRagContext({
      chunks: retrieval.results,
      maxContextTokens: config.maxContextTokens,
    });

    if (assembled.citations.length === 0) {
      return {
        query: retrieval.query,
        mode: retrieval.mode,
        retrievalMs: retrieval.latencyMs,
        hasSufficientEvidence: false,
        contextTokens: 0,
        citations: [],
        messages: [],
      };
    }

    const messages = buildRagPromptMessages({
      query: retrieval.query,
      contextText: assembled.contextText,
      history: options?.history,
      maxHistoryTurns: config.maxHistoryTurns,
    });

    return {
      query: retrieval.query,
      mode: retrieval.mode,
      retrievalMs: retrieval.latencyMs,
      hasSufficientEvidence: true,
      contextTokens: assembled.contextTokens,
      citations: assembled.citations,
      messages,
    };
  }

  return {
    prepareQuestion,

    async answerQuestion(
      auth: RequestAuthContext,
      input: RagQueryRequestDto,
      options?: RagAnswerOptions,
    ): Promise<RagQueryResponseData> {
      const totalStart = performance.now();
      const prepared = await prepareQuestion(auth, input, {
        history: options?.history,
      });

      if (!prepared.hasSufficientEvidence) {
        const totalMs = Math.round(performance.now() - totalStart);
        return {
          query: prepared.query,
          answer: DEFAULT_INSUFFICIENT_EVIDENCE_MESSAGE,
          insufficientEvidence: true,
          mode: prepared.mode,
          model: llmProvider.modelName,
          citations: [],
          tokenUsage: {
            promptTokens: 0,
            completionTokens: 0,
            totalTokens: 0,
            contextTokens: 0,
          },
          latencyMs: {
            retrievalMs: prepared.retrievalMs,
            generationMs: 0,
            totalMs,
          },
        };
      }

      const genStart = performance.now();
      const generated = await llmProvider.generateChat(prepared.messages, {
        temperature: config.temperature,
        signal: options?.signal,
      });
      const generationMs = Math.round(performance.now() - genStart);
      const totalMs = Math.round(performance.now() - totalStart);

      return {
        query: prepared.query,
        answer: generated.content,
        insufficientEvidence: isInsufficientEvidenceAnswer(generated.content),
        mode: prepared.mode,
        model: generated.model,
        citations: prepared.citations,
        tokenUsage: {
          promptTokens: generated.promptTokens,
          completionTokens: generated.completionTokens,
          totalTokens: generated.totalTokens,
          contextTokens: prepared.contextTokens,
        },
        latencyMs: {
          retrievalMs: prepared.retrievalMs,
          generationMs,
          totalMs,
        },
      };
    },

    async *streamQuestion(
      auth: RequestAuthContext,
      input: RagQueryRequestDto,
      options?: RagAnswerOptions,
    ): AsyncIterable<RagStreamEvent> {
      const totalStart = performance.now();
      const prepared = await prepareQuestion(auth, input, {
        history: options?.history,
      });

      if (!prepared.hasSufficientEvidence) {
        yield {
          type: "meta",
          mode: prepared.mode,
          model: llmProvider.modelName,
          citations: [],
          insufficientEvidence: true,
        };
        yield {
          type: "token",
          delta: DEFAULT_INSUFFICIENT_EVIDENCE_MESSAGE,
        };
        yield {
          type: "complete",
          response: {
            query: prepared.query,
            answer: DEFAULT_INSUFFICIENT_EVIDENCE_MESSAGE,
            insufficientEvidence: true,
            mode: prepared.mode,
            model: llmProvider.modelName,
            citations: [],
            tokenUsage: {
              promptTokens: 0,
              completionTokens: 0,
              totalTokens: 0,
              contextTokens: 0,
            },
            latencyMs: {
              retrievalMs: prepared.retrievalMs,
              generationMs: 0,
              totalMs: Math.round(performance.now() - totalStart),
            },
          },
        };
        return;
      }

      yield {
        type: "meta",
        mode: prepared.mode,
        model: llmProvider.modelName,
        citations: prepared.citations,
        insufficientEvidence: false,
      };

      const genStart = performance.now();
      let accumulated = "";
      let resolvedModel = llmProvider.modelName;
      let promptTokens = 0;
      let completionTokens = 0;

      for await (const chunk of llmProvider.streamChat(prepared.messages, {
        temperature: config.temperature,
        signal: options?.signal,
      })) {
        if (options?.signal?.aborted) {
          throw new LlmGenerationError("Generation aborted before completion");
        }
        if (chunk.model) {
          resolvedModel = chunk.model;
        }
        if (chunk.promptTokens !== undefined) {
          promptTokens = chunk.promptTokens;
        }
        if (chunk.completionTokens !== undefined) {
          completionTokens = chunk.completionTokens;
        }
        if (chunk.delta.length > 0) {
          accumulated += chunk.delta;
          yield {
            type: "token",
            delta: chunk.delta,
          };
        }
      }

      const finalAnswer = accumulated.trim();
      if (!finalAnswer) {
        throw new LlmGenerationError("Ollama chat stream returned empty content");
      }

      const generationMs = Math.round(performance.now() - genStart);
      const totalMs = Math.round(performance.now() - totalStart);

      yield {
        type: "complete",
        response: {
          query: prepared.query,
          answer: finalAnswer,
          insufficientEvidence: isInsufficientEvidenceAnswer(finalAnswer),
          mode: prepared.mode,
          model: resolvedModel,
          citations: prepared.citations,
          tokenUsage: {
            promptTokens,
            completionTokens,
            totalTokens: promptTokens + completionTokens,
            contextTokens: prepared.contextTokens,
          },
          latencyMs: {
            retrievalMs: prepared.retrievalMs,
            generationMs,
            totalMs,
          },
        },
      };
    },
  };
}

export type RagService = ReturnType<typeof createRagService>;
