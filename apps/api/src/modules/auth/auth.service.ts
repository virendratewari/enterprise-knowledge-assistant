import { randomBytes } from "node:crypto";
import type {
  AuthSessionResponseData,
  AuthenticatedUserDto,
  CurrentUserProfileResponseData,
  LoginRequestDto,
  RefreshTokenRequestDto,
  RegisterRequestDto,
  UserOrganizationMembershipDto,
} from "@eka/shared";
import { ConflictError, ForbiddenError, UnauthorizedError } from "../../shared/errors.js";
import type { AuditService } from "../audit/audit.service.js";
import type { OrganizationRepository } from "../organizations/organization.repository.js";
import type { PublicUserRecord, UserRepository } from "../users/user.repository.js";
import type { AuthRepository } from "./auth.repository.js";
import type { JwtTokenManager } from "./jwt.js";
import { hashPassword, verifyPassword } from "./password.js";

export interface AuthServiceDeps {
  authRepo: Pick<AuthRepository, "registerUserWithOrganization">;
  userRepo: Pick<UserRepository, "findById" | "findByEmailWithCredentials">;
  orgRepo: Pick<OrganizationRepository, "listUserMemberships">;
  jwtManager: JwtTokenManager;
  auditService?: Pick<AuditService, "recordEvent">;
}

function toAuthenticatedUserDto(user: PublicUserRecord): AuthenticatedUserDto {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    isActive: user.isActive,
    createdAt: user.createdAt.toISOString(),
    updatedAt: user.updatedAt.toISOString(),
  };
}

function buildUniqueOrganizationSlug(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  const suffix = randomBytes(3).toString("hex");
  return `${base || "workspace"}-${suffix}`;
}

