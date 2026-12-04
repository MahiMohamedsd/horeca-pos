#!/usr/bin/env node
/**
 * Fills an EMPTY database with a demo restaurant, for demonstrations and screen checks.
 *
 *   node scripts/demo-seed.mjs [baseUrl] [superAdminPassword]
 *
 * Creates "Le Fennec" (licence activated, every option on), a menu with recipes and stock,
 * two rooms of tables, a printer, three accounts (manager.demo, cashier.demo, server.demo,
 * all with the password "demo-pass-123"), and a few orders and payments. Never run it against
 * a production database: it creates real records.
 */
const base = process.argv[2] ?? 'http://localhost:8080';
const adminPassword = process.argv[3] ?? process.env.POS_BOOTSTRAP_ADMIN_PASSWORD;
const PASSWORD = 'demo-pass-123';

async function call(method, path, token, body) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : undefined;
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${text}`);
  return data;
}
const login = async (username, password) => (await call('POST', '/api/auth/login', null, { username, password })).token;
const uuid = () => crypto.randomUUID();

if (!adminPassword) {
  console.error('Pass the super admin password (argument or POS_BOOTSTRAP_ADMIN_PASSWORD).');
  process.exit(1);
}

const admin = await login('superadmin', adminPassword);
const restaurant = await call('POST', '/api/platform/restaurants', admin, {
  name: 'Le Fennec', address: '12 rue Didouche Mourad, Alger', phone: '0550 00 00 00',
  managerUsername: 'manager.demo', managerFullName: 'Samir Benali', managerPassword: PASSWORD,
});
const { code } = await call('POST', `/api/platform/restaurants/${restaurant.id}/activation-codes`, admin, { validDays: 7 });
for (const f of ['STOCK', 'PURCHASES', 'PARTNERS', 'QR_PAYMENT', 'REPORTS_PLUS', 'NOTIFICATIONS']) {
  await call('PUT', `/api/platform/restaurants/${restaurant.id}/subscriptions/${f}`, admin, { status: 'ACTIVE' });
}
let manager = await login('manager.demo', PASSWORD);
await call('POST', '/api/activation', manager, { code });

await call('PUT', '/api/restaurant/settings', manager, {
  name: 'Le Fennec', address: '12 rue Didouche Mourad, Alger', phone: '0550 00 00 00', primaryColor: '#9a3412',
  defaultLanguage: 'fr', paymentMethods: ['CASH', 'CARD', 'QR'], receiptFooter: 'Merci de votre visite !',
});

// Spaces.
const floor = await call('POST', '/api/floors', manager, { name: 'Rez-de-chaussée' });
const salle = await call('POST', '/api/rooms', manager, { floorId: floor.id, name: 'Salle' });
const terrasse = await call('POST', '/api/rooms', manager, { floorId: floor.id, name: 'Terrasse' });
const tables = [];
for (let n = 1; n <= 8; n++) tables.push(await call('POST', '/api/tables', manager, { roomId: salle.id, number: String(n), capacity: n % 3 === 0 ? 6 : 4 }));
for (let n = 20; n <= 23; n++) tables.push(await call('POST', '/api/tables', manager, { roomId: terrasse.id, number: String(n), capacity: 2 }));

// Printer and menu.
const kitchen = await call('POST', '/api/printers', manager, { name: 'Cuisine', station: 'KITCHEN', address: '192.168.1.50:9100' });
const bar = await call('POST', '/api/printers', manager, { name: 'Bar', station: 'BAR', address: '192.168.1.51:9100' });
const ing = async (name, baseUnit, amount, per, lowThreshold) =>
  (await call('POST', '/api/ingredients', manager, { name, baseUnit, tracking: 'AUTOMATIC', cost: { amount, per }, lowThreshold })).id;
const cheese = await ing('Mozzarella', 'G', 1800, 'KG', 1000);
const flour = await ing('Farine', 'G', 120, 'KG', 2000);
const tomato = await ing('Sauce tomate', 'G', 400, 'KG', 1000);
const beef = await ing('Viande hachée', 'G', 2200, 'KG', 1000);
const bread = await ing('Pain burger', 'UNIT', 25, 'UNIT', 20);
const soda = await ing('Canette soda', 'UNIT', 60, 'UNIT', 24);
const water = await ing('Eau 50 cl', 'UNIT', 25, 'UNIT', 24);
for (const [id, qty, unit] of [[cheese, 8, 'KG'], [flour, 20, 'KG'], [tomato, 6, 'KG'], [beef, 7, 'KG'], [bread, 60, 'UNIT'], [soda, 96, 'UNIT'], [water, 120, 'UNIT']]) {
  await call('POST', '/api/stock/counts', manager, { ingredientId: id, quantity: qty, unit });
}

const pizzas = await call('POST', '/api/categories', manager, { name: 'Pizzas', printerId: kitchen.id });
const burgers = await call('POST', '/api/categories', manager, { name: 'Burgers', printerId: kitchen.id });
const drinks = await call('POST', '/api/categories', manager, { name: 'Boissons', printerId: bar.id });
const item = async (categoryId, name, variants, recipe, options = []) => {
  const it = await call('POST', '/api/items', manager, { categoryId, name, kind: 'RECIPE', variants });
  for (const v of it.variants) {
    const factor = v.name === 'Grande' ? 1.5 : 1;
    await call('PUT', `/api/variants/${v.id}/recipe`, manager, { lines: recipe.map(([ingredientId, q, unit, removable]) => ({ ingredientId, quantity: q * factor, unit, removable: !!removable })) });
  }
  for (const o of options) await call('POST', `/api/items/${it.id}/options`, manager, o);
  return it;
};
const direct = async (categoryId, name, price, ingredientId) =>
  call('POST', '/api/items', manager, { categoryId, name, kind: 'DIRECT', directIngredientId: ingredientId, variants: [{ name: 'Normal', price }] });

const margherita = await item(pizzas.id, 'Margherita', [{ name: 'Moyenne', price: 800 }, { name: 'Grande', price: 1100 }],
  [[flour, 200, 'G'], [tomato, 80, 'G'], [cheese, 120, 'G', true]],
  [{ name: 'Mozzarella', kind: 'ADD', ingredientId: cheese, quantity: 60, unit: 'G', priceDelta: 150 }]);
const reine = await item(pizzas.id, 'Reine', [{ name: 'Moyenne', price: 950 }, { name: 'Grande', price: 1300 }],
  [[flour, 200, 'G'], [tomato, 80, 'G'], [cheese, 120, 'G']]);
const burger = await item(burgers.id, 'Burger Fennec', [{ name: 'Normal', price: 900 }],
  [[bread, 1, 'UNIT'], [beef, 150, 'G'], [cheese, 30, 'G', true]],
  [{ name: 'Fromage', kind: 'REMOVE', ingredientId: cheese }]);
const coke = await direct(drinks.id, 'Soda', 150, soda);
const eau = await direct(drinks.id, 'Eau minérale', 80, water);

// Staff.
await call('POST', '/api/users', manager, { username: 'cashier.demo', fullName: 'Nadia Cherif', password: PASSWORD, role: 'CASHIER' });
await call('POST', '/api/users', manager, { username: 'server.demo', fullName: 'Karim Haddad', password: PASSWORD, role: 'SERVER' });
const cashier = await login('cashier.demo', PASSWORD);
const server = await login('server.demo', PASSWORD);
await call('POST', '/api/promo-codes', manager, { code: 'BIENVENUE10', kind: 'PERCENT', value: 10 });
await call('POST', '/api/partners', manager, { name: 'Yassir', code: 'YASSIR', commissionKind: 'PERCENT', commissionValue: 18 });
await call('POST', '/api/suppliers', manager, { name: 'Laiterie du Centre', phone: '021 00 00 00' });
await call('POST', '/api/expenses', manager, { category: 'RENT', kind: 'FIXED', amount: 120000, description: 'Loyer du mois' });

// Activity: three tables in service, one paid, one takeaway.
const v = (it, i = 0) => it.variants[i].id;
const order = (token, body) => call('POST', '/api/orders', token, { requestId: uuid(), ...body });
await call('POST', '/api/register/open', cashier, { counts: { '1000': 5, '500': 6, '200': 10, '100': 10, '50': 10, '20': 10, '10': 10 } });
const t1 = await order(server, { tableId: tables[0].id, lines: [{ variantId: v(margherita), quantity: 2 }, { variantId: v(coke), quantity: 2 }] });
await order(server, { tableId: tables[2].id, lines: [{ variantId: v(burger), quantity: 3, note: 'Bien cuit' }, { variantId: v(eau), quantity: 3 }] });
await order(server, { tableId: tables[8].id, lines: [{ variantId: v(reine, 1), quantity: 1 }] });
await call('POST', `/api/bills/${t1.id}/payments`, cashier, { requestId: uuid(), method: 'CARD', reference: 'TPE-1042' });
const take = await order(cashier, { channel: 'TAKEAWAY', lines: [{ variantId: v(margherita, 1), quantity: 1 }, { variantId: v(coke), quantity: 1 }] });
await call('POST', `/api/bills/${take.id}/payments`, cashier, { requestId: uuid(), method: 'CASH', received: { '2000': 1 } });

console.log(`Demo ready on ${base}
  manager.demo / ${PASSWORD}   (back office)
  cashier.demo / ${PASSWORD}   (till)
  server.demo  / ${PASSWORD}   (floor)
  Table 3 QR page: ${(await call('GET', `/api/tables/${tables[2].id}/qr`, manager)).content}`);
