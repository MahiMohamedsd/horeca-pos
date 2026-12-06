import { Ctx, demo, resetDb, startApp } from './helpers.js';
import type { Demo } from '../scripts/demo.js';

let ctx: Ctx;
let d: Demo;
beforeAll(async () => {
  ctx = await startApp();
  await resetDb(ctx);
  d = await demo(ctx);
});
afterAll(async () => ctx.app.close());

const stockOf = async (ingredientId: string) => {
  const s = await ctx.prisma.base.stockLevel.findUniqueOrThrow({ where: { ingredientId } });
  return Number(s.quantity);
};

describe('service flow: table → order → payments → release', () => {
  let tableId: string;
  let billId: string;

  test('the waiter opens a table and submits an order: stock, kitchen and bar tickets in one go', async () => {
    tableId = d.tables[0].id;
    const opened = await ctx.call('POST', `/tables/${tableId}/open`, {}, d.tokens.waiter);
    billId = opened.bill.id;
    const mozzaBefore = await stockOf(d.ingredients['Mozzarella']);
    const order = await ctx.call('POST', '/orders', {
      billId,
      lines: [
        { variantId: d.variants['Margherita/Moyenne'], quantity: 2, optionIds: [d.options['Margherita/Extra mozzarella']] },
        { variantId: d.variants['Coca-Cola/33cl'], quantity: 2 },
        { variantId: d.variants['Cheeseburger/Standard'], quantity: 1, optionIds: [d.options['Cheeseburger/Sans fromage']] },
      ],
    }, d.tokens.waiter);
    // 2 × (900 + 150) + 2 × 150 + 750 = 3150
    expect(order.bill.total).toBe('3150.00');
    // mozzarella: 2 × (120 + 50 extra) = 340, the burger's 30 g removed
    expect(mozzaBefore - (await stockOf(d.ingredients['Mozzarella']))).toBe(340);
    const jobs = await ctx.prisma.base.printJob.findMany({ where: { restaurantId: d.restaurantId, kind: 'KITCHEN' } });
    expect(jobs.length).toBe(2); // one for the kitchen printer, one for the bar printer
  });

  test('the same order sent twice (network retry) is created once', async () => {
    const body = { billId, lines: [{ variantId: d.variants['Café/Express'], quantity: 1 }] };
    const key = { 'Idempotency-Key': 'retry-order-0001' };
    const a = await ctx.raw('POST', '/orders', body, d.tokens.waiter, key);
    const b = await ctx.raw('POST', '/orders', body, d.tokens.waiter, key);
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    expect(b.body.id).toBe(a.body.id);
    expect(await ctx.prisma.base.order.count({ where: { billId } })).toBe(2);
    const other = await ctx.raw('POST', '/orders', { ...body, lines: [{ variantId: d.variants['Café/Express'], quantity: 2 }] }, d.tokens.waiter, key);
    expect(other.body.code).toBe('IDEMPOTENCY_KEY_REUSED');
  });

  test('pay by items: the two Coca-Cola by card', async () => {
    const bill = await ctx.call('GET', `/bills/${billId}`, undefined, d.tokens.cashier);
    expect(bill.total).toBe('3250.00');
    const coca = bill.lines.find((l: { item: string }) => l.item === 'Coca-Cola');
    const p = await ctx.call('POST', `/bills/${billId}/payments`, { method: 'CARD_TPE', mode: 'ITEMS', lines: [{ lineId: coca.id, units: 2 }] }, d.tokens.cashier);
    expect(p.amount).toBe('300.00');
    expect(p.billStatus).toBe('PARTLY_PAID_ITEMS');
    const again = await ctx.raw('POST', `/bills/${billId}/payments`, { method: 'CARD_TPE', mode: 'ITEMS', lines: [{ lineId: coca.id, units: 1 }] }, d.tokens.cashier);
    expect(again.body.details.reason).toBe('UNITS_NOT_UNPAID');
  });

  test('cash by amount: notes in, exact change out, the bill switches to amount mode for good', async () => {
    await ctx.call('POST', '/register/open', { pieces: [{ value: 1000, quantity: 2 }, { value: 500, quantity: 2 }, { value: 200, quantity: 5 }, { value: 100, quantity: 5 }] }, d.tokens.cashier);
    const pv = await ctx.call('POST', `/bills/${billId}/payments/cash/preview`, { mode: 'AMOUNT', amount: '1300', received: [{ value: 2000, quantity: 1 }] }, d.tokens.cashier);
    expect(pv.status).toBe('OK');
    expect(pv.change).toBe('700.00');
    expect(pv.changePieces).toEqual({ 500: 1, 200: 1 });
    const done = await ctx.call('POST', `/bills/${billId}/payments/cash/confirm`, { previewId: pv.previewId }, d.tokens.cashier);
    expect(done.billStatus).toBe('PARTLY_PAID_AMOUNT');
    expect(done.balance).toBe('1650.00');
    const reg = await ctx.call('GET', '/register/current', undefined, d.tokens.cashier);
    // opening 4500 + 2000 received − 700 change
    expect(reg.drawerTotal).toBe('5800.00');
    expect(reg.expected).toBe('5800.00');

    const items = await ctx.raw('POST', `/bills/${billId}/payments`, { method: 'CARD_TPE', mode: 'ITEMS', lines: [{ lineId: done.allocations[0]?.lineId ?? '00000000-0000-0000-0000-000000000000', units: 1 }] }, d.tokens.cashier);
    expect(items.body.code).toBe('BILL_IN_AMOUNT_MODE');
    const tooMuch = await ctx.raw('POST', `/bills/${billId}/payments`, { method: 'CARD_TPE', mode: 'AMOUNT', amount: '5000' }, d.tokens.cashier);
    expect(tooMuch.body.code).toBe('AMOUNT_EXCEEDS_BALANCE');
  });

  test('in amount mode, a cancellation may not bring the total below what was paid', async () => {
    const bill = await ctx.call('GET', `/bills/${billId}`, undefined, d.tokens.manager);
    const pizza = bill.lines.find((l: { item: string }) => l.item === 'Margherita');
    // total 3250, paid 1600: cancelling both pizzas (2100) would leave 1150 < 1600
    const r = await ctx.raw('POST', `/order-lines/${pizza.id}/cancel`, { quantity: 2, reason: 'Client parti', prepared: false }, d.tokens.manager);
    expect(r.body.code).toBe('CANCEL_BELOW_PAID');
    const ok = await ctx.call('POST', `/order-lines/${pizza.id}/cancel`, { quantity: 1, reason: 'Erreur de saisie', prepared: false }, d.tokens.manager);
    expect(ok.total).toBe('2200.00');
    expect(ok.balance).toBe('600.00');
  });

  test('a table with a balance cannot be released without a manager', async () => {
    const r = await ctx.raw('POST', `/tables/${tableId}/release`, {}, d.tokens.waiter);
    expect(r.status).toBe(403);
    const promo = await ctx.raw('POST', `/bills/${billId}/promo`, { code: 'BIENVENUE10' }, d.tokens.cashier);
    expect(promo.body.code).toBe('PROMO_AFTER_PAYMENT');
    await ctx.call('POST', `/bills/${billId}/payments`, { method: 'CARD_TPE', mode: 'AMOUNT', amount: '600' }, d.tokens.cashier);
    await ctx.call('POST', `/tables/${tableId}/release`, {}, d.tokens.waiter);
    const bill = await ctx.call('GET', `/bills/${billId}`, undefined, d.tokens.manager);
    expect(bill.status).toBe('CLOSED');
  });

  test('a cash refund takes exact pieces from the drawer and needs a manager PIN', async () => {
    const pay = await ctx.prisma.base.payment.findFirstOrThrow({ where: { billId, method: 'CASH' } });
    const denied = await ctx.raw('POST', `/payments/${pay.id}/refunds`, { amount: '300', reason: 'Plat froid' }, d.tokens.cashier);
    expect(denied.status).toBe(403);
    const r = await ctx.call('POST', `/payments/${pay.id}/refunds`, { amount: '300', reason: 'Plat froid', managerUsername: 'demo.manager', managerPin: '9999' }, d.tokens.cashier);
    expect(r.pieces).toEqual({ 200: 1, 100: 1 });
  });

  test('closing the till compares the count with the expected drawer', async () => {
    await ctx.call('POST', '/register/close/start', {}, d.tokens.cashier);
    const pv = await ctx.raw('POST', `/bills/${billId}/payments/cash/preview`, { mode: 'AMOUNT', amount: '10', received: [{ value: 10, quantity: 1 }] }, d.tokens.cashier);
    expect(pv.status).toBe(409);
    // expected 5800 − 300 refund = 5500; we count 5400 → gap −100
    const z = await ctx.call('POST', '/register/close', { pieces: [{ value: 2000, quantity: 1 }, { value: 1000, quantity: 2 }, { value: 500, quantity: 1 }, { value: 200, quantity: 3 }, { value: 100, quantity: 3 }] }, d.tokens.cashier);
    expect(z.expected).toBe('5500.00');
    expect(z.counted).toBe('5400.00');
    expect(z.difference).toBe('-100.00');
    const notes = await ctx.call('GET', '/notifications', undefined, d.tokens.manager);
    expect(notes.some((n: { type: string }) => n.type === 'TILL_GAP')).toBe(true);
  });
});

