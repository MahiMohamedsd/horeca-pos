import { Ctx, demo, resetDb, startApp } from './helpers.js';
import type { Demo } from '../scripts/demo.js';
import { PLATFORM_ADMIN, login } from '../scripts/demo.js';

let ctx: Ctx;
let a: Demo;
let b: Demo;
beforeAll(async () => {
  ctx = await startApp();
  await resetDb(ctx);
  a = await demo(ctx, 'alpha');
  b = await demo(ctx, 'beta');
});
afterAll(async () => ctx.app.close());

const level = async (id: string) => Number((await ctx.prisma.base.stockLevel.findUniqueOrThrow({ where: { ingredientId: id } })).quantity);

describe('stock under concurrency and the manager override (AT-03, STK-02/04)', () => {
  test('two waiters order the last pizza at the same moment: only one succeeds', async () => {
    const dough = a.ingredients['Pâte à pizza'];
    // leave exactly one medium pizza of dough (250 g)
    await ctx.call('POST', '/inventories', { note: 'Test', lines: [{ ingredientId: dough, counted: '250' }] }, a.tokens.manager);
    expect(await level(dough)).toBe(250);
    const t1 = await ctx.call('POST', `/tables/${a.tables[2].id}/open`, {}, a.tokens.waiter);
    const t2 = await ctx.call('POST', `/tables/${a.tables[3].id}/open`, {}, a.tokens.manager);
    const order = (bill: string, token: string) =>
      ctx.raw('POST', '/orders', { billId: bill, lines: [{ variantId: a.variants['Margherita/Moyenne'], quantity: 1 }] }, token);
    const [r1, r2] = await Promise.all([order(t1.bill.id, a.tokens.waiter), order(t2.bill.id, a.tokens.manager)]);
    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([201, 409]);
    const refused = r1.status === 409 ? r1 : r2;
    expect(refused.body.code).toBe('STOCK_INSUFFICIENT');
    expect(refused.body.details.missing[0].ingredientId).toBe(dough);
    expect(await level(dough)).toBe(0);
  });

  test('a manager override lets the order through; the "fix later" task closes when stock comes back', async () => {
    const dough = a.ingredients['Pâte à pizza'];
    const t = await ctx.call('POST', `/tables/${a.tables[4].id}/open`, {}, a.tokens.waiter);
    const denied = await ctx.raw('POST', '/stock/overrides', { ingredientIds: [dough], reason: 'Livraison arrive' }, a.tokens.waiter);
    expect(denied.status).toBe(403);
    const ov = await ctx.call('POST', '/stock/overrides', { ingredientIds: [dough], reason: 'Livraison arrive', managerUsername: 'alpha.manager', managerPin: '9999' }, a.tokens.waiter);
    await ctx.call('POST', '/orders', { billId: t.bill.id, overrideToken: ov.overrideToken, lines: [{ variantId: a.variants['Margherita/Moyenne'], quantity: 1 }] }, a.tokens.waiter);
    expect(await level(dough)).toBe(-250);
    const reuse = await ctx.raw('POST', '/orders', { billId: t.bill.id, overrideToken: ov.overrideToken, lines: [{ variantId: a.variants['Margherita/Moyenne'], quantity: 1 }] }, a.tokens.waiter);
    expect(reuse.body.code).toBe('OVERRIDE_INVALID');
    const open = await ctx.call('GET', '/stock/overrides', undefined, a.tokens.manager);
    expect(open.filter((o: { task: string }) => o.task === 'OPEN').length).toBe(1);
    await ctx.call('POST', '/stock/receipts', { ingredientId: dough, quantity: '5', unit: 'kg', unitCost: '50' }, a.tokens.manager);
    expect(await level(dough)).toBe(4750);
    const after = await ctx.call('GET', '/stock/overrides', undefined, a.tokens.manager);
    expect(after.filter((o: { task: string }) => o.task === 'OPEN').length).toBe(0);
  });
});

describe('one till per restaurant (CAI-01)', () => {
  test('a second open is refused, even sent at the same time', async () => {
    const open = () => ctx.raw('POST', '/register/open', { pieces: [{ value: 1000, quantity: 1 }] }, a.tokens.cashier);
    const [r1, r2] = await Promise.all([open(), open()]);
    expect([r1.status, r2.status].sort()).toEqual([201, 409]);
    expect((r1.status === 409 ? r1 : r2).body.code).toBe('REGISTER_ALREADY_OPEN');
    // the other restaurant has its own till
    const other = await ctx.raw('POST', '/register/open', { pieces: [] }, b.tokens.cashier);
    expect(other.status).toBe(201);
  });
});

