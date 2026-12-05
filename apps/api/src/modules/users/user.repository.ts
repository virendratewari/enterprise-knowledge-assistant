import type { PrismaClient } from "../../generated/prisma/client.js";

export interface PublicUserRecord {
  id: string;
  email: string;
  name: string;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateUserInput {
  email: string;
  name: string;
  passwordHash: string;
}

const publicUserSelect = {
  id: true,
  email: true,
  name: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
} as const;

export function createUserRepository(prisma: PrismaClient) {
  return {
    async createUser(input: CreateUserInput): Promise<PublicUserRecord> {
      return prisma.user.create({
        data: {
          email: input.email.toLowerCase(),
          name: input.name,
          passwordHash: input.passwordHash,
        },
        select: publicUserSelect,
      });
    },

    async upsertUser(input: CreateUserInput): Promise<PublicUserRecord> {
      const normalizedEmail = input.email.toLowerCase();
      return prisma.user.upsert({
        where: { email: normalizedEmail },
        update: { name: input.name },
        create: {
          email: normalizedEmail,
          name: input.name,
          passwordHash: input.passwordHash,
        },
        select: publicUserSelect,
      });
    },

    async findById(id: string): Promise<PublicUserRecord | null> {
      return prisma.user.findUnique({
        where: { id },
        select: publicUserSelect,
      });
    },

    async findByEmailWithCredentials(email: string) {
      return prisma.user.findUnique({
        where: { email: email.toLowerCase() },
      });
    },
  };
}

export type UserRepository = ReturnType<typeof createUserRepository>;
