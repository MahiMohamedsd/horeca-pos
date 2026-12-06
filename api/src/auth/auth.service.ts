import { Injectable } from '@nestjs/common';
import argon2 from 'argon2';
import { AccessCache, LicenceGuard } from '../common/guards.js';
import { AuthUser } from '../common/decorators.js';
import { DomainError } from '../common/errors.js';
import { PrismaService } from '../common/prisma.service.js';
import { randomToken, REFRESH_TTL_DAYS, sha256, signAccess, ACCESS_TTL_SECONDS } from '../common/tokens.js';

const MAX_FAILED = 5;
const LOCK_MINUTES = 15;

export interface Session {
  accessToken: string;
  expiresIn: number;
  refreshToken: string;
  user: { id: string; username: string; fullName: string; restaurantId: string | null };
}

/** Sign-in (ADR-09): password for every account, PIN only on devices registered by the manager. */
@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: AccessCache,
    private readonly licence: LicenceGuard,
  ) {}

  async login(username: string, password: string): Promise<Session> {
    const user = await this.prisma.base.user.findUnique({ where: { username: username.trim().toLowerCase() } });
    await this.checkSecret(user, user ? () => argon2.verify(user.passwordHash, password) : null);
    return this.issue(user!, undefined);
  }

  async pinLogin(deviceToken: string, username: string, pin: string): Promise<Session> {
    const device = deviceToken
      ? await this.prisma.base.device.findUnique({ where: { tokenHash: sha256(deviceToken) } })
      : null;
    if (!device?.active) throw new DomainError('UNAUTHENTICATED', { reason: 'DEVICE_NOT_REGISTERED' });
    const user = await this.prisma.base.user.findUnique({ where: { username: username.trim().toLowerCase() } });
    const sameRestaurant = !!user && user.restaurantId === device.restaurantId && !!user.pinHash;
    await this.checkSecret(sameRestaurant ? user : null, sameRestaurant ? () => argon2.verify(user!.pinHash!, pin) : null);
    await this.prisma.base.device.update({ where: { id: device.id }, data: { lastSeenAt: new Date() } });
    return this.issue(user!, device.id);
  }

  /** Refresh tokens are single use: each refresh revokes the old one and issues a new one. */
  async refresh(refreshToken: string): Promise<Session> {
    const row = refreshToken
      ? await this.prisma.base.refreshToken.findUnique({ where: { tokenHash: sha256(refreshToken) } })
      : null;
    if (!row || row.revokedAt || row.expiresAt < new Date()) throw new DomainError('UNAUTHENTICATED');
    const revoked = await this.prisma.base.refreshToken.updateMany({
      where: { id: row.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (revoked.count === 0) throw new DomainError('UNAUTHENTICATED'); // used twice: refuse
    const user = await this.prisma.base.user.findUnique({ where: { id: row.userId } });
    if (!user?.active) throw new DomainError('UNAUTHENTICATED');
    return this.issue(user, row.deviceId ?? undefined);
  }

  async logout(refreshToken: string) {
    if (!refreshToken) return;
    await this.prisma.base.refreshToken.updateMany({
      where: { tokenHash: sha256(refreshToken), revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  /** What the POS needs to draw its menus: permissions, options, licence state. */
  async me(user: AuthUser) {
    const [row, perms] = await Promise.all([
      this.prisma.base.user.findUniqueOrThrow({ where: { id: user.id }, include: { restaurant: true } }),
      this.prisma.base.userPermission.findMany({ where: { userId: user.id }, select: { permissionCode: true } }),
    ]);
    const state = row.restaurantId ? await this.licence.state(row.restaurantId) : null;
    return {
      user: { id: row.id, username: row.username, fullName: row.fullName, hasPin: !!row.pinHash },
      restaurant: row.restaurant
        ? { id: row.restaurant.id, name: row.restaurant.name, status: row.restaurant.status, currency: row.restaurant.currency }
        : null,
      platform: row.restaurantId === null,
      permissions: perms.map((p) => p.permissionCode).sort(),
      features: state ? [...state.features].sort() : [],
      licence: state ? { writable: state.writable } : null,
    };
  }

  private async checkSecret(
    user: { id: string; active: boolean; lockedUntil: Date | null } | null,
    verify: (() => Promise<boolean>) | null,
  ) {
    if (user?.lockedUntil && user.lockedUntil > new Date()) throw new DomainError('RATE_LIMITED');
    const ok = !!user?.active && !!verify && (await verify().catch(() => false));
    if (!ok) {
      if (user) {
        const updated = await this.prisma.base.user.update({
          where: { id: user.id },
          data: { failedLogins: { increment: 1 } },
        });
        if (updated.failedLogins >= MAX_FAILED) {
          await this.prisma.base.user.update({
            where: { id: user.id },
            data: { failedLogins: 0, lockedUntil: new Date(Date.now() + LOCK_MINUTES * 60_000) },
          });
        }
      }
      throw new DomainError('UNAUTHENTICATED', { reason: 'BAD_CREDENTIALS' });
    }
  }

  private async issue(
    user: { id: string; restaurantId: string | null; username: string; fullName: string },
    deviceId: string | undefined,
  ): Promise<Session> {
    const refreshToken = randomToken();
    await this.prisma.base.$transaction([
      this.prisma.base.user.update({
        where: { id: user.id },
        data: { failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() },
      }),
      this.prisma.base.refreshToken.create({
        data: {
          userId: user.id,
          tokenHash: sha256(refreshToken),
          deviceId,
          expiresAt: new Date(Date.now() + REFRESH_TTL_DAYS * 86_400_000),
        },
      }),
    ]);
    this.cache.activeUsers.delete(user.id);
    const authUser: AuthUser = { ...user, deviceId };
    return {
      accessToken: signAccess(authUser),
      expiresIn: ACCESS_TTL_SECONDS,
      refreshToken,
      user: { id: user.id, username: user.username, fullName: user.fullName, restaurantId: user.restaurantId },
    };
  }
}

export const hashSecret = (secret: string) => argon2.hash(secret, { type: argon2.argon2id });
