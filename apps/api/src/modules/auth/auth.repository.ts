import type { PrismaClient } from "../../generated/prisma/client.js";
import type { PublicUserRecord } from "../users/user.repository.js";

export interface RegisterAccountInput {
  email: string;
  name: string;
  passwordHash: string;
  organizationName: string;
  organizationSlug: string;
}

export interface RegisteredAccountRecord {
  user: PublicUserRecord;
  organization: {
    id: string;
    name: string;
    slug: string;
  };
  roles: string[];
}

export function createAuthRepository(prisma: PrismaClient) {
  return {
    async registerUserWithOrganization(
      input: RegisterAccountInput,
    ): Promise<RegisteredAccountRecord> {
      return prisma.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: {
            email: input.email.toLowerCase(),
            name: input.name,
            passwordHash: input.passwordHash,
          },
          select: {
            id: true,
            email: true,
            name: true,
            isActive: true,
            createdAt: true,
            updatedAt: true,
          },
        });

        const organization = await tx.organization.create({
          data: {
            name: input.organizationName,
            slug: input.organizationSlug,
          },
        });

        const adminRole = await tx.role.upsert({
          where: { name: "ADMIN" },
          update: {},
          create: {
            name: "ADMIN",
            description: "Organization administrator with full document and membership access",
          },
        });

        const membership = await tx.membership.create({
          data: {
            userId: user.id,
            organizationId: organization.id,
          },
        });

        await tx.membershipRole.create({
          data: {
            membershipId: membership.id,
            roleId: adminRole.id,
          },
        });

        return {
          user,
          organization: {
            id: organization.id,
            name: organization.name,
            slug: organization.slug,
          },
          roles: [adminRole.name],
        };
      });
    },
  };
}

export type AuthRepository = ReturnType<typeof createAuthRepository>;