export function createAuthService(deps: AuthServiceDeps) {
  const { authRepo, userRepo, orgRepo, jwtManager, auditService } = deps;

  function buildAuthSessionResponse(params: {
    user: PublicUserRecord;
    activeOrganizationId: string;
    memberships: UserOrganizationMembershipDto[];
  }): AuthSessionResponseData {
    const tokens = jwtManager.signUserTokenPair({
      userId: params.user.id,
      organizationId: params.activeOrganizationId,
      email: params.user.email,
    });

    return {
      user: toAuthenticatedUserDto(params.user),
      activeOrganizationId: params.activeOrganizationId,
      memberships: params.memberships,
      tokens: {
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        tokenType: "Bearer",
        expiresInSeconds: tokens.expiresInSeconds,
      },
    };
  }

  return {
    async register(
      input: RegisterRequestDto,
      ipAddress?: string | null,
    ): Promise<AuthSessionResponseData> {
      const normalizedEmail = input.email.trim().toLowerCase();
      const trimmedName = input.name.trim();
      const existing = await userRepo.findByEmailWithCredentials(normalizedEmail);
      if (existing) {
        throw new ConflictError("An account with this email already exists");
      }

      const passwordHash = await hashPassword(input.password);
      const workspaceName = input.organizationName?.trim() || `${trimmedName}'s Workspace`;
      const workspaceSlug = buildUniqueOrganizationSlug(workspaceName);

      const created = await authRepo.registerUserWithOrganization({
        email: normalizedEmail,
        name: trimmedName,
        passwordHash,
        organizationName: workspaceName,
        organizationSlug: workspaceSlug,
      });

      const memberships: UserOrganizationMembershipDto[] = [
        {
          organizationId: created.organization.id,
          organizationName: created.organization.name,
          organizationSlug: created.organization.slug,
          roles: created.roles,
        },
      ];

      await auditService?.recordEvent({
        organizationId: created.organization.id,
        userId: created.user.id,
        action: "AUTH_REGISTER",
        resourceType: "user",
        resourceId: created.user.id,
        metadata: { email: created.user.email },
        ipAddress: ipAddress ?? null,
      });

      return buildAuthSessionResponse({
        user: created.user,
        activeOrganizationId: created.organization.id,
        memberships,
      });
    },

    async login(
      input: LoginRequestDto,
      ipAddress?: string | null,
    ): Promise<AuthSessionResponseData> {
      const normalizedEmail = input.email.trim().toLowerCase();
      const user = await userRepo.findByEmailWithCredentials(normalizedEmail);

      if (!user || !user.isActive) {
        await auditService?.recordEvent({
          organizationId: null,
          userId: null,
          action: "AUTH_LOGIN_FAILED",
          resourceType: "auth",
          metadata: { email: normalizedEmail, reason: "user_not_found_or_inactive" },
          ipAddress: ipAddress ?? null,
        });
        throw new UnauthorizedError("Invalid email or password");
      }

      const passwordMatches = await verifyPassword(input.password, user.passwordHash);
      if (!passwordMatches) {
        await auditService?.recordEvent({
          organizationId: null,
          userId: user.id,
          action: "AUTH_LOGIN_FAILED",
          resourceType: "auth",
          metadata: { email: normalizedEmail, reason: "invalid_password" },
          ipAddress: ipAddress ?? null,
        });
        throw new UnauthorizedError("Invalid email or password");
      }

      const rawMemberships = await orgRepo.listUserMemberships(user.id);
      if (rawMemberships.length === 0) {
        throw new ForbiddenError("Account has no active organization memberships");
      }

      const memberships: UserOrganizationMembershipDto[] = rawMemberships.map((m) => ({
        organizationId: m.organizationId,
        organizationName: m.organization.name,
        organizationSlug: m.organization.slug,
        roles: m.membershipRoles.map((mr) => mr.role.name),
      }));

      const requestedOrgId = input.organizationId;
      const targetMembership = requestedOrgId
        ? memberships.find((m) => m.organizationId === requestedOrgId)
        : memberships[0];

      if (!targetMembership) {
        throw new ForbiddenError("User does not belong to the requested organization");
      }

      await auditService?.recordEvent({
        organizationId: targetMembership.organizationId,
        userId: user.id,
        action: "AUTH_LOGIN",
        resourceType: "user",
        resourceId: user.id,
        metadata: { roles: targetMembership.roles },
        ipAddress: ipAddress ?? null,
      });

      return buildAuthSessionResponse({
        user,
        activeOrganizationId: targetMembership.organizationId,
        memberships,
      });
    },

    async refresh(
      input: RefreshTokenRequestDto,
      ipAddress?: string | null,
    ): Promise<AuthSessionResponseData> {
      const claims = jwtManager.verifyRefreshToken(input.refreshToken);
      const user = await userRepo.findById(claims.sub);
      if (!user || !user.isActive) {
        throw new UnauthorizedError("User account is inactive or no longer exists");
      }

      const rawMemberships = await orgRepo.listUserMemberships(user.id);
      const memberships: UserOrganizationMembershipDto[] = rawMemberships.map((m) => ({
        organizationId: m.organizationId,
        organizationName: m.organization.name,
        organizationSlug: m.organization.slug,
        roles: m.membershipRoles.map((mr) => mr.role.name),
      }));

      const activeMembership = memberships.find((m) => m.organizationId === claims.orgId);
      if (!activeMembership) {
        throw new ForbiddenError("Organization membership is no longer valid");
      }

      await auditService?.recordEvent({
        organizationId: activeMembership.organizationId,
        userId: user.id,
        action: "AUTH_REFRESH",
        resourceType: "user",
        resourceId: user.id,
        ipAddress: ipAddress ?? null,
      });

      return buildAuthSessionResponse({
        user,
        activeOrganizationId: activeMembership.organizationId,
        memberships,
      });
    },

    async getCurrentUserProfile(params: {
      userId: string;
      organizationId: string;
    }): Promise<CurrentUserProfileResponseData> {
      const user = await userRepo.findById(params.userId);
      if (!user || !user.isActive) {
        throw new UnauthorizedError("User account is inactive or no longer exists");
      }

      const rawMemberships = await orgRepo.listUserMemberships(user.id);
      const memberships: UserOrganizationMembershipDto[] = rawMemberships.map((m) => ({
        organizationId: m.organizationId,
        organizationName: m.organization.name,
        organizationSlug: m.organization.slug,
        roles: m.membershipRoles.map((mr) => mr.role.name),
      }));

      const activeMembership = memberships.find((m) => m.organizationId === params.organizationId);
      if (!activeMembership) {
        throw new ForbiddenError("User does not belong to the target organization");
      }

      return {
        user: toAuthenticatedUserDto(user),
        activeOrganizationId: activeMembership.organizationId,
        roles: activeMembership.roles,
        memberships,
      };
    },
  };
}

export type AuthService = ReturnType<typeof createAuthService>;
