import type {
  ChatMessage,
  ChatMessageRole,
  ChatSession,
  Prisma,
  PrismaClient,
} from "../../generated/prisma/client.js";

export interface CreateChatSessionInput {
  organizationId: string;
  userId: string;
  title: string;
}

export interface AppendChatMessageInput {
  sessionId: string;
  role: ChatMessageRole;
  content: string;
  citations?: Prisma.InputJsonValue;
  tokenUsage?: Prisma.InputJsonValue;
}

export interface AppendChatExchangeInput {
  sessionId: string;
  organizationId: string;
  userId: string;
  userContent: string;
  assistantContent: string;
  citations?: Prisma.InputJsonValue;
  tokenUsage?: Prisma.InputJsonValue;
}

export interface ChatSessionWithCount extends ChatSession {
  _count: {
    messages: number;
  };
}

export function createChatRepository(prisma: PrismaClient) {
  return {
    async createSession(input: CreateChatSessionInput): Promise<ChatSession> {
      return prisma.chatSession.create({
        data: {
          organizationId: input.organizationId,
          userId: input.userId,
          title: input.title,
        },
      });
    },

    async listSessionsForUser(organizationId: string, userId: string): Promise<ChatSession[]> {
      return prisma.chatSession.findMany({
        where: { organizationId, userId },
        orderBy: { updatedAt: "desc" },
      });
    },

    async listSessionsWithCountsForUser(
      organizationId: string,
      userId: string,
    ): Promise<ChatSessionWithCount[]> {
      return prisma.chatSession.findMany({
        where: { organizationId, userId },
        orderBy: { updatedAt: "desc" },
        include: {
          _count: {
            select: { messages: true },
          },
        },
      });
    },

    async findSessionForUser(
      sessionId: string,
      organizationId: string,
      userId: string,
    ): Promise<ChatSession | null> {
      return prisma.chatSession.findFirst({
        where: {
          id: sessionId,
          organizationId,
          userId,
        },
      });
    },

    async appendMessage(input: AppendChatMessageInput): Promise<ChatMessage> {
      return prisma.$transaction(async (tx) => {
        const message = await tx.chatMessage.create({
          data: {
            sessionId: input.sessionId,
            role: input.role,
            content: input.content,
            ...(input.citations !== undefined ? { citations: input.citations } : {}),
            ...(input.tokenUsage !== undefined ? { tokenUsage: input.tokenUsage } : {}),
          },
        });

        await tx.chatSession.update({
          where: { id: input.sessionId },
          data: { updatedAt: new Date() },
        });

        return message;
      });
    },

    async appendExchange(input: AppendChatExchangeInput): Promise<{
      userMessage: ChatMessage;
      assistantMessage: ChatMessage;
    } | null> {
      return prisma.$transaction(async (tx) => {
        const session = await tx.chatSession.findFirst({
          where: {
            id: input.sessionId,
            organizationId: input.organizationId,
            userId: input.userId,
          },
          select: { id: true },
        });
        if (!session) {
          return null;
        }

        const userTimestamp = new Date();
        const assistantTimestamp = new Date(userTimestamp.getTime() + 1);

        const userMessage = await tx.chatMessage.create({
          data: {
            sessionId: input.sessionId,
            role: "USER",
            content: input.userContent,
            createdAt: userTimestamp,
          },
        });

        const assistantMessage = await tx.chatMessage.create({
          data: {
            sessionId: input.sessionId,
            role: "ASSISTANT",
            content: input.assistantContent,
            createdAt: assistantTimestamp,
            ...(input.citations !== undefined ? { citations: input.citations } : {}),
            ...(input.tokenUsage !== undefined ? { tokenUsage: input.tokenUsage } : {}),
          },
        });

        await tx.chatSession.update({
          where: { id: input.sessionId },
          data: { updatedAt: assistantTimestamp },
        });

        return { userMessage, assistantMessage };
      });
    },

    async deleteSessionForUser(
      sessionId: string,
      organizationId: string,
      userId: string,
    ): Promise<boolean> {
      const deleted = await prisma.chatSession.deleteMany({
        where: {
          id: sessionId,
          organizationId,
          userId,
        },
      });
      return deleted.count > 0;
    },

    async listMessages(sessionId: string): Promise<ChatMessage[]> {
      return prisma.chatMessage.findMany({
        where: { sessionId },
        orderBy: { createdAt: "asc" },
      });
    },
  };
}

export type ChatRepository = ReturnType<typeof createChatRepository>;
