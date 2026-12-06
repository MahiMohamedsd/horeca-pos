import { spawn } from 'node:child_process';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { Ctx, demo, resetDb, startApp } from './helpers.js';
import type { Demo } from '../scripts/demo.js';

let ctx: Ctx;
let d: Demo;
beforeAll(async () => {
  ctx = await startApp();
  await resetDb(ctx);
  d = await demo(ctx, 'print');
});
afterAll(async () => ctx.app.close());

test('the real print bridge claims a kitchen ticket and sends it to the printer (IMP-01..04)', async () => {
  // a fake thermal printer on a random port
  const received: Buffer[] = [];
  const printer = net.createServer((s) => s.on('data', (b: Buffer) => received.push(b)));
  await new Promise<void>((r) => printer.listen(0, '127.0.0.1', () => r()));
  const port = (printer.address() as net.AddressInfo).port;
  const printers = await ctx.call('GET', '/printers', undefined, d.tokens.manager);
  for (const p of printers) await ctx.call('PATCH', `/printers/${p.id}`, { name: p.name, station: p.station, address: `127.0.0.1:${port}` }, d.tokens.manager);

  const t = await ctx.call('POST', `/tables/${d.tables[0].id}/open`, {}, d.tokens.waiter);
  await ctx.call('POST', '/orders', { billId: t.bill.id, lines: [{ variantId: d.variants['Margherita/Grande'], quantity: 1, note: 'Bien cuite' }] }, d.tokens.waiter);
  const { bridgeToken } = await ctx.call('POST', '/printers/bridge-token', {}, d.tokens.manager);

  await ctx.app.listen(0);
  const url = (await ctx.app.getUrl()).replace('[::1]', 'localhost');
  const script = fileURLToPath(new URL('../../bridge/print-bridge.mjs', import.meta.url));
  const child = spawn(process.execPath, [script], { env: { ...process.env, POS_API_URL: url, POS_BRIDGE_TOKEN: bridgeToken, POLL_MS: '200' } });
  let out = '';
  child.stdout.on('data', (b) => (out += b));
  child.stderr.on('data', (b) => (out += b));
  try {
    for (let i = 0; i < 50; i++) {
      const job = await ctx.prisma.base.printJob.findFirst({ where: { restaurantId: d.restaurantId, kind: 'KITCHEN' } });
      if (job?.status === 'PRINTED') break;
      await new Promise((r) => setTimeout(r, 200));
    }
    const job = await ctx.prisma.base.printJob.findFirstOrThrow({ where: { restaurantId: d.restaurantId, kind: 'KITCHEN' } });
    if (job.status !== 'PRINTED') console.error('BRIDGE OUTPUT', url, out);
    expect(job.status).toBe('PRINTED');
    expect(Buffer.concat(received).toString('latin1')).toContain('Margherita');
    const bridge = await ctx.prisma.base.printBridge.findUniqueOrThrow({ where: { restaurantId: d.restaurantId } });
    expect(bridge.lastSeenAt).not.toBeNull();
  } finally {
    child.kill();
    printer.close();
  }
});
