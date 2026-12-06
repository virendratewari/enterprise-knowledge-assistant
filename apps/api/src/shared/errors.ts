export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly details?: unknown;
  public readonly isOperational: boolean;

  constructor(
    message: string,
    statusCode: number,
    code: string,
    details?: unknown,
    isOperational = true,
  ) {
    super(message);
    this.name = new.target.name;
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
    this.isOperational = isOperational;
  }
}

export class ValidationError extends AppError {
  constructor(message: string, details?: unknown) {
    super(message, 400, "VALIDATION_ERROR", details);
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = "Authentication is required") {
    super(message, 401, "UNAUTHORIZED");
  }
}

export class ForbiddenError extends AppError {
  constructor(message = "You do not have permission to perform this action") {
    super(message, 403, "FORBIDDEN");
  }
}

export class NotFoundError extends AppError {
  constructor(message = "Resource not found") {
    super(message, 404, "NOT_FOUND");
  }
}

export class ConflictError extends AppError {
  constructor(message: string, details?: unknown) {
    super(message, 409, "CONFLICT", details);
  }
}

export class PayloadTooLargeError extends AppError {
  constructor(message = "Uploaded file exceeds the maximum allowed size") {
    super(message, 413, "PAYLOAD_TOO_LARGE");
  }
}

export class DocumentExtractionError extends AppError {
  constructor(message: string, details?: unknown) {
    super(message, 422, "DOCUMENT_EXTRACTION_FAILED", details);
  }
}

export class EmbeddingError extends AppError {
  constructor(message: string, details?: unknown) {
    super(message, 502, "EMBEDDING_FAILED", details);
  }
}

export class LlmGenerationError extends AppError {
  constructor(message: string, details?: unknown) {
    super(message, 502, "LLM_GENERATION_FAILED", details);
  }
}

export class TooManyRequestsError extends AppError {
  constructor(message = "Rate limit exceeded. Please retry later.", details?: unknown) {
    super(message, 429, "RATE_LIMIT_EXCEEDED", details);
  }
}

export class ServiceUnavailableError extends AppError {
  constructor(message: string, details?: unknown) {
    super(message, 503, "SERVICE_UNAVAILABLE", details);
  }
}
