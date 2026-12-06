import type {
  AddOrganizationMemberRequestDto,
  AuditLogListResponseData,
  DeleteDocumentPermissionResponseData,
  DocumentPermissionDto,
  DocumentPermissionListResponseData,
  GrantDocumentPermissionRequestDto,
  OrganizationMemberSummaryDto,
  OrganizationMembersListResponseData,
  RemoveOrganizationMemberResponseData,
  UpdateMemberRolesRequestDto,
} from "@eka/shared";
import { parseApiJson, type ClientAuthSession } from "./authApi";
import { authorizedFetch } from "./authSessionManager";

export async function listOrganizationMembers(
  session: ClientAuthSession,
  signal?: AbortSignal,
): Promise<OrganizationMembersListResponseData> {
  const response = await authorizedFetch(session, "/api/organizations/members", {
    ...(signal ? { signal } : {}),
  });
  return parseApiJson<OrganizationMembersListResponseData>(response);
}

export async function addOrganizationMember(
  session: ClientAuthSession,
  payload: AddOrganizationMemberRequestDto,
): Promise<OrganizationMemberSummaryDto> {
  const response = await authorizedFetch(session, "/api/organizations/members", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await parseApiJson<{ member: OrganizationMemberSummaryDto }>(response);
  return data.member;
}

export async function updateOrganizationMemberRoles(
  session: ClientAuthSession,
  userId: string,
  payload: UpdateMemberRolesRequestDto,
): Promise<OrganizationMemberSummaryDto> {
  const response = await authorizedFetch(
    session,
    `/api/organizations/members/${encodeURIComponent(userId)}/roles`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    },
  );
  const data = await parseApiJson<{ member: OrganizationMemberSummaryDto }>(response);
  return data.member;
}

export async function removeOrganizationMember(
  session: ClientAuthSession,
  userId: string,
): Promise<RemoveOrganizationMemberResponseData> {
  const response = await authorizedFetch(
    session,
    `/api/organizations/members/${encodeURIComponent(userId)}`,
    {
      method: "DELETE",
    },
  );
  return parseApiJson<RemoveOrganizationMemberResponseData>(response);
}

export async function listDocumentPermissions(
  session: ClientAuthSession,
  documentId: string,
  signal?: AbortSignal,
): Promise<DocumentPermissionListResponseData> {
  const response = await authorizedFetch(
    session,
    `/api/documents/${encodeURIComponent(documentId)}/permissions`,
    {
      ...(signal ? { signal } : {}),
    },
  );
  return parseApiJson<DocumentPermissionListResponseData>(response);
}

export async function grantDocumentPermission(
  session: ClientAuthSession,
  documentId: string,
  payload: GrantDocumentPermissionRequestDto,
): Promise<DocumentPermissionDto> {
  const response = await authorizedFetch(
    session,
    `/api/documents/${encodeURIComponent(documentId)}/permissions`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    },
  );
  const data = await parseApiJson<{ permission: DocumentPermissionDto }>(response);
  return data.permission;
}

export async function revokeDocumentPermission(
  session: ClientAuthSession,
  documentId: string,
  permissionId: string,
): Promise<DeleteDocumentPermissionResponseData> {
  const response = await authorizedFetch(
    session,
    `/api/documents/${encodeURIComponent(documentId)}/permissions/${encodeURIComponent(permissionId)}`,
    {
      method: "DELETE",
    },
  );
  return parseApiJson<DeleteDocumentPermissionResponseData>(response);
}

export async function listAuditLogs(
  session: ClientAuthSession,
  params: { action?: string; limit?: number } = {},
  signal?: AbortSignal,
): Promise<AuditLogListResponseData> {
  const query = new URLSearchParams();
  if (params.action && params.action.trim().length > 0) {
    query.set("action", params.action.trim());
  }
  if (params.limit !== undefined) {
    query.set("limit", String(params.limit));
  }
  const suffix = query.toString() ? `?${query.toString()}` : "";
  const response = await authorizedFetch(session, `/api/audit-logs${suffix}`, {
    ...(signal ? { signal } : {}),
  });
  return parseApiJson<AuditLogListResponseData>(response);
}