describe('cash: change impossible → manager intervention (CAI-04)', () => {
  test('blocked until a manager chooses; change from outside is recorded', async () => {
    await ctx.call('POST', '/register/open', { pieces: [{ value: 2000, quantity: 2 }] }, d.tokens.cashier);
    const b = await ctx.call('POST', '/bills', { channel: 'TAKEAWAY' }, d.tokens.cashier);
    await ctx.call('POST', '/orders', { billId: b.id, lines: [{ variantId: d.variants['Café/Express'], quantity: 5 }] }, d.tokens.cashier);
    const pv = await ctx.call('POST', `/bills/${b.id}/payments/cash/preview`, { mode: 'AMOUNT', amount: '500', received: [{ value: 1000, quantity: 1 }] }, d.tokens.cashier);
    expect(pv.status).toBe('CHANGE_IMPOSSIBLE');
    const blocked = await ctx.raw('POST', `/bills/${b.id}/payments/cash/confirm`, { previewId: pv.previewId }, d.tokens.cashier);
    expect(blocked.body.code).toBe('CHANGE_IMPOSSIBLE');
    const iv = await ctx.call('POST', `/bills/${b.id}/payments/cash/intervention`, { previewId: pv.previewId, resolution: 'OUTSIDE_CHANGE', reason: 'Monnaie prise au coffre', managerUsername: 'demo.manager', managerPin: '9999' }, d.tokens.cashier);
    expect(iv.status).toBe('OUTSIDE_CHANGE');
    const done = await ctx.call('POST', `/bills/${b.id}/payments/cash/confirm`, { previewId: pv.previewId }, d.tokens.cashier);
    expect(done.billStatus).toBe('CLOSED'); // takeaway closes when paid
    const reg = await ctx.call('GET', '/register/current', undefined, d.tokens.cashier);
    expect(reg.drawerTotal).toBe('5000.00');
    expect(reg.expected).toBe('5000.00');
    const audit = await ctx.call('GET', '/audit?action=cash.intervention', undefined, d.tokens.manager);
    expect(audit.items.length).toBe(1);
  });
});

