import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { hashSecret } from '../auth/auth.service.js';
import { FEATURES, PLATFORM_PERMISSIONS, RESTAURANT_PERMISSIONS } from './permissions.js';
import { PrismaService } from './prisma.service.js';

/**
 * Runs once at start-up:
 * 1. keeps the Permission and Feature catalogues in the database equal to the code (idempotent);
 * 2. creates the first Evolvit IT platform account from PLATFORM_ADMIN_USERNAME / PLATFORM_ADMIN_PASSWORD
 *    if there is none yet (first deployment only).
 */
@Injectable()
export class BootstrapService implements OnApplicationBootstrap {
  private readonly log = new Logger('Bootstrap');
  constructor(private readonly prisma: PrismaService) {}

  async onApplicationBootstrap() {
    await syncCatalogue(this.prisma);
    const username = process.env.PLATFORM_ADMIN_USERNAME;
    const password = process.env.PLATFORM_ADMIN_PASSWORD;
    if (username && password) {
      const created = await ensurePlatformAdmin(this.prisma, username, password, 'Evolvit IT admin');
      if (created) this.log.log(`Platform account "${username}" created`);
    }
  }
}

export async function syncCatalogue(prisma: PrismaService) {
  const db = prisma.base;
  const perms = [
    ...RESTAURANT_PERMISSIONS.map((code) => ({ code, scope: 'RESTAURANT' })),
    ...PLATFORM_PERMISSIONS.map((code) => ({ code, scope: 'PLATFORM' })),
  ].map((p) => ({ ...p, module: p.code.split('.')[0], action: p.code.split('.').slice(1).join('.') }));
  await db.permission.createMany({ data: perms, skipDuplicates: true });
  await db.feature.createMany({ data: Object.entries(FEATURES).map(([code, name]) => ({ code, name })), skipDuplicates: true });
}

/** Creates a platform account with every platform permission, unless one already exists. */
export async function ensurePlatformAdmin(prisma: PrismaService, username: string, password: string, fullName: string) {
  const db = prisma.base;
  if (await db.user.count({ where: { restaurantId: null } })) return false;
  await db.user.create({
    data: {
      username: username.toLowerCase(), fullName, passwordHash: await hashSecret(password), restaurantId: null,
      permissions: { create: PLATFORM_PERMISSIONS.map((permissionCode) => ({ permissionCode })) },
    },
  });
  return true;
}
