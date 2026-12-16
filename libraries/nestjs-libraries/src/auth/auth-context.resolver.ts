import { readSupportGrant } from '@postmill-ai/helpers/auth/support-grant';
import { Injectable } from '@nestjs/common';
import { AuthService } from '@postmill-ai/helpers/auth/auth.service';
import { Organization, User } from '@prisma/client';
import { UsersService } from '@postmill-ai/nestjs-libraries/database/prisma/users/users.service';
import { OrganizationService } from '@postmill-ai/nestjs-libraries/database/prisma/organizations/organization.service';

/**
 * Lightweight membership row returned by org-resolution queries.
 * Mirrors the selected fields in OrganizationRepository.getOrgsByUserId
 * and getUserOrg — enough to compute roleKey and filter disabled members.
 */
export interface ResolvedOrgMembership {
  disabled: boolean;
  roleId?: string | null;
  roleRef?: { key: string } | null;
  // getUserOrg also selects id/userId; include them loosely for shape parity.
  id?: string;
  userId?: string;
}

export type ResolvedOrg = Organization & { users: ResolvedOrgMembership[] };

export interface AuthContextInput {
  jwt: string;
  showOrgId?: string;
  impersonateOrgUserId?: string;
}

export interface ResolvedAuthContext {
  user: User;
  org: ResolvedOrg;
  isSuperAdmin: boolean;
  roleKey: string;
  /**
   * JWT expiry timestamp in seconds, captured during verification so HTTP
   * transports can perform sliding re-issue without verifying twice.
   */
  expiresAt?: number;
  /**
   * True when the caller is a super-admin impersonating another user/org.
   * HTTP middleware uses this to skip sliding JWT re-issue (the original
   * requester's token must not be replaced with the impersonated user's).
   */
  impersonated: boolean;
}

export type AuthContextResult =
  | { ok: true; context: ResolvedAuthContext }
  | { ok: false; reason: 'no_org'; user: User }
  | {
      ok: false;
      reason: 'invalid_workspace' | 'invalid_support' | 'missing_auth' | 'invalid_jwt' | 'user_not_found';
    };

/**
 * Framework-neutral auth-context resolution.
 *
 * Used by both HTTP middleware and the AI Designer socket gateway so that
 * JWT → user → org selection stays structurally in sync across transports.
 * Transport-specific concerns (sliding JWT re-issue, CSRF, cookie clearing)
 * stay outside this service.
 */
@Injectable()
export class AuthContextResolver {
  constructor(
    private _users: UsersService,
    private _orgs: OrganizationService
  ) {}

  async resolve(input: AuthContextInput): Promise<AuthContextResult> {
    if (!input.jwt) {
      return { ok: false, reason: 'missing_auth' };
    }

    let payload: (User & { exp?: number }) | null;
    try {
      payload = AuthService.verifyJWT(input.jwt) as (User & { exp?: number }) | null;
    } catch {
      return { ok: false, reason: 'invalid_jwt' };
    }

    // Session tokens must carry an `exp` claim (v1.0.0): legacy exp-less
    // session JWTs are no longer accepted — the sliding-renewal middleware
    // re-issues tokens well before expiry, so a missing exp means a pre-v1
    // or foreign token.
    if (!payload?.id || typeof payload.exp !== 'number') {
      return { ok: false, reason: 'invalid_jwt' };
    }

    let user: User | null = await this._users.getUserById(payload.id);
    if (!user || !user.activated) {
      return { ok: false, reason: 'user_not_found' };
    }

    let org: ResolvedOrg | undefined;
    let expiresAt = payload.exp;
    const impersonated = input.impersonateOrgUserId !== undefined;
    if (impersonated) {
      const grant = user.isSuperAdmin && readSupportGrant(input.impersonateOrgUserId!, user.id);
      if (!grant) return { ok: false, reason: 'invalid_support' };
      const target = await this._orgs.getUserOrg(grant.membership);
      const membership = target?.organization.users.find(m =>
        m.id === grant.membership && m.userId === target.user.id && !m.disabled && !!m.roleRef?.key
      );
      if (!target?.user.activated || !membership || target.organization.id !== grant.workspace) {
        return { ok: false, reason: 'invalid_support' };
      }
      user = { ...target.user, isSuperAdmin: false };
      org = { ...target.organization, users: [membership] };
      expiresAt = Math.min(expiresAt, Math.floor(grant.expires / 1000));
    } else {
      const orgs = (await this._orgs.getOrgsByUserId(user.id))
        .filter(o => o.users?.[0]?.disabled === false) as ResolvedOrg[];
      if (!orgs.length && input.showOrgId === undefined) {
        const safeUser = { ...user };
        delete safeUser.password;
        return { ok: false, reason: 'no_org', user: safeUser };
      }
      org = input.showOrgId === undefined ? orgs[0] : orgs.find(o => o.id === input.showOrgId);
    }
    if (!org || (input.showOrgId !== undefined && org.id !== input.showOrgId)) {
      return { ok: false, reason: 'invalid_workspace' };
    }
    user = { ...user };
    const isSuperAdmin = !!user.isSuperAdmin;
    const roleKey =
      org.users?.[0]?.roleRef?.key ?? (org.users?.[0] as any)?.role ?? 'member';

    delete user.password;

    return {
      ok: true,
      context: {
        user,
        org,
        isSuperAdmin,
        roleKey,
        expiresAt,
        impersonated,
      },
    };
  }
}
