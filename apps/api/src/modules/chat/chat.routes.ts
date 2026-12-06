import type { CreateChatSessionRequestDto, SendChatMessageRequestDto } from "@eka/shared";
import { Router, type Response } from "express";
import { z } from "zod";
import { requireContentWritePermission } from "../../middleware/rbac.js";
import { getAuthContext, type RequestContextResolver } from "../../middleware/requestContext.js";
import { AppError, ValidationError } from "../../shared/errors.js";
import { sendSuccess } from "../../shared/http.js";
import type { ChatService } from "./chat.service.js";

const sessionIdParamsSchema = z.object({
  id: z.string().uuid("Chat session ID must be a valid UUID"),
});

const createSessionBodySchema = z
  .object({
    title: z.string().trim().min(1, "Title cannot be empty").max(200).optional(),
  })
  .optional();

const sendMessageBodySchema = z.object({
  query: z.string().trim().min(1, "Query is required").max(2000, "Query is too long"),
  mode: z.enum(["semantic", "keyword", "hybrid"]).optional(),
  topK: z.number().int().min(1).max(100).optional(),
  minSimilarity: z.number().min(-1).max(1).optional(),
  documentIds: z.array(z.string().uuid()).max(50).optional(),
  stream: z.boolean().optional(),
});

export interface ChatRouterDeps {
  chatService: ChatService;
  resolveAuthContext: RequestContextResolver;
  isProduction?: boolean;
}

function parseSessionId(rawId: unknown): string {
  const result = sessionIdParamsSchema.safeParse({ id: rawId });
  if (!result.success) {
    throw new ValidationError(result.error.issues.map((issue) => issue.message).join("; "));
  }
  return result.data.id;
}

function writeSseEvent(res: Response, event: string, data: unknown): void {
  res.write(`event: ${event}\n`);
  res.write(`data: ${JSON.stringify(data)}\n\n`);
}

export function createChatRouter(deps: ChatRouterDeps): Router {
  const router = Router();
  const isProduction = deps.isProduction ?? false;

  router.use(deps.resolveAuthContext);

  router.post("/sessions", requireContentWritePermission, async (req, res, next) => {
    try {
      const auth = getAuthContext(res);
      const parsed = createSessionBodySchema.safeParse(req.body);
      if (!parsed.success) {
        throw new ValidationError(parsed.error.issues.map((issue) => issue.message).join("; "));
      }

      const payload: CreateChatSessionRequestDto = {
        ...(parsed.data?.title !== undefined ? { title: parsed.data.title } : {}),
      };
      const result = await deps.chatService.createSession(auth, payload);
      sendSuccess(res, 201, result);
    } catch (error) {
      next(error);
    }
  });

  router.get("/sessions", async (_req, res, next) => {
    try {
      const auth = getAuthContext(res);
      const result = await deps.chatService.listSessions(auth);
      sendSuccess(res, 200, result);
    } catch (error) {
      next(error);
    }
  });

  router.delete("/sessions/:id", requireContentWritePermission, async (req, res, next) => {
    try {
      const auth = getAuthContext(res);
      const sessionId = parseSessionId(req.params.id);
      const result = await deps.chatService.deleteSession(auth, sessionId);
      sendSuccess(res, 200, result);
    } catch (error) {
      next(error);
    }
  });

  router.get("/:id/messages", async (req, res, next) => {
    try {
      const auth = getAuthContext(res);
      const sessionId = parseSessionId(req.params.id);
      const result = await deps.chatService.listSessionMessages(auth, sessionId);
      sendSuccess(res, 200, result);
    } catch (error) {
      next(error);
    }
  });

  router.post("/:id/messages", async (req, res, next) => {
    try {
      const auth = getAuthContext(res);
      const sessionId = parseSessionId(req.params.id);
      const parsed = sendMessageBodySchema.safeParse(req.body);
      if (!parsed.success) {
        throw new ValidationError(parsed.error.issues.map((issue) => issue.message).join("; "));
      }

      const wantsStream =
        parsed.data.stream === true ||
        req.header("accept")?.toLowerCase().includes("text/event-stream") === true;

      const payload: SendChatMessageRequestDto = {
        query: parsed.data.query,
        ...(parsed.data.mode !== undefined ? { mode: parsed.data.mode } : {}),
        ...(parsed.data.topK !== undefined ? { topK: parsed.data.topK } : {}),
        ...(parsed.data.minSimilarity !== undefined
          ? { minSimilarity: parsed.data.minSimilarity }
          : {}),
        ...(parsed.data.documentIds !== undefined ? { documentIds: parsed.data.documentIds } : {}),
        ...(parsed.data.stream !== undefined ? { stream: parsed.data.stream } : {}),
      };

      if (!wantsStream) {
        const result = await deps.chatService.sendMessage(auth, sessionId, payload);
        sendSuccess(res, 200, result);
        return;
      }

      // Validate session & load history BEFORE committing to 200 text/event-stream headers
      const runStream = await deps.chatService.prepareMessageStream(auth, sessionId, payload);

      res.status(200);
      res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
      res.setHeader("Cache-Control", "no-cache, no-transform");
      res.setHeader("Connection", "keep-alive");
      res.setHeader("X-Accel-Buffering", "no");
      res.flushHeaders();

      const abortController = new AbortController();
      let finished = false;
      res.on("close", () => {
        if (!finished) {
          abortController.abort();
        }
      });

      try {
        for await (const event of runStream(abortController.signal)) {
          if (abortController.signal.aborted) {
            break;
          }
          if (event.type === "meta") {
            writeSseEvent(res, "meta", {
              sessionId: event.sessionId,
              mode: event.mode,
              model: event.model,
              citations: event.citations,
              insufficientEvidence: event.insufficientEvidence,
            });
          } else if (event.type === "token") {
            writeSseEvent(res, "token", { delta: event.delta });
          } else if (event.type === "done") {
            writeSseEvent(res, "done", event.data);
          }
        }
      } catch (streamError) {
        if (!abortController.signal.aborted && !res.writableEnded) {
          const isOperational = streamError instanceof AppError;
          const code = isOperational ? streamError.code : "INTERNAL_SERVER_ERROR";
          const message =
            isOperational || !isProduction
              ? streamError instanceof Error
                ? streamError.message
                : "Stream generation failed"
              : "An unexpected error occurred";
          writeSseEvent(res, "error", { code, message });
        }
      } finally {
        finished = true;
        if (!res.writableEnded) {
          res.end();
        }
      }
    } catch (error) {
      next(error);
    }
  });

  return router;
}
