import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { FeatureCode, PermissionCode } from './permissions.js';

/** Allowed even without an active licence (activating the licence itself). */
export const SkipLicence = () => SetMetadata(SKIP_LICENCE_KEY, true);

/** Signed-in user, as read from the access token by JwtAuthGuard. */
export interface AuthUser {
  id: string;
  restaurantId: string | null; // null = Evolvit IT platform account
  username: string;
  fullName: string;
  deviceId?: string;
}

export const PERMISSION_KEY = 'permission';
export const FEATURE_KEY = 'feature';
export const PUBLIC_KEY = 'public';
export const IDEMPOTENT_KEY = 'idempotent';
export const AUDIT_KEY = 'audit';
export const SKIP_LICENCE_KEY = 'skipLicence';

/** The account needs this module.action (PermissionGuard). */
export const RequirePermission = (code: PermissionCode) => SetMetadata(PERMISSION_KEY, code);

/** The restaurant needs this paid option (LicenceGuard). */
export const RequireFeature = (code: FeatureCode) => SetMetadata(FEATURE_KEY, code);

/** No sign-in needed (login, QR portal, webhooks, bridge with its own token). */
export const Public = () => SetMetadata(PUBLIC_KEY, true);

/** Requires an Idempotency-Key header; a replay returns the stored result (ADR-05). */
export const Idempotent = () => SetMetadata(IDEMPOTENT_KEY, true);

/** Logged in the audit trail with this action name (AuditInterceptor). */
export const Audited = (action: string) => SetMetadata(AUDIT_KEY, action);

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthUser => {
  return ctx.switchToHttp().getRequest().user;
});

/** Restaurant of the signed-in user (always set on restaurant routes). */
export const RestaurantId = createParamDecorator((_: unknown, ctx: ExecutionContext): string => {
  return ctx.switchToHttp().getRequest().user?.restaurantId;
});

export const IdempotencyKey = createParamDecorator((_: unknown, ctx: ExecutionContext): string => {
  return ctx.switchToHttp().getRequest().headers['idempotency-key'];
});
