# API Endpoints (Phase 1)

All responses use a consistent JSON envelope defined in `@eka/shared`:

- Success: `{ "success": true, "data": ..., "timestamp": "..." }`
- Error: `{ "success": false, "error": { "code": "...", "message": "...", "details?": ... }, "timestamp": "..." }`

## `GET /api/health`

Liveness check indicating the Express API process is running.

- **200 OK:**
  ```json
  {
    "success": true,
    "data": {
      "status": "ok",
      "service": "@eka/api",
      "environment": "development",
      "uptimeSeconds": 12
    },
    "timestamp": "2026-12-06T00:00:00.000Z"
  }
  ```

## `GET /api/ready`

Readiness check verifying:

1. PostgreSQL connectivity and `vector` (`pgvector`) extension availability.
2. Ollama HTTP reachability and presence of configured `OLLAMA_EMBED_MODEL` and `OLLAMA_CHAT_MODEL`.

- **200 OK** when all dependencies report `"up"` (`data.status = "ready"`).
- **503 Service Unavailable** when any dependency reports `"down"` (`data.status = "degraded"`).
