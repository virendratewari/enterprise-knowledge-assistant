import type {
  ApiErrorResponse,
  ApiSuccessResponse,
  DeleteDocumentResponseData,
  DocumentListResponseData,
  DocumentStatusResponseData,
  DocumentSummaryDto,
  IngestDocumentResponseData,
  UploadDocumentResponseData,
  WorkspaceContextResponseData,
} from "@eka/shared";

export interface AuthContextHeaders {
  userId: string;
  organizationId: string;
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

function buildAuthHeaders(auth: AuthContextHeaders): Record<string, string> {
  return {
    "x-user-id": auth.userId,
    "x-organization-id": auth.organizationId,
  };
}

export async function fetchWorkspaceContext(
  signal?: AbortSignal,
): Promise<WorkspaceContextResponseData> {
  const response = await fetch("/api/workspace/context", {
    ...(signal ? { signal } : {}),
  });
  return parseJsonResponse<WorkspaceContextResponseData>(response);
}

export async function listDocuments(
  auth: AuthContextHeaders,
  signal?: AbortSignal,
): Promise<DocumentSummaryDto[]> {
  const response = await fetch("/api/documents", {
    headers: buildAuthHeaders(auth),
    ...(signal ? { signal } : {}),
  });
  const data = await parseJsonResponse<DocumentListResponseData>(response);
  return data.documents;
}

export async function uploadDocument(
  auth: AuthContextHeaders,
  params: {
    file: File;
    title?: string;
    isRestricted?: boolean;
  },
): Promise<UploadDocumentResponseData> {
  const formData = new FormData();
  formData.append("file", params.file);
  if (params.title && params.title.trim().length > 0) {
    formData.append("title", params.title.trim());
  }
  if (params.isRestricted !== undefined) {
    formData.append("isRestricted", params.isRestricted ? "true" : "false");
  }

  const response = await fetch("/api/documents/upload", {
    method: "POST",
    headers: buildAuthHeaders(auth),
    body: formData,
  });
  return parseJsonResponse<UploadDocumentResponseData>(response);
}

export async function ingestDocument(
  auth: AuthContextHeaders,
  documentId: string,
  force = false,
): Promise<IngestDocumentResponseData> {
  const response = await fetch(`/api/documents/${encodeURIComponent(documentId)}/ingest`, {
    method: "POST",
    headers: {
      ...buildAuthHeaders(auth),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ force }),
  });
  return parseJsonResponse<IngestDocumentResponseData>(response);
}

export async function getDocumentStatus(
  auth: AuthContextHeaders,
  documentId: string,
  signal?: AbortSignal,
): Promise<DocumentStatusResponseData> {
  const response = await fetch(`/api/documents/${encodeURIComponent(documentId)}/status`, {
    headers: buildAuthHeaders(auth),
    ...(signal ? { signal } : {}),
  });
  return parseJsonResponse<DocumentStatusResponseData>(response);
}

export async function deleteDocument(
  auth: AuthContextHeaders,
  documentId: string,
): Promise<DeleteDocumentResponseData> {
  const response = await fetch(`/api/documents/${encodeURIComponent(documentId)}`, {
    method: "DELETE",
    headers: buildAuthHeaders(auth),
  });
  return parseJsonResponse<DeleteDocumentResponseData>(response);
}
