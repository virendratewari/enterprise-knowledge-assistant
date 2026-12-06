import type {
  ChatMessageDto,
  ChatSessionSummaryDto,
  RagCitationDto,
  RagTokenUsageDto,
  RetrievalMode,
} from "@eka/shared";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  createChatSession,
  deleteChatSession,
  listChatMessages,
  listChatSessions,
  streamChatMessage,
} from "../services/chatApi";
import type { AuthContextHeaders } from "../services/documentsApi";

export interface ChatStreamingState {
  active: boolean;
  query: string;
  partialAnswer: string;
  mode: RetrievalMode;
  model: string | null;
  citations: RagCitationDto[];
  insufficientEvidence: boolean;
}

export interface ChatTelemetrySummary {
  model: string;
  mode: RetrievalMode;
  latencyMs: {
    retrievalMs: number;
    generationMs: number;
    totalMs: number;
  };
  tokenUsage: RagTokenUsageDto;
}

const INITIAL_STREAMING_STATE: ChatStreamingState = {
  active: false,
  query: "",
  partialAnswer: "",
  mode: "hybrid",
  model: null,
  citations: [],
  insufficientEvidence: false,
};

function buildSessionTitleFromQuery(query: string): string {
  const cleaned = query.replace(/\s+/g, " ").trim();
  if (cleaned.length <= 56) {
    return cleaned;
  }
  return `${cleaned.slice(0, 53).trimEnd()}...`;
}

