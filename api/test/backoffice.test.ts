import { Ctx, demo, resetDb, startApp } from './helpers.js';
import type { Demo } from '../scripts/demo.js';

/** Read routes the back-office screens rely on (catalogue, preparations, prices, bridge, options). */
let ctx: Ctx;
let d: Demo;
beforeAll(async () => {
  ctx = await startApp();
  await resetDb(ctx);
  d = await demo(ctx);
});
afterAll(async () => ctx.app.close());

interface CatVariant { id: string; name: string; price: string; recipe: { ingredient: string; unit: string; quantity: string }[]; cost: string | null; margin: string | null }
interface CatItem { id: string; name: string; available: boolean; active: boolean; variants: CatVariant[] }
interface CatCategory { name: string; active: boolean; items: CatItem[] }

test('the catalogue gives each size its current recipe, material cost and margin', async () => {
  const cats = await ctx.call<CatCategory[]>('GET', '/catalog', undefined, d.tokens.manager);
  const marg = cats.flatMap((c) => c.items).find((i) => i.name === 'Margherita')!;
  const moy = marg.variants.find((v) => v.name === 'Moyenne')!;
  expect(moy.recipe.map((l) => l.ingredient)).toContain('Mozzarella');
  expect(moy.recipe.every((l) => ['g', 'ml', 'unit'].includes(l.unit))).toBe(true);
  expect(Number(moy.cost) + Number(moy.margin)).toBeCloseTo(Number(moy.price), 2);
  // Kitchen staff do not see costs.
  expect((await ctx.raw('GET', '/catalog', undefined, d.tokens.waiter)).status).toBe(403);
});

test('an item can be switched off alone, and inactive items stay in the back-office catalogue', async () => {
  const cats = await ctx.call<CatCategory[]>('GET', '/catalog', undefined, d.tokens.manager);
  const cafe = cats.flatMap((c) => c.items).find((i) => i.name === 'Café')!;
  await ctx.call('PATCH', `/items/${cafe.id}`, { available: false }, d.tokens.manager);
  await ctx.call('PATCH', `/items/${cafe.id}`, { active: false }, d.tokens.manager);
  const after = (await ctx.call<CatCategory[]>('GET', '/catalog', undefined, d.tokens.manager)).flatMap((c) => c.items).find((i) => i.id === cafe.id)!;
  expect(after).toMatchObject({ available: false, active: false });
  const menu = await ctx.call<{ items: { id: string }[] }[]>('GET', '/menu', undefined, d.tokens.waiter);
  expect(menu.flatMap((c) => c.items).some((i) => i.id === cafe.id)).toBe(false);
});

test('purchase prices are listed per ingredient, newest first', async () => {
  const mozza = d.ingredients['Mozzarella'];
  await ctx.call('POST', '/purchases', { lines: [{ ingredientId: mozza, quantity: '2', unit: 'kg', unitCost: '1500' }] }, d.tokens.manager);
  const rows = await ctx.call<{ quantity: string; unitCost: string }[]>('GET', `/ingredients/${mozza}/price-history`, undefined, d.tokens.manager);
  expect(rows[0]).toMatchObject({ quantity: '2000' });
  expect(Number(rows[0].unitCost)).toBeCloseTo(1.5, 4); // per gram
});

test('a preparation shows its current recipe and yield', async () => {
  const dough = await ctx.call<{ id: string }>('POST', '/ingredients', { name: 'Pâte maison', baseUnit: 'g', isSubRecipe: true }, d.tokens.manager);
  await ctx.call('PUT', `/ingredients/${dough.id}/recipe`, { lines: [{ ingredientId: d.ingredients['Mozzarella'], quantity: '100' }], yieldQty: '1000' }, d.tokens.manager);
  const subs = await ctx.call<{ ingredientId: string; version: number; yieldQty: string }[]>('GET', '/sub-recipes', undefined, d.tokens.manager);
  expect(subs.find((s) => s.ingredientId === dough.id)).toMatchObject({ version: 1, yieldQty: '1000' });
});

test('the print bridge reports set up / online, only for its own restaurant', async () => {
  expect(await ctx.call('GET', '/printers/bridge', undefined, d.tokens.manager)).toMatchObject({ configured: false, online: false });
  const { bridgeToken } = await ctx.call<{ bridgeToken: string }>('POST', '/printers/bridge-token', {}, d.tokens.manager);
  await ctx.raw('POST', '/bridge/heartbeat', {}, undefined, { 'x-bridge-token': bridgeToken });
  expect(await ctx.call('GET', '/printers/bridge', undefined, d.tokens.manager)).toMatchObject({ configured: true, online: true });
  const other = await demo(ctx, 'other');
  expect(await ctx.call('GET', '/printers/bridge', undefined, other.tokens.manager)).toMatchObject({ configured: false });
});

test('the Evolvit console lists the paid options', async () => {
  const features = await ctx.call<{ code: string }[]>('GET', '/platform/features', undefined, d.tokens.platform);
  expect(features.map((f) => f.code).sort()).toEqual(['ADVANCED_REPORTS', 'PLATFORMS', 'QR_PAY', 'STOCK']);
  expect((await ctx.raw('GET', '/platform/features', undefined, d.tokens.manager)).status).toBe(403);
});
