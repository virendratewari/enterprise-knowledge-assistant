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

export type DocumentStatusType = "PENDING" | "PROCESSING" | "READY" | "FAILED";

export type IngestionJobStatusType = "QUEUED" | "PROCESSING" | "COMPLETED" | "FAILED";

export interface DocumentSummaryDto {
  id: string;
  organizationId: string;
  uploadedById: string;
  title: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  status: DocumentStatusType;
  isRestricted: boolean;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface IngestionJobSummaryDto {
  id: string;
  status: IngestionJobStatusType;
  attempts: number;
  errorMessage: string | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface UploadDocumentResponseData {
  document: DocumentSummaryDto;
  ingestionJob: {
    id: string;
    status: IngestionJobStatusType;
  };
}

export interface DocumentListResponseData {
  documents: DocumentSummaryDto[];
}

export interface DocumentStatusResponseData {
  documentId: string;
  status: DocumentStatusType;
  errorMessage: string | null;
  latestJob: IngestionJobSummaryDto | null;
}

export interface DeleteDocumentResponseData {
  deleted: true;
  documentId: string;
}

export interface IngestDocumentResponseData {
  documentId: string;
  jobId: string;
  status: DocumentStatusType;
  chunkCount: number;
  embeddedChunkCount: number;
  skipped: boolean;
  errorMessage: string | null;
}

export interface EnqueueIngestDocumentRequestDto {
  force?: boolean;
  async?: boolean;
}

export interface QueuedIngestionResponseData {
  documentId: string;
  jobId: string;
  status: DocumentStatusType;
  queued: true;
  queuePosition: number;
}

export interface IngestionQueueTelemetryDto {
  running: boolean;
  activeWorkers: number;
  maxConcurrency: number;
  queuedCount: number;
  maxQueueSize: number;
  enqueuedTotal: number;
  completedTotal: number;
  retriedTotal: number;
  failedTotal: number;
  rejectedBackpressureTotal: number;
  recoveredOnStartup: number;
  averageDurationMs: number;
}

export interface OrganizationIngestionStatsDto {
  queuedJobs: number;
  processingJobs: number;
  completedJobs: number;
  failedJobs: number;
}

export interface IngestionTelemetryResponseData {
  worker: IngestionQueueTelemetryDto;
  organization: OrganizationIngestionStatsDto;
}

export interface WorkspaceMemberProfile {
  userId: string;
  name: string;
  email: string;
  roles: string[];
}

export interface WorkspaceOrganizationOption {
  organizationId: string;
  name: string;
  slug: string;
  members: WorkspaceMemberProfile[];
}

export interface WorkspaceContextResponseData {
  organizations: WorkspaceOrganizationOption[];
}

export type RetrievalMode = "semantic" | "keyword" | "hybrid";

export interface RetrievalSearchRequestDto {
  query: string;
  mode?: RetrievalMode;
  topK?: number;
  minSimilarity?: number;
  documentIds?: string[];
  rerank?: boolean;
}

export interface RetrievedChunkDto {
  chunkId: string;
  documentId: string;
  documentTitle: string;
  documentOriginalName: string;
  chunkIndex: number;
  content: string;
  tokenCount: number;
  similarity: number;
  keywordScore?: number;
  hybridScore?: number;
  matchedBy?: Array<"vector" | "keyword">;
  metadata: Record<string, unknown>;
}

export interface RetrievalSearchResponseData {
  query: string;
  mode: RetrievalMode;
  topK: number;
  minSimilarity: number;
  latencyMs: number;
  results: RetrievedChunkDto[];
}

export interface RagCitationDto {
  citationIndex: number;
  chunkId: string;
  documentId: string;
  documentTitle: string;
  documentOriginalName: string;
  chunkIndex: number;
  similarity: number;
  keywordScore?: number;
  hybridScore?: number;
  excerpt: string;
}

export interface RagTokenUsageDto {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  contextTokens: number;
}

export interface RagQueryRequestDto {
  query: string;
  mode?: RetrievalMode;
  topK?: number;
  minSimilarity?: number;
  documentIds?: string[];
}

export interface RagQueryResponseData {
  query: string;
  answer: string;
  insufficientEvidence: boolean;
  mode: RetrievalMode;
  model: string;
  citations: RagCitationDto[];
  tokenUsage: RagTokenUsageDto;
  latencyMs: {
    retrievalMs: number;
    generationMs: number;
    totalMs: number;
  };
}

export type ChatMessageRoleType = "USER" | "ASSISTANT" | "SYSTEM";

export interface ChatSessionSummaryDto {
  id: string;
  organizationId: string;
  userId: string;
  title: string;
  messageCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface CreateChatSessionRequestDto {
  title?: string;
}

export interface CreateChatSessionResponseData {
  session: ChatSessionSummaryDto;
}

export interface ChatSessionListResponseData {
  sessions: ChatSessionSummaryDto[];
}

export interface DeleteChatSessionResponseData {
  deleted: true;
  sessionId: string;
}

export interface ChatMessageDto {
  id: string;
  sessionId: string;
  role: ChatMessageRoleType;
  content: string;
  citations: RagCitationDto[] | null;
  tokenUsage: RagTokenUsageDto | null;
  createdAt: string;
}

export interface ChatMessageListResponseData {
  session: ChatSessionSummaryDto;
  messages: ChatMessageDto[];
}

export interface SendChatMessageRequestDto {
  query: string;
  mode?: RetrievalMode;
  topK?: number;
  minSimilarity?: number;
  documentIds?: string[];
  stream?: boolean;
}

export interface SendChatMessageResponseData {
  sessionId: string;
  userMessage: ChatMessageDto;
  assistantMessage: ChatMessageDto;
  insufficientEvidence: boolean;
  mode: RetrievalMode;
  model: string;
  citations: RagCitationDto[];
  tokenUsage: RagTokenUsageDto;
  latencyMs: {
    retrievalMs: number;
    generationMs: number;
    totalMs: number;
  };
}

export interface AuthenticatedUserDto {
  id: string;
  email: string;
  name: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface UserOrganizationMembershipDto {
  organizationId: string;
  organizationName: string;
  organizationSlug: string;
  roles: string[];
}

export interface RegisterRequestDto {
  email: string;
  password: string;
  name: string;
  organizationName?: string;
}

export interface LoginRequestDto {
  email: string;
  password: string;
  organizationId?: string;
}

export interface RefreshTokenRequestDto {
  refreshToken: string;
}

export interface AuthTokensDto {
  accessToken: string;
  refreshToken: string;
  tokenType: "Bearer";
  expiresInSeconds: number;
}

export interface AuthSessionResponseData {
  user: AuthenticatedUserDto;
  activeOrganizationId: string;
  memberships: UserOrganizationMembershipDto[];
  tokens: AuthTokensDto;
}

export interface CurrentUserProfileResponseData {
  user: AuthenticatedUserDto;
  activeOrganizationId: string;
  roles: string[];
  memberships: UserOrganizationMembershipDto[];
}

export type RoleNameType = "ADMIN" | "MEMBER" | "VIEWER";

export type DocumentAccessLevelType = "READ" | "WRITE" | "ADMIN";

export interface DocumentPermissionDto {
  id: string;
  documentId: string;
  organizationId: string;
  userId: string | null;
  userEmail: string | null;
  userName: string | null;
  roleId: string | null;
  roleName: string | null;
  accessLevel: DocumentAccessLevelType;
  createdAt: string;
}

export interface GrantDocumentPermissionRequestDto {
  userId?: string;
  roleName?: RoleNameType;
  accessLevel?: DocumentAccessLevelType;
}

export interface DocumentPermissionListResponseData {
  documentId: string;
  permissions: DocumentPermissionDto[];
}

export interface DeleteDocumentPermissionResponseData {
  deleted: true;
  permissionId: string;
}

export interface OrganizationMemberSummaryDto {
  membershipId: string;
  userId: string;
  email: string;
  name: string;
  isActive: boolean;
  roles: string[];
  createdAt: string;
}

export interface OrganizationMembersListResponseData {
  organizationId: string;
  members: OrganizationMemberSummaryDto[];
}

export interface AddOrganizationMemberRequestDto {
  email: string;
  roleNames?: RoleNameType[];
}

export interface UpdateMemberRolesRequestDto {
  roleNames: RoleNameType[];
}

export interface RemoveOrganizationMemberResponseData {
  removed: true;
  userId: string;
  organizationId: string;
}

export interface AuditLogEntryDto {
  id: string;
  organizationId: string | null;
  userId: string | null;
  userEmail: string | null;
  userName: string | null;
  action: string;
  resourceType: string;
  resourceId: string | null;
  metadata: Record<string, unknown>;
  ipAddress: string | null;
  createdAt: string;
}

export interface AuditLogListResponseData {
  logs: AuditLogEntryDto[];
}

export interface RagEvalDatasetCaseDto {
  id: string;
  query: string;
  expectedDocumentIds: string[];
  expectedKeywords?: string[];
  expectInsufficientEvidence?: boolean;
}

export interface RagEvalCaseMetricsDto {
  caseId: string;
  query: string;
  mode: RetrievalMode;
  reranked: boolean;
  retrievedDocumentIds: string[];
  recallAtK: number;
  precisionAtK: number;
  reciprocalRank: number;
  retrievalMs: number;
  generationMs?: number;
  totalMs?: number;
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  insufficientEvidence?: boolean;
  keywordMatchRatio?: number;
}

export interface RagEvalLatencySummaryDto {
  avgRetrievalMs: number;
  p95RetrievalMs: number;
  avgGenerationMs: number;
  p95GenerationMs: number;
  avgTotalMs: number;
  p95TotalMs: number;
}

export interface RagEvalTokenSummaryDto {
  totalPromptTokens: number;
  totalCompletionTokens: number;
  totalTokens: number;
  avgTokensPerQuery: number;
}

export interface RagEvalReportDto {
  k: number;
  mode: RetrievalMode;
  rerank: boolean;
  includeGeneration: boolean;
  caseCount: number;
  recallAtK: number;
  precisionAtK: number;
  mrr: number;
  latency: RagEvalLatencySummaryDto;
  tokens: RagEvalTokenSummaryDto;
  cases: RagEvalCaseMetricsDto[];
}

export interface RunRagEvaluationRequestDto {
  mode?: RetrievalMode;
  topK?: number;
  rerank?: boolean;
  includeGeneration?: boolean;
  cases: RagEvalDatasetCaseDto[];
}