export function useChatWorkspace(auth: AuthContextHeaders | null) {
  const [sessions, setSessions] = useState<ChatSessionSummaryDto[]>([]);
  const [loadingSessions, setLoadingSessions] = useState(() => auth !== null);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessageDto[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [streamingState, setStreamingState] = useState<ChatStreamingState>(INITIAL_STREAMING_STATE);
  const [lastTelemetry, setLastTelemetry] = useState<ChatTelemetrySummary | null>(null);
  const [selectedCitation, setSelectedCitation] = useState<RagCitationDto | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const streamAbortRef = useRef<AbortController | null>(null);

  // Abort any in-flight SSE stream on unmount
  useEffect(() => {
    return () => {
      streamAbortRef.current?.abort();
    };
  }, []);

  // Load initial chat sessions and newest session messages when auth mounts
  useEffect(() => {
    if (!auth) {
      return;
    }

    let active = true;
    const controller = new AbortController();

    void listChatSessions(auth, controller.signal)
      .then(async (loadedSessions) => {
        if (!active) {
          return;
        }
        setSessions(loadedSessions);
        setLoadingSessions(false);
        setErrorMessage(null);

        const firstSession = loadedSessions[0];
        if (firstSession) {
          setActiveSessionId(firstSession.id);
          setLoadingMessages(true);
          try {
            const history = await listChatMessages(auth, firstSession.id, controller.signal);
            if (active) {
              setMessages(history.messages);
              setLoadingMessages(false);
            }
          } catch (msgErr) {
            if (active && !(msgErr instanceof DOMException && msgErr.name === "AbortError")) {
              setErrorMessage(
                msgErr instanceof Error ? msgErr.message : "Failed to load chat history",
              );
              setLoadingMessages(false);
            }
          }
        }
      })
      .catch((err) => {
        if (active && !(err instanceof DOMException && err.name === "AbortError")) {
          setErrorMessage(err instanceof Error ? err.message : "Failed to load chat sessions");
          setLoadingSessions(false);
        }
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [auth]);

  const stopStreaming = useCallback(() => {
    streamAbortRef.current?.abort();
    streamAbortRef.current = null;
    setStreamingState(INITIAL_STREAMING_STATE);
  }, []);

  const selectSession = useCallback(
    async (sessionId: string) => {
      if (!auth) {
        return;
      }
      streamAbortRef.current?.abort();
      streamAbortRef.current = null;
      setStreamingState(INITIAL_STREAMING_STATE);
      setActiveSessionId(sessionId);
      setSelectedCitation(null);
      setErrorMessage(null);
      setLoadingMessages(true);

      try {
        const data = await listChatMessages(auth, sessionId);
        setMessages(data.messages);
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : "Failed to load chat messages");
      } finally {
        setLoadingMessages(false);
      }
    },
    [auth],
  );

  const createNewSession = useCallback(
    async (title?: string) => {
      if (!auth) {
        return null;
      }
      streamAbortRef.current?.abort();
      streamAbortRef.current = null;
      setStreamingState(INITIAL_STREAMING_STATE);
      setErrorMessage(null);

      try {
        const created = await createChatSession(auth, title);
        setSessions((prev) => [created, ...prev]);
        setActiveSessionId(created.id);
        setMessages([]);
        setLastTelemetry(null);
        setSelectedCitation(null);
        return created;
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : "Failed to create chat session");
        return null;
      }
    },
    [auth],
  );

  const removeSession = useCallback(
    async (sessionId: string) => {
      if (!auth) {
        return;
      }
      setErrorMessage(null);
      try {
        await deleteChatSession(auth, sessionId);
        const remaining = sessions.filter((s) => s.id !== sessionId);
        setSessions(remaining);

        if (activeSessionId === sessionId) {
          const next = remaining[0] ?? null;
          setActiveSessionId(next?.id ?? null);
          setMessages([]);
          setSelectedCitation(null);
          setLastTelemetry(null);
          if (next) {
            setLoadingMessages(true);
            try {
              const data = await listChatMessages(auth, next.id);
              setMessages(data.messages);
            } finally {
              setLoadingMessages(false);
            }
          }
        }
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : "Failed to delete chat session");
      }
    },
    [auth, sessions, activeSessionId],
  );

  const submitQuestion = useCallback(
    async (params: { query: string; mode: RetrievalMode; documentIds?: string[] }) => {
      if (!auth) {
        return false;
      }

      const trimmedQuery = params.query.trim();
      if (trimmedQuery.length === 0) {
        setErrorMessage("Please enter a question before submitting.");
        return false;
      }

      streamAbortRef.current?.abort();
      const controller = new AbortController();
      streamAbortRef.current = controller;
      setErrorMessage(null);
      setSelectedCitation(null);

      let targetSessionId = activeSessionId;
      if (!targetSessionId) {
        try {
          const created = await createChatSession(
            auth,
            buildSessionTitleFromQuery(trimmedQuery),
            controller.signal,
          );
          targetSessionId = created.id;
          setSessions((prev) => [created, ...prev]);
          setActiveSessionId(created.id);
          setMessages([]);
        } catch (err) {
          if (!(err instanceof DOMException && err.name === "AbortError")) {
            setErrorMessage(err instanceof Error ? err.message : "Failed to start chat session");
          }
          return false;
        }
      }

      setStreamingState({
        active: true,
        query: trimmedQuery,
        partialAnswer: "",
        mode: params.mode,
        model: null,
        citations: [],
        insufficientEvidence: false,
      });

      try {
        const done = await streamChatMessage(
          auth,
          targetSessionId,
          {
            query: trimmedQuery,
            mode: params.mode,
            ...(params.documentIds && params.documentIds.length > 0
              ? { documentIds: params.documentIds }
              : {}),
          },
          {
            signal: controller.signal,
            onMeta: (meta) => {
              setStreamingState((prev) => ({
                ...prev,
                mode: meta.mode,
                model: meta.model,
                citations: meta.citations,
                insufficientEvidence: meta.insufficientEvidence,
              }));
            },
            onToken: (delta) => {
              setStreamingState((prev) => ({
                ...prev,
                partialAnswer: prev.partialAnswer + delta,
              }));
            },
          },
        );

        setStreamingState(INITIAL_STREAMING_STATE);
        setMessages((prev) => [...prev, done.userMessage, done.assistantMessage]);
        setLastTelemetry({
          model: done.model,
          mode: done.mode,
          latencyMs: done.latencyMs,
          tokenUsage: done.tokenUsage,
        });
        setSessions((prev) => {
          const updatedList = prev.map((session) =>
            session.id === targetSessionId
              ? {
                  ...session,
                  messageCount: (session.messageCount ?? 0) + 2,
                  updatedAt: done.assistantMessage.createdAt,
                }
              : session,
          );
          return [...updatedList].sort(
            (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
          );
        });
        return true;
      } catch (err) {
        setStreamingState(INITIAL_STREAMING_STATE);
        if (!(err instanceof DOMException && err.name === "AbortError")) {
          setErrorMessage(err instanceof Error ? err.message : "Failed to generate answer");
        }
        return false;
      } finally {
        if (streamAbortRef.current === controller) {
          streamAbortRef.current = null;
        }
      }
    },
    [auth, activeSessionId],
  );

  // Determine active citations shown in the right-hand Sources panel:
  // prefer in-flight streaming citations, otherwise the latest assistant message's citations.
  const latestCitations = useMemo<RagCitationDto[]>(() => {
    if (streamingState.active && streamingState.citations.length > 0) {
      return streamingState.citations;
    }
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const msg = messages[i];
      if (msg && msg.role === "ASSISTANT" && msg.citations && msg.citations.length > 0) {
        return msg.citations;
      }
    }
    return [];
  }, [streamingState.active, streamingState.citations, messages]);

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) ?? null,
    [sessions, activeSessionId],
  );

  return {
    sessions,
    activeSession,
    activeSessionId,
    loadingSessions,
    messages,
    loadingMessages,
    streamingState,
    lastTelemetry,
    latestCitations,
    selectedCitation,
    setSelectedCitation,
    errorMessage,
    clearError: () => setErrorMessage(null),
    selectSession,
    createNewSession,
    removeSession,
    submitQuestion,
    stopStreaming,
  };
}