describe('tenant isolation and permissions (AT-19)', () => {
  test('a restaurant never sees another restaurant’s data', async () => {
    const bill = await ctx.call('POST', '/bills', { channel: 'TAKEAWAY' }, a.tokens.cashier);
    const r = await ctx.raw('GET', `/bills/${bill.id}`, undefined, b.tokens.manager);
    expect(r.status).toBe(404);
    const orders = await ctx.raw('POST', '/orders', { billId: bill.id, lines: [{ variantId: a.variants['Coca-Cola/33cl'], quantity: 1 }] }, b.tokens.manager);
    expect(orders.status).toBe(404);
    const menuB = await ctx.call('GET', '/menu', undefined, b.tokens.waiter);
    const ids = JSON.stringify(menuB);
    expect(ids.includes(a.variants['Coca-Cola/33cl'])).toBe(false);
  });

  test('the server refuses what the account may not do, even by a direct API call', async () => {
    expect((await ctx.raw('GET', '/reports/sales', undefined, a.tokens.waiter)).status).toBe(403);
    expect((await ctx.raw('POST', '/register/open', { pieces: [] }, a.tokens.waiter)).status).toBe(403);
    expect((await ctx.raw('GET', '/platform/restaurants', undefined, a.tokens.manager)).status).toBe(403);
    expect((await ctx.raw('GET', '/bills', undefined, a.tokens.platform)).status).toBe(403);
  });

  test('a permission removed by the manager is refused on the next call', async () => {
    const before = await ctx.raw('GET', '/register/current', undefined, a.tokens.cashier);
    expect(before.status).toBe(200);
    const perms: string[] = (await ctx.call('GET', `/users/${a.users.cashier}/permissions`, undefined, a.tokens.manager)).codes ??
      (await ctx.call('GET', `/users/${a.users.cashier}/permissions`, undefined, a.tokens.manager));
    await ctx.call('PUT', `/users/${a.users.cashier}/permissions`, { codes: perms.filter((c) => c !== 'cash.view') }, a.tokens.manager);
    const after = await ctx.raw('GET', '/register/current', undefined, a.tokens.cashier);
    expect(after.status).toBe(403);
  });

  test('a deactivated account is cut off at once', async () => {
    await ctx.call('POST', `/users/${a.users.waiter}/deactivate`, {}, a.tokens.manager);
    expect((await ctx.raw('GET', '/menu', undefined, a.tokens.waiter)).status).toBe(401);
  });
});

describe('licences (AD-03/04, decision 3)', () => {
  test('an activation code works once, even if two people type it at the same time', async () => {
    const platform = (await login(ctx.call, PLATFORM_ADMIN.username, PLATFORM_ADMIN.password)).accessToken;
    const code = await ctx.call('POST', `/platform/restaurants/${b.restaurantId}/activation-codes`, { validMonths: 1 }, platform);
    const act = () => ctx.raw('POST', '/licence/activate', { code: code.code }, b.tokens.manager);
    const [r1, r2] = await Promise.all([act(), act()]);
    expect([r1.status, r2.status].sort()).toEqual([200, 422]);
  });

  test('a suspended restaurant can read but not write', async () => {
    const platform = (await login(ctx.call, PLATFORM_ADMIN.username, PLATFORM_ADMIN.password)).accessToken;
    await ctx.call('POST', `/platform/restaurants/${b.restaurantId}/suspend`, { reason: 'Facture impayée' }, platform);
    expect((await ctx.raw('GET', '/menu', undefined, b.tokens.manager)).status).toBe(200);
    const w = await ctx.raw('POST', '/bills', { channel: 'TAKEAWAY' }, b.tokens.manager);
    expect(w.body.code).toBe('LICENCE_INACTIVE');
    await ctx.call('POST', `/platform/restaurants/${b.restaurantId}/reactivate`, { reason: 'Payé' }, platform);
    expect((await ctx.raw('POST', '/bills', { channel: 'TAKEAWAY' }, b.tokens.manager)).status).toBe(201);
  });

  test('without the STOCK option, orders still work and stock screens are closed', async () => {
    const c = await demo(ctx, 'gamma', { withStock: false });
    expect((await ctx.raw('GET', '/stock', undefined, c.tokens.manager)).body.code).toBe('FEATURE_NOT_SUBSCRIBED');
    const bill = await ctx.call('POST', '/bills', { channel: 'TAKEAWAY' }, c.tokens.manager);
    const o = await ctx.raw('POST', '/orders', { billId: bill.id, lines: [{ variantId: c.variants['Margherita/Grande'], quantity: 3 }] }, c.tokens.manager);
    expect(o.status).toBe(201);
  });
});
