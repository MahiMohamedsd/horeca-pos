import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.js';
import { ensurePlatformAdmin } from '../src/common/bootstrap.service.js';
import { AccessCache } from '../src/common/guards.js';
import { PrismaService } from '../src/common/prisma.service.js';
import { buildDemo, Call, PLATFORM_ADMIN } from '../scripts/demo.js';

export interface Ctx {
  app: INestApplication;
  prisma: PrismaService;
  call: Call;
  /** Like call, but returns status + body instead of throwing (to check refusals). */
  raw: (method: string, path: string, body?: unknown, token?: string, headers?: Record<string, string>) => Promise<{ status: number; body: any }>;
}

export async function startApp(): Promise<Ctx> {
  const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = configureApp(mod.createNestApplication({ rawBody: true }));
  await app.init();
  const prisma = app.get(PrismaService);
  const raw: Ctx['raw'] = async (method, path, body, token, headers = {}) => {
    let r = request(app.getHttpServer())[method.toLowerCase() as 'get'](`/api/v1${path}`);
    if (token) r = r.set('Authorization', `Bearer ${token}`);
    if (method !== 'GET') r = r.set('Idempotency-Key', headers['Idempotency-Key'] ?? randomUUID());
    for (const [k, v] of Object.entries(headers)) if (k !== 'Idempotency-Key') r = r.set(k, v);
    const res = await (body === undefined ? r : r.send(body as object));
    return { status: res.status, body: res.body };
  };
  const call: Call = async (method, path, body, token, headers) => {
    const res = await raw(method, path, body, token, headers);
    if (res.status >= 300) throw new Error(`${method} ${path} → ${res.status} ${JSON.stringify(res.body)}`);
    return res.body;
  };
  return { app, prisma, call, raw };
}

/** Empties every table (fast, keeps the schema) and recreates the platform admin. */
export async function resetDb(ctx: Ctx) {
  const tables = await ctx.prisma.base.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  await ctx.prisma.base.$executeRawUnsafe(`TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(', ')} CASCADE`);
  const cache = ctx.app.get(AccessCache);
  cache.permissions.clear?.();
  cache.licences.clear?.();
  cache.activeUsers.clear?.();
  const { syncCatalogue } = await import('../src/common/bootstrap.service.js');
  await syncCatalogue(ctx.prisma);
  await ensurePlatformAdmin(ctx.prisma, PLATFORM_ADMIN.username, PLATFORM_ADMIN.password, 'Evolvit admin');
}

export async function demo(ctx: Ctx, prefix = 'demo', opts: { withStock?: boolean } = {}) {
  return buildDemo(ctx.call, { prefix, name: `Restaurant ${prefix}`, ...opts });
}
