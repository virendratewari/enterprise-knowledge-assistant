import type {
  AddOrganizationMemberRequestDto,
  OrganizationMemberSummaryDto,
  OrganizationMembersListResponseData,
  RemoveOrganizationMemberResponseData,
  RoleNameType,
  UpdateMemberRolesRequestDto,
} from "@eka/shared";
import type { RequestAuthContext } from "../../middleware/requestContext.js";
import { ConflictError, NotFoundError, ValidationError } from "../../shared/errors.js";
import type { AuditService } from "../audit/audit.service.js";
import type { UserRepository } from "../users/user.repository.js";
import type { OrganizationRepository } from "./organization.repository.js";

const ROLE_DESCRIPTIONS: Record<RoleNameType, string> = {
  ADMIN: "Organization administrator with full document, membership, and audit access",
  MEMBER: "Standard organization member with upload, retrieval, and chat access",
  VIEWER: "Read-only knowledge consumer",
};

export interface OrganizationServiceDeps {
  orgRepo: Pick<
    OrganizationRepository,
    | "ensureRole"
    | "ensureMembership"
    | "getUserMembership"
    | "listMembersForOrganization"
    | "replaceMembershipRoles"
    | "removeMembership"
  >;
  userRepo: Pick<UserRepository, "findByEmailWithCredentials">;
  auditService?: Pick<AuditService, "recordEvent">;
}

export function createOrganizationService(deps: OrganizationServiceDeps) {
  const { orgRepo, userRepo, auditService } = deps;

  async function resolveRoleIds(roleNames: readonly RoleNameType[]): Promise<string[]> {
    const uniqueNames = Array.from(new Set(roleNames));
    if (uniqueNames.length === 0) {
      throw new ValidationError("At least one role must be assigned");
    }
    const roles = await Promise.all(
      uniqueNames.map((name) =>
        orgRepo.ensureRole({
          name,
          description: ROLE_DESCRIPTIONS[name],
        }),
      ),
    );
    return roles.map((r) => r.id);
  }

  function mapMemberRow(row: {
    id: string;
    userId: string;
    createdAt: Date;
    user: { id: string; email: string; name: string; isActive: boolean };
    membershipRoles: Array<{ role: { name: string } }>;
  }): OrganizationMemberSummaryDto {
    return {
      membershipId: row.id,
      userId: row.userId,
      email: row.user.email,
      name: row.user.name,
      isActive: row.user.isActive,
      roles: row.membershipRoles.map((mr) => mr.role.name),
      createdAt: row.createdAt.toISOString(),
    };
  }

  return {
    async listMembers(auth: RequestAuthContext): Promise<OrganizationMembersListResponseData> {
      const rows = await orgRepo.listMembersForOrganization(auth.organizationId);
      return {
        organizationId: auth.organizationId,
        members: rows.map(mapMemberRow),
      };
    },

    async addMember(
      auth: RequestAuthContext,
      input: AddOrganizationMemberRequestDto,
      ipAddress?: string | null,
    ): Promise<OrganizationMemberSummaryDto> {
      const targetUser = await userRepo.findByEmailWithCredentials(
        input.email.trim().toLowerCase(),
      );
      if (!targetUser || !targetUser.isActive) {
        throw new NotFoundError("Active user with that email address was not found");
      }

      const roleNames =
        input.roleNames && input.roleNames.length > 0
          ? input.roleNames
          : (["MEMBER"] as RoleNameType[]);
      const roleIds = await resolveRoleIds(roleNames);

      const membership = await orgRepo.ensureMembership(targetUser.id, auth.organizationId);
      await orgRepo.replaceMembershipRoles(membership.id, roleIds);

      const members = await orgRepo.listMembersForOrganization(auth.organizationId);
      const updated = members.find((m) => m.userId === targetUser.id);
      if (!updated) {
        throw new NotFoundError("Failed to load created organization membership");
      }

      await auditService?.recordEvent({
        organizationId: auth.organizationId,
        userId: auth.userId,
        action: "ORG_MEMBER_ADDED",
        resourceType: "membership",
        resourceId: membership.id,
        metadata: {
          targetUserId: targetUser.id,
          targetEmail: targetUser.email,
          roles: Array.from(new Set(roleNames)),
        },
        ipAddress: ipAddress ?? null,
      });

      return mapMemberRow(updated);
    },

    async updateMemberRoles(
      auth: RequestAuthContext,
      targetUserId: string,
      input: UpdateMemberRolesRequestDto,
      ipAddress?: string | null,
    ): Promise<OrganizationMemberSummaryDto> {
      const membership = await orgRepo.getUserMembership(targetUserId, auth.organizationId);
      if (!membership) {
        throw new NotFoundError("Organization member not found");
      }

      const uniqueRoles = Array.from(new Set(input.roleNames));
      if (uniqueRoles.length === 0) {
        throw new ValidationError("At least one role must be assigned");
      }

      const currentlyAdmin = membership.membershipRoles.some((mr) => mr.role.name === "ADMIN");
      const staysAdmin = uniqueRoles.includes("ADMIN");

      if (currentlyAdmin && !staysAdmin) {
        const allMembers = await orgRepo.listMembersForOrganization(auth.organizationId);
        const adminCount = allMembers.filter((m) =>
          m.membershipRoles.some((mr) => mr.role.name === "ADMIN"),
        ).length;
        if (adminCount <= 1) {
          throw new ConflictError(
            "Cannot remove ADMIN role from the last organization administrator",
          );
        }
      }

      const roleIds = await resolveRoleIds(uniqueRoles);
      await orgRepo.replaceMembershipRoles(membership.id, roleIds);

      const refreshedMembers = await orgRepo.listMembersForOrganization(auth.organizationId);
      const updated = refreshedMembers.find((m) => m.userId === targetUserId);
      if (!updated) {
        throw new NotFoundError("Organization member not found");
      }

      await auditService?.recordEvent({
        organizationId: auth.organizationId,
        userId: auth.userId,
        action: "ORG_MEMBER_ROLES_UPDATED",
        resourceType: "membership",
        resourceId: membership.id,
        metadata: {
          targetUserId,
          roles: uniqueRoles,
        },
        ipAddress: ipAddress ?? null,
      });

      return mapMemberRow(updated);
    },

    async removeMember(
      auth: RequestAuthContext,
      targetUserId: string,
      ipAddress?: string | null,
    ): Promise<RemoveOrganizationMemberResponseData> {
      const membership = await orgRepo.getUserMembership(targetUserId, auth.organizationId);
      if (!membership) {
        throw new NotFoundError("Organization member not found");
      }

      const isTargetAdmin = membership.membershipRoles.some((mr) => mr.role.name === "ADMIN");
      if (isTargetAdmin) {
        const allMembers = await orgRepo.listMembersForOrganization(auth.organizationId);
        const adminCount = allMembers.filter((m) =>
          m.membershipRoles.some((mr) => mr.role.name === "ADMIN"),
        ).length;
        if (adminCount <= 1) {
          throw new ConflictError("Cannot remove the last organization administrator");
        }
      }

      await orgRepo.removeMembership(targetUserId, auth.organizationId);

      await auditService?.recordEvent({
        organizationId: auth.organizationId,
        userId: auth.userId,
        action: "ORG_MEMBER_REMOVED",
        resourceType: "membership",
        resourceId: membership.id,
        metadata: { targetUserId },
        ipAddress: ipAddress ?? null,
      });

      return {
        removed: true,
        userId: targetUserId,
        organizationId: auth.organizationId,
      };
    },
  };
}

export type OrganizationService = ReturnType<typeof createOrganizationService>;
