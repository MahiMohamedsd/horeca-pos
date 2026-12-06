/**
 * Turns the NestJS API answers into the shapes the screens use (lib/types.ts), and wraps the
 * multi-step actions (open a table then send the order…). Keeping this in one place lets the
 * screens stay the same when the API grows.
 */
import { api, num } from './api';
import type { BillSummary, BillView, Channel, LineView, MenuCategory, OrderView, TableStatus } from './types';

// ───────────── raw API shapes ─────────────

interface ApiLine {
  id: string; orderId?: string; item: string; variant: string; quantity: number; cancelled: number; paid: number; unpaid: number;
  unitPrice: string; note: string | null; options: { name: string; kind: 'ADD' | 'REMOVE'; priceDelta: string }[] | null;
}
export interface ApiBill {
  id: string; number: number; channel: string; mode: 'ITEMS' | 'AMOUNT'; status: string; subtotal: string; discount: string; total: string;
  paid: string; balance: string; version: number; lines: ApiLine[]; tableId?: string | null; table?: string | null; refunded?: string;
  openedAt?: string; partnerId?: string | null;
  orders?: { id: string; number: number; serverId: string; server: string; submittedAt: string }[];
  payments?: { id: string; number: number; method: string; mode: string; status: string; amount: string; at: string }[];
}
interface ApiTable {
  id: string; number: string; capacity: number; roomId: string; state: 'FREE' | 'OCCUPIED' | 'RESERVED'; openedAt: string | null;
  bill: { id: string; number: number; total: string; balance: string; mode: string; status: string } | null;
}
interface ApiFloor { id: string; name: string; rooms: { id: string; name: string }[] }

const CHANNEL_IN: Record<string, Channel> = { TABLE: 'DINE_IN', TAKEAWAY: 'TAKEAWAY', PHONE: 'PHONE', WHATSAPP: 'SOCIAL', PLATFORM: 'PLATFORM' };
export const CHANNEL_OUT: Record<Channel, string> = { DINE_IN: 'TABLE', TAKEAWAY: 'TAKEAWAY', PHONE: 'PHONE', SOCIAL: 'WHATSAPP', PLATFORM: 'PLATFORM' };

// ───────────── bills ─────────────

export function toBillView(b: ApiBill): BillView {
  const closed = b.status === 'CLOSED' || b.status === 'CLOSED_WITH_LOSS';
  const line = (l: ApiLine): LineView => ({
    id: l.id, item: l.item, variant: l.variant, quantity: l.quantity, cancelled: l.cancelled, paid: l.paid, due: l.unpaid,
    unitPrice: num(l.unitPrice), amount: num(l.unitPrice) * (l.quantity - l.cancelled), note: l.note,
    options: (l.options ?? []).map((o) => ({ name: o.name, kind: o.kind, priceDelta: num(o.priceDelta) })),
  });
  const orders: OrderView[] = (b.orders ?? []).map((o) => ({
    id: o.id, number: o.number, status: 'SUBMITTED', version: 0, serverId: o.serverId, server: o.server, submittedAt: o.submittedAt,
    canModify: !closed, lines: b.lines.filter((l) => l.orderId === o.id).map(line),
  }));
  if (!b.orders) orders.push({ id: b.id, number: b.number, status: 'SUBMITTED', version: 0, serverId: '', server: '', submittedAt: b.openedAt ?? '', canModify: !closed, lines: b.lines.map(line) });
  const pending = (b.payments ?? []).filter((p) => p.status === 'PENDING').reduce((s, p) => s + num(p.amount), 0);
  return {
    id: b.id, number: b.number, channel: CHANNEL_IN[b.channel] ?? 'DINE_IN', status: closed ? 'CLOSED' : 'OPEN',
    tableId: b.tableId ?? null, table: b.table ?? null,
    total: num(b.subtotal), discount: num(b.discount), net: num(b.total), paid: num(b.paid), pending, refunded: num(b.refunded),
    balance: num(b.balance), settled: num(b.balance) <= 0 && num(b.total) > 0, version: b.version, openedAt: b.openedAt ?? '',
    orders, mode: b.mode, apiStatus: b.status, payments: b.payments ?? [], partnerId: b.partnerId ?? null,
  };
}

export const loadBill = async (id: string) => toBillView(await api<ApiBill>('GET', `/bills/${id}`));

export async function loadOpenBills(): Promise<BillSummary[]> {
  const rows = await api<{ id: string; number: number; channel: string; tableId: string | null; table: string | null; total: string; balance: string; openedAt: string }[]>('GET', '/bills');
  return rows.map((r) => ({ id: r.id, number: r.number, channel: CHANNEL_IN[r.channel] ?? 'DINE_IN', tableId: r.tableId, table: r.table, total: num(r.total), balance: num(r.balance), openedAt: r.openedAt }));
}

// ───────────── floor ─────────────

export async function loadFloor(): Promise<TableStatus[]> {
  const [tables, layout] = await Promise.all([api<ApiTable[]>('GET', '/tables'), api<ApiFloor[]>('GET', '/layout')]);
  const roomName = new Map(layout.flatMap((f) => f.rooms.map((r) => [r.id, r.name] as const)));
  return tables.map((x) => ({
    tableId: x.id, roomId: x.roomId, room: roomName.get(x.roomId) ?? null, number: x.number, capacity: x.capacity,
    state: x.bill && num(x.bill.balance) <= 0 && num(x.bill.total) > 0 ? 'PAID' : x.state === 'OCCUPIED' ? 'OCCUPIED' : 'FREE',
    billId: x.bill?.id ?? null, billNumber: x.bill?.number ?? null, total: x.bill ? num(x.bill.total) : null,
    balance: x.bill ? num(x.bill.balance) : null, server: null, openedAt: x.openedAt,
  }));
}

