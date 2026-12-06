import type {
  ChatMessageDto,
  ChatMessageListResponseData,
  ChatSessionListResponseData,
  ChatSessionSummaryDto,
  CreateChatSessionRequestDto,
  CreateChatSessionResponseData,
  DeleteChatSessionResponseData,
  RagCitationDto,
  RagTokenUsageDto,
  RetrievalMode,
  SendChatMessageRequestDto,
  SendChatMessageResponseData,
} from "@eka/shared";
import type { Prisma } from "../../generated/prisma/client.js";
import type { ChatMessage, ChatSession } from "../../generated/prisma/client.js";
import type { RequestAuthContext } from "../../middleware/requestContext.js";
import { NotFoundError, ValidationError } from "../../shared/errors.js";
import { normalizeExtractedText } from "../ingestion/textNormalizer.js";
import type { LlmChatMessage } from "../rag/llmProvider.js";
import type { RagService, RagStreamEvent } from "../rag/rag.service.js";
import type { ChatRepository, ChatSessionWithCount } from "./chat.repository.js";

const DEFAULT_SESSION_TITLE = "New Chat Session";

export interface ChatServiceDeps {
  chatRepo: ChatRepository;
  ragService: Pick<RagService, "answerQuestion" | "streamQuestion">;
}

export type ChatStreamEvent =
  | {
      type: "meta";
      sessionId: string;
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
      type: "done";
      data: SendChatMessageResponseData;
    };

function mapSessionSummary(session: ChatSession | ChatSessionWithCount): ChatSessionSummaryDto {
  return {
    id: session.id,
    organizationId: session.organizationId,
    userId: session.userId,
    title: session.title,
    ...("_count" in session ? { messageCount: session._count.messages } : {}),
    createdAt: session.createdAt.toISOString(),
    updatedAt: session.updatedAt.toISOString(),
  };
}

function mapChatMessage(message: ChatMessage): ChatMessageDto {
  return {
    id: message.id,
    sessionId: message.sessionId,
    role: message.role,
    content: message.content,
    citations: Array.isArray(message.citations)
      ? (message.citations as unknown as RagCitationDto[])
      : null,
    tokenUsage:
      message.tokenUsage &&
      typeof message.tokenUsage === "object" &&
      !Array.isArray(message.tokenUsage)
        ? (message.tokenUsage as unknown as RagTokenUsageDto)
        : null,
    createdAt: message.createdAt.toISOString(),
  };
}

function toLlmHistory(messages: readonly ChatMessage[]): LlmChatMessage[] {
  return messages
    .filter((msg) => msg.role === "USER" || msg.role === "ASSISTANT")
    .map((msg) => ({
      role: msg.role === "USER" ? "user" : "assistant",
      content: msg.content,
    }));
}

