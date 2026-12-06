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
  };
}

export type OrganizationRepository = ReturnType<typeof createOrganizationRepository>;