// ───────────── menu ─────────────

interface ApiCategory {
  id: string; name: string; sort: number; printerId: string | null; active: boolean;
  items: { id: string; categoryId: string; name: string; description: string | null; kind: 'SIMPLE' | 'RECIPE'; available: boolean; active: boolean;
    variants: { id: string; name: string; price: string; active: boolean; sort: number }[];
    options: { id: string; name: string; kind: 'ADD' | 'REMOVE'; ingredientId: string | null; quantity: string | null; priceDelta: string; active: boolean }[] }[];
}

export async function loadMenu(): Promise<MenuCategory[]> {
  const cats = await api<ApiCategory[]>('GET', '/menu');
  return cats.map((c) => ({
    id: c.id, name: c.name, sort: c.sort, printerId: c.printerId, active: c.active,
    items: c.items.map((i) => ({
      id: i.id, categoryId: i.categoryId, name: i.name, reference: null, description: i.description, instructions: null,
      kind: i.kind === 'SIMPLE' ? 'DIRECT' : 'RECIPE', available: i.available, active: i.active,
      variants: i.variants.map((v) => ({ id: v.id, name: v.name, price: num(v.price), active: v.active, recipeVersion: null, recipeVersionId: null, recipe: [], cost: null, margin: null })),
      options: i.options.map((o) => ({ id: o.id, name: o.name, kind: o.kind, ingredientId: o.ingredientId, quantity: o.quantity === null ? null : num(o.quantity), priceDelta: num(o.priceDelta), active: o.active })),
    })),
  }));
}

// ───────────── actions ─────────────

type OrderLines = { variantId: string; quantity: number; optionIds: string[]; note: string | null }[];

/**
 * Sends an order. For a free table the sitting is opened first (new bill, new QR session).
 * `key` stays the same until the API accepts the order, so a retry never sends it twice.
 */
export async function submitOrder(target: { tableId?: string; billId?: string | null; channel?: Channel; partnerId?: string }, lines: OrderLines, key: string, overrideToken?: string) {
  let billId = target.billId ?? null;
  if (!billId && target.tableId) {
    const opened = await api<{ bill: { id: string } }>('POST', `/tables/${target.tableId}/open`, {}, `${key}-open`).catch(async (e) => {
      if ((e as { code?: string }).code !== 'TABLE_ALREADY_OPEN' && (e as { details?: { reason?: string } }).details?.reason !== 'TABLE_ALREADY_OPEN') throw e;
      const t = (await loadFloor()).find((x) => x.tableId === target.tableId);
      return { bill: { id: t!.billId! } };
    });
    billId = opened.bill.id;
  }
  if (!billId) {
    const created = await api<{ id: string }>('POST', '/bills', { channel: CHANNEL_OUT[target.channel ?? 'TAKEAWAY'], partnerId: target.partnerId }, `${key}-bill`);
    billId = created.id;
  }
  const clean = lines.map((l) => ({ variantId: l.variantId, quantity: l.quantity, optionIds: l.optionIds, ...(l.note ? { note: l.note } : {}) }));
  await api('POST', '/orders', { billId, lines: clean, ...(overrideToken ? { overrideToken } : {}) }, key);
  return loadBill(billId);
}

export async function cancelLine(lineId: string, body: { quantity: number; prepared: boolean; reason: string }) {
  return toBillView(await api<ApiBill>('POST', `/order-lines/${lineId}/cancel`, body));
}

export const releaseTable = (tableId: string, approval?: { managerUsername: string; managerPin: string; reason?: string }) =>
  api('POST', `/tables/${tableId}/release`, approval ?? {});

// ───────────── cash and payments ─────────────

/** { "1000": 2 } (screen) → [{ value: 1000, quantity: 2 }] (API). */
export const toPieces = (counts: Record<string, number>) =>
  Object.entries(counts).filter(([, q]) => q > 0).map(([v, q]) => ({ value: Number(v), quantity: q }));

/** API payment methods → the translation keys the screens already have. */
export const methodKey = (m: string) => ({ CARD_TPE: 'CARD', ONLINE_QR: 'QR', PARTNER: 'PLATFORM' } as Record<string, string>)[m] ?? m;

export interface RegisterNow {
  id: string; status: string; cashierId: string; openedAt: string; opening: number; drawerTotal: number; expected: number;
  drawer: Record<string, number>;
}

export async function loadRegister(): Promise<RegisterNow | undefined> {
  const r = await api<{ open: boolean; id?: string; status?: string; cashierId?: string; openedAt?: string; opening?: string; drawerTotal?: string; expected?: string; drawer?: { value: number; quantity: number }[] }>('GET', '/register/current');
  if (!r.open) return undefined;
  return {
    id: r.id!, status: r.status!, cashierId: r.cashierId!, openedAt: r.openedAt!, opening: num(r.opening), drawerTotal: num(r.drawerTotal), expected: num(r.expected),
    drawer: Object.fromEntries((r.drawer ?? []).map((p) => [String(p.value), p.quantity])),
  };
}