export function createChatService(deps: ChatServiceDeps) {
  const { chatRepo, ragService } = deps;

  async function requireAuthorizedSession(
    auth: RequestAuthContext,
    sessionId: string,
  ): Promise<ChatSession> {
    const session = await chatRepo.findSessionForUser(sessionId, auth.organizationId, auth.userId);
    if (!session) {
      throw new NotFoundError("Chat session not found");
    }
    return session;
  }

  function normalizeQuestion(rawQuery: string): string {
    const normalized = normalizeExtractedText(rawQuery);
    if (normalized.length === 0) {
      throw new ValidationError("Message query must not be empty");
    }
    return normalized;
  }

  return {
    async createSession(
      auth: RequestAuthContext,
      input: CreateChatSessionRequestDto,
    ): Promise<CreateChatSessionResponseData> {
      const normalizedTitle = input.title ? normalizeExtractedText(input.title) : "";
      const title = normalizedTitle.length > 0 ? normalizedTitle : DEFAULT_SESSION_TITLE;

      const session = await chatRepo.createSession({
        organizationId: auth.organizationId,
        userId: auth.userId,
        title,
      });

      return {
        session: mapSessionSummary({
          ...session,
          _count: { messages: 0 },
        }),
      };
    },

    async listSessions(auth: RequestAuthContext): Promise<ChatSessionListResponseData> {
      const sessions = await chatRepo.listSessionsWithCountsForUser(
        auth.organizationId,
        auth.userId,
      );
      return {
        sessions: sessions.map(mapSessionSummary),
      };
    },

    async listSessionMessages(
      auth: RequestAuthContext,
      sessionId: string,
    ): Promise<ChatMessageListResponseData> {
      const session = await requireAuthorizedSession(auth, sessionId);
      const messages = await chatRepo.listMessages(session.id);

      return {
        session: mapSessionSummary({
          ...session,
          _count: { messages: messages.length },
        }),
        messages: messages.map(mapChatMessage),
      };
    },

    async deleteSession(
      auth: RequestAuthContext,
      sessionId: string,
    ): Promise<DeleteChatSessionResponseData> {
      const deleted = await chatRepo.deleteSessionForUser(
        sessionId,
        auth.organizationId,
        auth.userId,
      );
      if (!deleted) {
        throw new NotFoundError("Chat session not found");
      }
      return {
        deleted: true,
        sessionId,
      };
    },

    async sendMessage(
      auth: RequestAuthContext,
      sessionId: string,
      input: SendChatMessageRequestDto,
      options?: { signal?: AbortSignal | undefined },
    ): Promise<SendChatMessageResponseData> {
      const normalizedQuery = normalizeQuestion(input.query);
      const session = await requireAuthorizedSession(auth, sessionId);
      const existingMessages = await chatRepo.listMessages(session.id);
      const history = toLlmHistory(existingMessages);

      // Run retrieval & LLM generation BEFORE mutating DB history so failures/timeouts leave history clean.
      const ragResult = await ragService.answerQuestion(
        auth,
        {
          query: normalizedQuery,
          ...(input.mode !== undefined ? { mode: input.mode } : {}),
          ...(input.topK !== undefined ? { topK: input.topK } : {}),
          ...(input.minSimilarity !== undefined ? { minSimilarity: input.minSimilarity } : {}),
          ...(input.documentIds !== undefined ? { documentIds: input.documentIds } : {}),
        },
        {
          history,
          signal: options?.signal,
        },
      );

      const persisted = await chatRepo.appendExchange({
        sessionId: session.id,
        organizationId: auth.organizationId,
        userId: auth.userId,
        userContent: ragResult.query,
        assistantContent: ragResult.answer,
        citations: ragResult.citations as unknown as Prisma.InputJsonValue,
        tokenUsage: ragResult.tokenUsage as unknown as Prisma.InputJsonValue,
      });

      if (!persisted) {
        throw new NotFoundError("Chat session not found");
      }

      return {
        sessionId: session.id,
        userMessage: mapChatMessage(persisted.userMessage),
        assistantMessage: mapChatMessage(persisted.assistantMessage),
        insufficientEvidence: ragResult.insufficientEvidence,
        mode: ragResult.mode,
        model: ragResult.model,
        citations: ragResult.citations,
        tokenUsage: ragResult.tokenUsage,
        latencyMs: ragResult.latencyMs,
      };
    },

    /**
     * Validates session access and prepares an SSE event stream that persists the exchange
     * only if generation finishes cleanly without abort, timeout, or LLM errors.
     */
    async prepareMessageStream(
      auth: RequestAuthContext,
      sessionId: string,
      input: SendChatMessageRequestDto,
    ): Promise<(signal?: AbortSignal) => AsyncIterable<ChatStreamEvent>> {
      const normalizedQuery = normalizeQuestion(input.query);
      const session = await requireAuthorizedSession(auth, sessionId);
      const existingMessages = await chatRepo.listMessages(session.id);
      const history = toLlmHistory(existingMessages);

      return async function* (signal?: AbortSignal): AsyncIterable<ChatStreamEvent> {
        let completedResponse: RagStreamEvent | null = null;

        for await (const event of ragService.streamQuestion(
          auth,
          {
            query: normalizedQuery,
            ...(input.mode !== undefined ? { mode: input.mode } : {}),
            ...(input.topK !== undefined ? { topK: input.topK } : {}),
            ...(input.minSimilarity !== undefined ? { minSimilarity: input.minSimilarity } : {}),
            ...(input.documentIds !== undefined ? { documentIds: input.documentIds } : {}),
          },
          {
            history,
            signal,
          },
        )) {
          if (event.type === "meta") {
            yield {
              type: "meta",
              sessionId: session.id,
              mode: event.mode,
              model: event.model,
              citations: event.citations,
              insufficientEvidence: event.insufficientEvidence,
            };
          } else if (event.type === "token") {
            yield {
              type: "token",
              delta: event.delta,
            };
          } else if (event.type === "complete") {
            completedResponse = event;
          }
        }

        if (!completedResponse || completedResponse.type !== "complete" || signal?.aborted) {
          return;
        }

        const ragResult = completedResponse.response;
        const persisted = await chatRepo.appendExchange({
          sessionId: session.id,
          organizationId: auth.organizationId,
          userId: auth.userId,
          userContent: ragResult.query,
          assistantContent: ragResult.answer,
          citations: ragResult.citations as unknown as Prisma.InputJsonValue,
          tokenUsage: ragResult.tokenUsage as unknown as Prisma.InputJsonValue,
        });

        if (!persisted) {
          throw new NotFoundError("Chat session not found");
        }

        yield {
          type: "done",
          data: {
            sessionId: session.id,
            userMessage: mapChatMessage(persisted.userMessage),
            assistantMessage: mapChatMessage(persisted.assistantMessage),
            insufficientEvidence: ragResult.insufficientEvidence,
            mode: ragResult.mode,
            model: ragResult.model,
            citations: ragResult.citations,
            tokenUsage: ragResult.tokenUsage,
            latencyMs: ragResult.latencyMs,
          },
        };
      };
    },
  };
}

export type ChatService = ReturnType<typeof createChatService>;
