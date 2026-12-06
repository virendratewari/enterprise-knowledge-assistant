import type {
  ApiErrorResponse,
  ApiSuccessResponse,
  ChatMessageListResponseData,
  ChatSessionListResponseData,
  ChatSessionSummaryDto,
  CreateChatSessionResponseData,
  DeleteChatSessionResponseData,
  RagCitationDto,
  RetrievalMode,
  SendChatMessageRequestDto,
  SendChatMessageResponseData,
} from "@eka/shared";
import type { AuthContextHeaders } from "./documentsApi";

export interface ChatStreamMetaEvent {
  sessionId: string;
  mode: RetrievalMode;
  model: string;
  citations: RagCitationDto[];
  insufficientEvidence: boolean;
}

export interface StreamChatCallbacks {
  onMeta?: (meta: ChatStreamMetaEvent) => void;
  onToken?: (delta: string) => void;
  signal?: AbortSignal;
}

function buildAuthHeaders(auth: AuthContextHeaders): Record<string, string> {
  return {
    "x-user-id": auth.userId,
    "x-organization-id": auth.organizationId,
  };
}

async function parseJsonResponse<T>(response: Response): Promise<T> {
  const payload = (await response.json()) as ApiSuccessResponse<T> | ApiErrorResponse;
  if (!response.ok || !payload.success) {
    const message =
      !payload.success && payload.error?.message
        ? payload.error.message
        : `Request failed with HTTP ${response.status}`;
    throw new Error(message);
  }
  return payload.data;
}

export async function createChatSession(
  auth: AuthContextHeaders,
  title?: string,
  signal?: AbortSignal,
): Promise<ChatSessionSummaryDto> {
  const response = await fetch("/api/chat/sessions", {
    method: "POST",
    headers: {
      ...buildAuthHeaders(auth),
      "Content-Type": "application/json",
    },
    body: JSON.stringify(title && title.trim().length > 0 ? { title: title.trim() } : {}),
    ...(signal ? { signal } : {}),
  });
  const data = await parseJsonResponse<CreateChatSessionResponseData>(response);
  return data.session;
}

export async function listChatSessions(
  auth: AuthContextHeaders,
  signal?: AbortSignal,
): Promise<ChatSessionSummaryDto[]> {
  const response = await fetch("/api/chat/sessions", {
    headers: buildAuthHeaders(auth),
    ...(signal ? { signal } : {}),
  });
  const data = await parseJsonResponse<ChatSessionListResponseData>(response);
  return data.sessions;
}

export async function deleteChatSession(
  auth: AuthContextHeaders,
  sessionId: string,
): Promise<DeleteChatSessionResponseData> {
  const response = await fetch(`/api/chat/sessions/${encodeURIComponent(sessionId)}`, {
    method: "DELETE",
    headers: buildAuthHeaders(auth),
  });
  return parseJsonResponse<DeleteChatSessionResponseData>(response);
}

export async function listChatMessages(
  auth: AuthContextHeaders,
  sessionId: string,
  signal?: AbortSignal,
): Promise<ChatMessageListResponseData> {
  const response = await fetch(`/api/chat/${encodeURIComponent(sessionId)}/messages`, {
    headers: buildAuthHeaders(auth),
    ...(signal ? { signal } : {}),
  });
  return parseJsonResponse<ChatMessageListResponseData>(response);
}

export async function streamChatMessage(
  auth: AuthContextHeaders,
  sessionId: string,
  payload: SendChatMessageRequestDto,
  callbacks: StreamChatCallbacks = {},
): Promise<SendChatMessageResponseData> {
  const response = await fetch(`/api/chat/${encodeURIComponent(sessionId)}/messages`, {
    method: "POST",
    headers: {
      ...buildAuthHeaders(auth),
      "Content-Type": "application/json",
      Accept: "text/event-stream",
    },
    body: JSON.stringify({
      ...payload,
      stream: true,
    }),
    ...(callbacks.signal ? { signal: callbacks.signal } : {}),
  });

  if (!response.ok) {
    let errorMessage = `Request failed with HTTP ${response.status}`;
    try {
      const errBody = (await response.json()) as ApiErrorResponse;
      if (errBody.error?.message) {
        errorMessage = errBody.error.message;
      }
    } catch {
      // Ignore non-JSON error responses
    }
    throw new Error(errorMessage);
  }

  if (!response.body) {
    throw new Error("Streaming response body is unavailable");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let doneData: SendChatMessageResponseData | null = null;

  const processFrame = (rawFrame: string) => {
    const trimmed = rawFrame.trim();
    if (!trimmed) {
      return;
    }

    let eventName = "message";
    const dataLines: string[] = [];

    for (const line of trimmed.split("\n")) {
      if (line.startsWith("event:")) {
        eventName = line.slice("event:".length).trim();
      } else if (line.startsWith("data:")) {
        dataLines.push(line.slice("data:".length).trim());
      }
    }

    if (dataLines.length === 0) {
      return;
    }

    const parsed = JSON.parse(dataLines.join("\n")) as unknown;
    if (eventName === "meta") {
      callbacks.onMeta?.(parsed as ChatStreamMetaEvent);
    } else if (eventName === "token") {
      const tokenPayload = parsed as { delta?: string };
      if (typeof tokenPayload.delta === "string" && tokenPayload.delta.length > 0) {
        callbacks.onToken?.(tokenPayload.delta);
      }
    } else if (eventName === "done") {
      doneData = parsed as SendChatMessageResponseData;
    } else if (eventName === "error") {
      const errorPayload = parsed as { message?: string };
      throw new Error(errorPayload.message ?? "Streaming generation failed");
    }
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }

      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
      const frames = buffer.split("\n\n");
      buffer = frames.pop() ?? "";

      for (const frame of frames) {
        processFrame(frame);
      }
    }

    if (buffer.trim().length > 0) {
      processFrame(buffer);
    }
  } finally {
    reader.releaseLock();
  }

  if (!doneData) {
    throw new Error("Stream ended before final response was received");
  }

  return doneData;
}