describe('online QR payment (AD-15)', () => {
  test('current sitting only, signed webhook, a repeated webhook changes nothing', async () => {
    const table = await ctx.prisma.base.diningTable.findUniqueOrThrow({ where: { id: d.tables[1].id } });
    const closed = await ctx.call('GET', `/qr/${table.qrToken}`);
    expect(closed.open).toBe(false);
    const opened = await ctx.call('POST', `/tables/${table.id}/open`, {}, d.tokens.waiter);
    await ctx.call('POST', '/orders', { billId: opened.bill.id, lines: [{ variantId: d.variants['Coca-Cola/33cl'], quantity: 3 }] }, d.tokens.waiter);
    const page = await ctx.call('GET', `/qr/${table.qrToken}`);
    expect(page.bill.total).toBe('450.00');
    expect(page.onlinePayment).toBe(true);

    const wrongSession = await ctx.raw('POST', `/qr/${table.qrToken}/pay`, { session: 'x'.repeat(20), mode: 'AMOUNT', amount: '100' });
    expect(wrongSession.status).toBe(404);
    const start = await ctx.call('POST', `/qr/${table.qrToken}/pay`, { session: page.session, mode: 'AMOUNT', amount: '200' });
    const busy = await ctx.raw('POST', `/bills/${opened.bill.id}/payments`, { method: 'CARD_TPE', mode: 'AMOUNT', amount: '50' }, d.tokens.cashier);
    expect(busy.body.code).toBe('PAYMENT_IN_PROGRESS');

    const ref = start.checkoutUrl.split('/checkout/')[1].split('?')[0];
    const bad = await ctx.raw('POST', '/webhooks/payment/simulator', { eventId: 'e1', providerRef: ref, outcome: 'SUCCEEDED', amount: '200.00' }, undefined, { 'X-Signature': 'nope' });
    expect(bad.status).toBe(401);
    const ok = await ctx.call('POST', `/simulator/checkout/${ref}/complete?outcome=SUCCEEDED`);
    expect(ok.result).toBe('confirmed');
    const status = await ctx.call('GET', `/qr/payments/${start.paymentId}?session=${page.session}`);
    expect(status.status).toBe('CONFIRMED');
    expect(status.balance).toBe('250.00');

    // the provider sends the same event again
    const ev = await ctx.prisma.base.webhookEvent.findFirstOrThrow({ orderBy: { receivedAt: 'desc' } });
    const { SimulatorProvider } = await import('../src/payment/provider.js');
    const sim = ctx.app.get(SimulatorProvider);
    const body = JSON.stringify(ev.payload);
    const dup = await ctx.raw('POST', '/webhooks/payment/simulator', JSON.parse(body), undefined, { 'X-Signature': sim.sign(body), 'Content-Type': 'application/json' });
    expect(dup.body.duplicate).toBe(true);
    const bill = await ctx.call('GET', `/bills/${opened.bill.id}`, undefined, d.tokens.cashier);
    expect(bill.paid).toBe('200.00');
    expect(bill.mode).toBe('AMOUNT');
  });
});

