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

    async listMessages(sessionId: string): Promise<ChatMessage[]> {
      return prisma.chatMessage.findMany({
        where: { sessionId },
        orderBy: { createdAt: "asc" },
      });
    },
  };
}

export type ChatRepository = ReturnType<typeof createChatRepository>;
