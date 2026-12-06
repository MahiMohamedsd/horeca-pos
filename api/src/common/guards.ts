import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { als } from './context.js';
import { AuthUser, FEATURE_KEY, PERMISSION_KEY, PUBLIC_KEY, SKIP_LICENCE_KEY } from './decorators.js';
import { DomainError } from './errors.js';
import type { FeatureCode, PermissionCode } from './permissions.js';
import { PrismaService } from './prisma.service.js';
import { verifyAccess } from './tokens.js';

/** Small in-memory cache with expiry, cleared when the data changes. */
export class TtlCache<V> {
  private readonly map = new Map<string, { v: V; until: number }>();
  constructor(private readonly ttlMs: number) {}
  get(key: string): V | undefined {
    const e = this.map.get(key);
    if (!e || e.until < Date.now()) return undefined;
    return e.v;
  }
  set(key: string, v: V) {
    this.map.set(key, { v, until: Date.now() + this.ttlMs });
  }
  delete(key: string) {
    this.map.delete(key);
  }
  clear() {
    this.map.clear();
  }
}

/** Shared caches, invalidated by the services that change permissions, licences or options. */
@Injectable()
export class AccessCache {
  readonly permissions = new TtlCache<Set<string>>(60_000);
  readonly licences = new TtlCache<{ writable: boolean; readable: boolean; features: Set<string> }>(30_000);
  readonly activeUsers = new TtlCache<boolean>(15_000);
}

/**
 * 1. Who are you? Reads the Bearer access token, checks the account is still active,
 *    and puts the restaurant in the request context (tenant isolation, ADR-03).
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
    private readonly cache: AccessCache,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(PUBLIC_KEY, [context.getHandler(), context.getClass()]);
    if (isPublic) return true;
    const req = context.switchToHttp().getRequest<Request & { user?: AuthUser }>();
    const header = req.headers.authorization ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    const user = token ? verifyAccess(token) : null;
    if (!user) throw new DomainError('UNAUTHENTICATED');

    let active = this.cache.activeUsers.get(user.id);
    if (active === undefined) {
      const row = await this.prisma.base.user.findUnique({ where: { id: user.id }, select: { active: true } });
      active = !!row?.active;
      this.cache.activeUsers.set(user.id, active);
    }
    if (!active) throw new DomainError('UNAUTHENTICATED');

    req.user = user;
    const store = als.getStore();
    if (store) {
      store.userId = user.id;
      store.restaurantId = user.restaurantId;
    }
    return true;
  }
}

/**
 * 2. Licence and paid options. A suspended or expired licence keeps the data readable
 *    but refuses every change (decision 3). Platform accounts are not concerned.
 */
@Injectable()
export class LicenceGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
    private readonly cache: AccessCache,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request & { user?: AuthUser }>();
    const restaurantId = req.user?.restaurantId;
    if (!restaurantId) return true;
    if (this.reflector.getAllAndOverride<boolean>(SKIP_LICENCE_KEY, [context.getHandler(), context.getClass()])) return true;
    const state = await this.state(restaurantId);
    const readOnly = req.method === 'GET';
    if (!state.readable || (!readOnly && !state.writable)) throw new DomainError('LICENCE_INACTIVE');
    const feature = this.reflector.getAllAndOverride<FeatureCode>(FEATURE_KEY, [context.getHandler(), context.getClass()]);
    if (feature && !state.features.has(feature)) throw new DomainError('FEATURE_NOT_SUBSCRIBED', { feature });
    return true;
  }

  async state(restaurantId: string) {
    const cached = this.cache.licences.get(restaurantId);
    if (cached) return cached;
    const now = new Date();
    const [restaurant, licence, subs] = await Promise.all([
      this.prisma.base.restaurant.findUnique({ where: { id: restaurantId } }),
      this.prisma.base.licence.findFirst({ where: { restaurantId, status: 'ACTIVE' } }),
      this.prisma.base.subscription.findMany({ where: { restaurantId, status: 'ACTIVE', endsOn: { gte: startOfDay(now) } } }),
    ]);
    const graceEnd = licence ? new Date(licence.validUntil.getTime() + licence.graceDays * 86_400_000) : null;
    const licenceOk = !!graceEnd && graceEnd >= now;
    const state = {
      readable: !!restaurant,
      writable: !!restaurant && restaurant.status === 'ACTIVE' && licenceOk,
      features: new Set(licenceOk ? subs.map((s) => s.featureCode) : []),
    };
    this.cache.licences.set(restaurantId, state);
    return state;
  }
}

/** 3. Does this account have module.action? Checked on every call, even direct API calls (AT-19). */
@Injectable()
export class PermissionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
    private readonly cache: AccessCache,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const needed = this.reflector.getAllAndOverride<PermissionCode>(PERMISSION_KEY, [context.getHandler(), context.getClass()]);
    if (!needed) return true;
    const user = context.switchToHttp().getRequest<Request & { user?: AuthUser }>().user;
    if (!user) throw new DomainError('UNAUTHENTICATED');
    const platformRoute = needed.startsWith('platform.');
    // Evolvit accounts only reach platform routes; restaurant accounts never do.
    if (platformRoute !== (user.restaurantId === null)) throw new DomainError('PERMISSION_DENIED');
    if (!(await this.has(user.id, needed))) throw new DomainError('PERMISSION_DENIED', { needed });
    return true;
  }

  async has(userId: string, code: string): Promise<boolean> {
    let perms = this.cache.permissions.get(userId);
    if (!perms) {
      const rows = await this.prisma.base.userPermission.findMany({ where: { userId }, select: { permissionCode: true } });
      perms = new Set(rows.map((r) => r.permissionCode));
      this.cache.permissions.set(userId, perms);
    }
    return perms.has(code);
  }
}

export function startOfDay(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}