describe('reports', () => {
  test('JSON, PDF and Excel in French, English and Arabic', async () => {
    const day = new Date().toISOString().slice(0, 10);
    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const sales = await ctx.call('GET', `/reports/sales?from=${yesterday}&to=${tomorrow}&lang=ar`, undefined, d.tokens.manager);
    expect(sales.title).toBe('المبيعات');
    expect(sales.tables[0].total[1]).toBeGreaterThanOrEqual(3);
    for (const code of ['finance', 'items', 'servers', 'cash', 'stock', 'losses', 'purchases', 'expenses', 'partners']) {
      await ctx.call('GET', `/reports/${code}?from=${day}&to=${day}`, undefined, d.tokens.manager);
    }
    const { app } = ctx;
    const request = (await import('supertest')).default;
    const pdf = await request(app.getHttpServer()).get(`/api/v1/reports/finance?format=pdf&lang=ar&from=${yesterday}&to=${tomorrow}`).set('Authorization', `Bearer ${d.tokens.manager}`).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(pdf.status).toBe(200);
    expect((pdf.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
    const xlsx = await request(app.getHttpServer()).get(`/api/v1/reports/items?format=xlsx&lang=fr`).set('Authorization', `Bearer ${d.tokens.manager}`).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect((xlsx.body as Buffer).subarray(0, 2).toString()).toBe('PK');
    const dash = await ctx.call('GET', '/dashboard', undefined, d.tokens.manager);
    expect(dash.bills).toBeGreaterThanOrEqual(3);
  });
});
