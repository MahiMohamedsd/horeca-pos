/**
 * Demo restaurant built through the real API (so the seed also proves the API works).
 * Used by `npm run seed` and by the integration tests.
 */
export type Call = <T = any>(method: string, path: string, body?: unknown, token?: string, headers?: Record<string, string>) => Promise<T>;

export const PLATFORM_ADMIN = { username: 'evolvit.admin', password: 'Evolvit#2026!' };
export const DEMO_PASSWORD = 'Demo#2026!';

export interface Demo {
  restaurantId: string;
  tokens: { platform: string; manager: string; cashier: string; waiter: string };
  users: Record<'manager' | 'cashier' | 'waiter', string>;
  tables: { id: string; number: string; qrToken?: string }[];
  variants: Record<string, string>;
  ingredients: Record<string, string>;
  options: Record<string, string>;
  partnerId: string;
}

export async function login(call: Call, username: string, password: string) {
  const s = await call<{ accessToken: string; user: { id: string } }>('POST', '/auth/login', { username, password });
  return s;
}

export async function buildDemo(call: Call, opts: { name?: string; prefix?: string; withStock?: boolean } = {}): Promise<Demo> {
  const prefix = opts.prefix ?? 'demo';
  const platform = (await login(call, PLATFORM_ADMIN.username, PLATFORM_ADMIN.password)).accessToken;

  // 1. Evolvit creates the restaurant and its manager, gives an activation code and the options.
  const r = await call<{ id: string }>('POST', '/platform/restaurants', {
    name: opts.name ?? 'Restaurant Démo', address: 'Alger centre', phone: '+213 21 00 00 00',
    manager: { username: `${prefix}.manager`, fullName: 'Amina Gérante', password: DEMO_PASSWORD },
  }, platform);
  const code = await call<{ code: string }>('POST', `/platform/restaurants/${r.id}/activation-codes`, { validMonths: 12 }, platform);
  const today = new Date().toISOString().slice(0, 10);
  const nextYear = new Date(Date.now() + 365 * 86_400_000).toISOString().slice(0, 10);
  for (const f of [...(opts.withStock === false ? [] : ['STOCK']), 'QR_PAY', 'PLATFORMS', 'ADVANCED_REPORTS']) {
    await call('PUT', `/platform/restaurants/${r.id}/subscriptions/${f}`, { startsOn: today, endsOn: nextYear }, platform);
  }

  // 2. The manager activates the licence and sets up the team.
  const m = await login(call, `${prefix}.manager`, DEMO_PASSWORD);
  const manager = m.accessToken;
  await call('POST', '/licence/activate', { code: code.code }, manager);
  const presets = await call<{ id: string; name: string }[]>('GET', '/presets', undefined, manager);
  const preset = (n: string) => presets.find((p) => p.name === n)!.id;
  const cashier = await call<{ id: string }>('POST', '/users', { username: `${prefix}.cashier`, fullName: 'Karim Caissier', password: DEMO_PASSWORD, pin: '1234', presetId: preset('Cashier') }, manager);
  const waiter = await call<{ id: string }>('POST', '/users', { username: `${prefix}.waiter`, fullName: 'Yacine Serveur', password: DEMO_PASSWORD, pin: '4321', presetId: preset('Waiter') }, manager);
  await call('PATCH', `/users/${m.user.id}`, { pin: '9999' }, manager);

  // 3. Printers, floor plan.
  const kitchen = await call<{ id: string }>('POST', '/printers', { name: 'Cuisine', station: 'KITCHEN', address: '192.168.1.50:9100' }, manager);
  const bar = await call<{ id: string }>('POST', '/printers', { name: 'Bar', station: 'BAR', address: '192.168.1.51:9100' }, manager);
  await call('POST', '/printers', { name: 'Caisse', station: 'CASH', address: '192.168.1.52:9100' }, manager);
  const floor = await call<{ id: string }>('POST', '/floors', { name: 'Rez-de-chaussée' }, manager);
  const room = await call<{ id: string }>('POST', '/rooms', { name: 'Salle principale', floorId: floor.id }, manager);
  const terrace = await call<{ id: string }>('POST', '/rooms', { name: 'Terrasse', floorId: floor.id }, manager);
  const tables: Demo['tables'] = [];
  for (let i = 1; i <= 8; i++) tables.push(await call('POST', '/tables', { roomId: i <= 6 ? room.id : terrace.id, number: String(i), capacity: i <= 6 ? 4 : 6 }, manager));

  // 4. Ingredients (base units g / ml / unit) with an average cost per base unit.
  const ing: Record<string, string> = {};
  const ingredients: [string, string, string, string][] = [
    ['Pâte à pizza', 'g', '0.05', '2000'], ['Mozzarella', 'g', '0.9', '1000'], ['Sauce tomate', 'ml', '0.12', '1000'],
    ['Viande hachée', 'g', '1.6', '1000'], ['Pain burger', 'unit', '25', '20'], ['Frites', 'g', '0.3', '2000'],
    ['Coca-Cola 33cl', 'unit', '60', '24'], ['Café', 'g', '2.5', '200'], ['Lait', 'ml', '0.13', '1000'],
  ];
  for (const [name, baseUnit, avgCost, lowThreshold] of ingredients) {
    ing[name] = (await call<{ id: string }>('POST', '/ingredients', { name, baseUnit, avgCost, lowThreshold }, manager)).id;
  }

  // 5. Menu: categories routed to printers, items with variants and options, versioned recipes.
  const cPizza = await call<{ id: string }>('POST', '/categories', { name: 'Pizzas', printerId: kitchen.id, sort: 1 }, manager);
  const cBurger = await call<{ id: string }>('POST', '/categories', { name: 'Burgers', printerId: kitchen.id, sort: 2 }, manager);
  const cDrinks = await call<{ id: string }>('POST', '/categories', { name: 'Boissons', printerId: bar.id, sort: 3 }, manager);
  const variants: Record<string, string> = {};
  const options: Record<string, string> = {};
  const item = async (categoryId: string, name: string, vs: [string, string][], opts: unknown[] = []) => {
    const it = await call<{ id: string; variants: { id: string; name: string }[]; options: { id: string; name: string }[] }>(
      'POST', '/items', { categoryId, name, kind: 'RECIPE', variants: vs.map(([n, price]) => ({ name: n, price })), options: opts }, manager);
    for (const v of it.variants) variants[`${name}/${v.name}`] = v.id;
    for (const o of it.options) options[`${name}/${o.name}`] = o.id;
    return it;
  };
  await item(cPizza.id, 'Margherita', [['Moyenne', '900'], ['Grande', '1300']], [
    { name: 'Extra mozzarella', kind: 'ADD', ingredientId: ing['Mozzarella'], quantity: '50', priceDelta: '150' },
  ]);
  await item(cBurger.id, 'Cheeseburger', [['Standard', '750']], [
    { name: 'Sans fromage', kind: 'REMOVE', ingredientId: ing['Mozzarella'] },
  ]);
  await item(cDrinks.id, 'Coca-Cola', [['33cl', '150']]);
  await item(cDrinks.id, 'Café', [['Express', '100'], ['Crème', '150']]);
  const recipe = (key: string, lines: [string, string, boolean?][]) =>
    call('PUT', `/variants/${variants[key]}/recipe`, { lines: lines.map(([n, q, removable]) => ({ ingredientId: ing[n], quantity: q, removable: !!removable })) }, manager);
  await recipe('Margherita/Moyenne', [['Pâte à pizza', '250'], ['Mozzarella', '120'], ['Sauce tomate', '80']]);
  await recipe('Margherita/Grande', [['Pâte à pizza', '350'], ['Mozzarella', '180'], ['Sauce tomate', '120']]);
  await recipe('Cheeseburger/Standard', [['Pain burger', '1'], ['Viande hachée', '150'], ['Mozzarella', '30', true], ['Frites', '150']]);
  await recipe('Coca-Cola/33cl', [['Coca-Cola 33cl', '1']]);
  await recipe('Café/Express', [['Café', '8']]);
  await recipe('Café/Crème', [['Café', '8'], ['Lait', '100']]);

  // 6. First delivery (stock in), a promo code and a delivery platform.
  if (opts.withStock !== false) {
    await call('POST', '/purchases', {
      purchasedOn: today, reference: 'BL-0001', lines: [
        { ingredientId: ing['Pâte à pizza'], quantity: '10', unit: 'kg', unitCost: '50' },
        { ingredientId: ing['Mozzarella'], quantity: '5', unit: 'kg', unitCost: '900' },
        { ingredientId: ing['Sauce tomate'], quantity: '5', unit: 'l', unitCost: '120' },
        { ingredientId: ing['Viande hachée'], quantity: '4', unit: 'kg', unitCost: '1600' },
        { ingredientId: ing['Pain burger'], quantity: '40', unit: 'unit', unitCost: '25' },
        { ingredientId: ing['Frites'], quantity: '10', unit: 'kg', unitCost: '300' },
        { ingredientId: ing['Coca-Cola 33cl'], quantity: '48', unit: 'unit', unitCost: '60' },
        { ingredientId: ing['Café'], quantity: '1', unit: 'kg', unitCost: '2500' },
        { ingredientId: ing['Lait'], quantity: '6', unit: 'l', unitCost: '130' },
      ],
    }, manager, { 'Idempotency-Key': `seed-purchase-${r.id}` });
  }
  await call('POST', '/promo-codes', { code: 'BIENVENUE10', kind: 'PERCENT', value: '10' }, manager, { 'Idempotency-Key': `seed-promo-${r.id}` });
  const partner = await call<{ id: string }>('POST', '/partners', { name: 'Yassir Food', code: 'YASSIR', commissionKind: 'PERCENT', commissionValue: '20' }, manager, { 'Idempotency-Key': `seed-partner-${r.id}` });

  const c = await login(call, `${prefix}.cashier`, DEMO_PASSWORD);
  const w = await login(call, `${prefix}.waiter`, DEMO_PASSWORD);
  return {
    restaurantId: r.id,
    tokens: { platform, manager, cashier: c.accessToken, waiter: w.accessToken },
    users: { manager: m.user.id, cashier: cashier.id, waiter: waiter.id },
    tables, variants, ingredients: ing, options, partnerId: partner.id,
  };
}
