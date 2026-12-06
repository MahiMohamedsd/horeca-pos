/**
 * npm run seed — creates the Evolvit platform account and a demo restaurant through the real API.
 * Needs DATABASE_URL and JWT_SECRET; run `npm run migrate` first. Safe to run on an empty database only.
 */
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { randomUUID } from 'node:crypto';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.js';
import { ensurePlatformAdmin, syncCatalogue } from '../src/common/bootstrap.service.js';
import { PrismaService } from '../src/common/prisma.service.js';
import { buildDemo, Call, DEMO_PASSWORD, PLATFORM_ADMIN } from './demo.js';

const app = configureApp(await NestFactory.create(AppModule, { rawBody: true, logger: ['error', 'warn'] }));
await app.listen(0);
const url = `${await app.getUrl()}/api/v1`.replace('[::1]', 'localhost');
const prisma = app.get(PrismaService);
await syncCatalogue(prisma);
await ensurePlatformAdmin(prisma, PLATFORM_ADMIN.username, PLATFORM_ADMIN.password, 'Evolvit IT admin');
if (await prisma.base.restaurant.count()) {
  console.log('A restaurant already exists: demo data not added.');
} else {
  const call: Call = async (method, path, body, token, headers = {}) => {
    const res = await fetch(url + path, {
      method,
      headers: {
        'Content-Type': 'application/json', 'Idempotency-Key': randomUUID(),
        ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${JSON.stringify(json)}`);
    return json;
  };
  const d = await buildDemo(call);
  const qr = await prisma.base.diningTable.findMany({ where: { restaurantId: d.restaurantId }, orderBy: { number: 'asc' }, take: 1 });
  console.log(`Demo restaurant ready.
  Evolvit console : ${PLATFORM_ADMIN.username} / ${PLATFORM_ADMIN.password}
  Manager         : demo.manager / ${DEMO_PASSWORD} (PIN 9999)
  Cashier         : demo.cashier / ${DEMO_PASSWORD} (PIN 1234)
  Waiter          : demo.waiter  / ${DEMO_PASSWORD} (PIN 4321)
  Table 1 QR page : /t/${qr[0]?.qrToken}`);
}
await app.close();
