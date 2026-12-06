import type {
  Membership,
  MembershipRole,
  Organization,
  PrismaClient,
  Role,
} from "../../generated/prisma/client.js";

export interface CreateOrganizationInput {
  name: string;
  slug: string;
}

export interface EnsureRoleInput {
  name: string;
  description?: string;
}

export function createOrganizationRepository(prisma: PrismaClient) {
  return {
    async ensureRole(input: EnsureRoleInput): Promise<Role> {
      return prisma.role.upsert({
        where: { name: input.name },
        update: input.description !== undefined ? { description: input.description } : {},
        create: {
          name: input.name,
          description: input.description ?? null,
        },
      });
    },

    async createOrganization(input: CreateOrganizationInput): Promise<Organization> {
      return prisma.organization.create({
        data: {
          name: input.name,
          slug: input.slug,
        },
      });
    },

    async upsertOrganization(input: CreateOrganizationInput): Promise<Organization> {
      return prisma.organization.upsert({
        where: { slug: input.slug },
        update: { name: input.name },
        create: {
          name: input.name,
          slug: input.slug,
        },
      });
    },

    async findBySlug(slug: string): Promise<Organization | null> {
      return prisma.organization.findUnique({ where: { slug } });
    },

    async findById(id: string): Promise<Organization | null> {
      return prisma.organization.findUnique({ where: { id } });
    },

    async ensureMembership(userId: string, organizationId: string): Promise<Membership> {
      return prisma.membership.upsert({
        where: {
          userId_organizationId: {
            userId,
            organizationId,
          },
        },
        update: {},
        create: {
          userId,
          organizationId,
        },
      });
    },

    async assignRole(membershipId: string, roleId: string): Promise<MembershipRole> {
      return prisma.membershipRole.upsert({
        where: {
          membershipId_roleId: {
            membershipId,
            roleId,
          },
        },
        update: {},
        create: {
          membershipId,
          roleId,
        },
      });
    },

    async findRoleByName(name: string): Promise<Role | null> {
      return prisma.role.findUnique({ where: { name } });
    },

    async getUserMembership(userId: string, organizationId: string) {
      return prisma.membership.findUnique({
        where: {
          userId_organizationId: {
            userId,
            organizationId,
          },
        },
        include: {
          membershipRoles: {
            include: { role: true },
          },
        },
      });
    },

    async listUserMemberships(userId: string) {
      return prisma.membership.findMany({
        where: { userId },
        orderBy: { createdAt: "asc" },
        include: {
          organization: true,
          membershipRoles: {
            include: { role: true },
          },
        },
      });
    },

    async listMembersForOrganization(organizationId: string) {
      return prisma.membership.findMany({
        where: { organizationId },
        orderBy: { createdAt: "asc" },
        include: {
          user: {
            select: {
              id: true,
              email: true,
              name: true,
              isActive: true,
            },
          },
          membershipRoles: {
            include: { role: true },
          },
        },
      });
    },

    async replaceMembershipRoles(membershipId: string, roleIds: readonly string[]): Promise<void> {
      await prisma.$transaction(async (tx) => {
        await tx.membershipRole.deleteMany({
          where: { membershipId },
        });
        if (roleIds.length > 0) {
          await tx.membershipRole.createMany({
            data: roleIds.map((roleId) => ({
              membershipId,
              roleId,
            })),
            skipDuplicates: true,
          });
        }
      });
    },

    async removeMembership(userId: string, organizationId: string): Promise<boolean> {
      const deleted = await prisma.membership.deleteMany({
        where: {
          userId,
          organizationId,
        },
      });
      return deleted.count > 0;
    },
  };
}

export type OrganizationRepository = ReturnType<typeof createOrganizationRepository>;
