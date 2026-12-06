import type {
  DeleteDocumentResponseData,
  DocumentListResponseData,
  DocumentStatusResponseData,
  DocumentSummaryDto,
  IngestDocumentResponseData,
  UploadDocumentResponseData,
} from "@eka/shared";
import { parseApiJson, type ClientAuthSession } from "./authApi";
import { authorizedFetch } from "./authSessionManager";

export async function listDocuments(
  auth: ClientAuthSession,
  signal?: AbortSignal,
): Promise<DocumentSummaryDto[]> {
  const response = await authorizedFetch(auth, "/api/documents", {
    ...(signal ? { signal } : {}),
  });
  const data = await parseApiJson<DocumentListResponseData>(response);
  return data.documents;
}

export async function uploadDocument(
  auth: ClientAuthSession,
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

  const response = await authorizedFetch(auth, "/api/documents/upload", {
    method: "POST",
    body: formData,
  });
  return parseApiJson<UploadDocumentResponseData>(response);
}

export async function ingestDocument(
  auth: ClientAuthSession,
  documentId: string,
  force = false,
): Promise<IngestDocumentResponseData> {
  const response = await authorizedFetch(
    auth,
    `/api/documents/${encodeURIComponent(documentId)}/ingest`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ force }),
    },
  );
  return parseApiJson<IngestDocumentResponseData>(response);
}

export async function getDocumentStatus(
  auth: ClientAuthSession,
  documentId: string,
  signal?: AbortSignal,
): Promise<DocumentStatusResponseData> {
  const response = await authorizedFetch(
    auth,
    `/api/documents/${encodeURIComponent(documentId)}/status`,
    {
      ...(signal ? { signal } : {}),
    },
  );
  return parseApiJson<DocumentStatusResponseData>(response);
}

export async function deleteDocument(
  auth: ClientAuthSession,
  documentId: string,
): Promise<DeleteDocumentResponseData> {
  const response = await authorizedFetch(auth, `/api/documents/${encodeURIComponent(documentId)}`, {
    method: "DELETE",
  });
  return parseApiJson<DeleteDocumentResponseData>(response);
}
