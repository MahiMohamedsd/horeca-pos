import { Controller, Get, Injectable, Module, Param, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { RequirePermission, RestaurantId } from '../common/decorators.js';
import { DomainError } from '../common/errors.js';
import { PermissionGuard } from '../common/guards.js';
import { D, Decimal, money } from '../common/money.js';
import { PrismaService } from '../common/prisma.service.js';
import type { AuthUser } from '../common/decorators.js';
import { CurrentUser } from '../common/decorators.js';
import type { Lang } from './labels.js';
import { ReportDoc, Table, toJson, toPdf, toXlsx } from './render.js';

export const REPORTS = ['finance', 'sales', 'items', 'servers', 'cash', 'stock', 'losses', 'purchases', 'expenses', 'partners'] as const;
type Code = (typeof REPORTS)[number];

/** Offset of a time zone from UTC, in minutes, at a given moment. */
function tzOffset(tz: string, at: Date) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
      .formatToParts(at).map((x) => [x.type, x.value]),
  );
  return Math.round((Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) - at.getTime()) / 60000);
}

/**
 * Business days (RAP-01): a day runs from the cut-off hour (04:00 by default) to the next cut-off,
 * in the restaurant's time zone, so a service that ends at 1 a.m. counts in the evening's day.
 */
export class Period {
  constructor(readonly from: string, readonly to: string, readonly start: Date, readonly end: Date, private tz: string, private cutoffMin: number) {}

  static of(from: string | undefined, to: string | undefined, tz: string, cutoff: string) {
    const [ch, cm] = cutoff.split(':').map(Number);
    const cutoffMin = ch * 60 + cm;
    const today = Period.dayOf(new Date(), tz, cutoffMin);
    const f = from ?? today;
    const t = to ?? f;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f) || !/^\d{4}-\d{2}-\d{2}$/.test(t) || f > t) throw new DomainError('VALIDATION_FAILED', { reason: 'BAD_PERIOD' });
    const startOf = (day: string) => {
      const [y, m, d] = day.split('-').map(Number);
      const local = Date.UTC(y, m - 1, d) + cutoffMin * 60000;
      return new Date(local - tzOffset(tz, new Date(local)) * 60000);
    };
    const [y, m, d] = t.split('-').map(Number);
    const next = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
    return new Period(f, t, startOf(f), startOf(next), tz, cutoffMin);
  }

  static dayOf(at: Date, tz: string, cutoffMin: number) {
    return new Date(at.getTime() + (tzOffset(tz, at) - cutoffMin) * 60000).toISOString().slice(0, 10);
  }

  day(at: Date) {
    return Period.dayOf(at, this.tz, this.cutoffMin);
  }

  get range() {
    return { gte: this.start, lt: this.end };
  }
}

const n = (v: Decimal | number | string | null | undefined) => Number(D(v ?? 0).toFixed(2));
const pct = (a: Decimal, b: Decimal) => (b.isZero() ? null : Number(a.div(b).times(100).toFixed(1)));
const add = (m: Map<string, Decimal>, k: string, v: Decimal.Value) => m.set(k, (m.get(k) ?? new Decimal(0)).plus(v));

@Injectable()
export class ReportService {
  constructor(private readonly prisma: PrismaService) {}

  async period(restaurantId: string, from?: string, to?: string) {
    const r = await this.prisma.base.restaurant.findUniqueOrThrow({ where: { id: restaurantId } });
    return { restaurant: r, p: Period.of(from, to, r.timezone, r.dayCutoff) };
  }

  async build(restaurantId: string, code: Code, from?: string, to?: string): Promise<ReportDoc> {
    const { restaurant, p } = await this.period(restaurantId, from, to);
    const notes: string[] = [];
    const tables = await this[code](p, notes);
    return { code, restaurant: restaurant.name, from: p.from, to: p.to, tables, notes };
  }

  /** Bills counted by the day they were opened; cancelled lines are excluded. */
  private async bills(p: Period) {
    return this.prisma.db.bill.findMany({ where: { openedAt: p.range }, orderBy: { openedAt: 'asc' } });
  }

  private async sales(p: Period): Promise<Table[]> {
    const bills = await this.bills(p);
    const days = new Map<string, { bills: number; gross: Decimal; disc: Decimal; net: Decimal }>();
    const channels = new Map<string, { bills: number; net: Decimal }>();
    for (const b of bills) {
      const d = days.get(p.day(b.openedAt)) ?? { bills: 0, gross: new Decimal(0), disc: new Decimal(0), net: new Decimal(0) };
      d.bills++; d.gross = d.gross.plus(b.subtotal); d.disc = d.disc.plus(b.discount); d.net = d.net.plus(b.total);
      days.set(p.day(b.openedAt), d);
      const c = channels.get(b.channel) ?? { bills: 0, net: new Decimal(0) };
      c.bills++; c.net = c.net.plus(b.total);
      channels.set(b.channel, c);
    }
    const tot = [...days.values()].reduce((a, d) => ({ bills: a.bills + d.bills, gross: a.gross.plus(d.gross), disc: a.disc.plus(d.disc), net: a.net.plus(d.net) }), { bills: 0, gross: new Decimal(0), disc: new Decimal(0), net: new Decimal(0) });
    const pays = await this.prisma.db.payment.groupBy({ by: ['method'], where: { status: 'CONFIRMED', needsReconcile: false, confirmedAt: p.range }, _sum: { amount: true }, _count: true });
    const refunds = await this.prisma.db.refund.aggregate({ where: { at: p.range }, _sum: { amount: true }, _count: true });
    const methodRows: (string | number)[][] = pays.map((x) => [x.method, x._count, n(x._sum.amount)]);
    if (refunds._count) methodRows.push(['REFUND', refunds._count, -n(refunds._sum.amount)]);
    return [
      {
        title: 'byDay',
        columns: [{ key: 'day', type: 'TEXT' }, { key: 'bills', type: 'INTEGER' }, { key: 'gross', type: 'MONEY' }, { key: 'discounts', type: 'MONEY' }, { key: 'net', type: 'MONEY' }, { key: 'averageTicket', type: 'MONEY' }],
        rows: [...days].map(([day, d]) => [day, d.bills, n(d.gross), n(d.disc), n(d.net), n(d.bills ? d.net.div(d.bills) : 0)]),
        total: ['total', tot.bills, n(tot.gross), n(tot.disc), n(tot.net), n(tot.bills ? tot.net.div(tot.bills) : 0)],
      },
      {
        title: 'byChannel',
        columns: [{ key: 'channel', type: 'TEXT' }, { key: 'bills', type: 'INTEGER' }, { key: 'net', type: 'MONEY' }],
        rows: [...channels].map(([c, v]) => [c, v.bills, n(v.net)]),
        total: ['total', tot.bills, n(tot.net)],
      },
      {
        title: 'byMethod',
        columns: [{ key: 'method', type: 'TEXT' }, { key: 'count', type: 'INTEGER' }, { key: 'amount', type: 'MONEY' }],
        rows: methodRows,
        total: ['total', methodRows.reduce((s, r) => s + (r[1] as number), 0), n(methodRows.reduce((s, r) => s.plus(r[2] as number), new Decimal(0)))],
      },
    ];
  }

  private async items(p: Period, notes: string[]): Promise<Table[]> {
    const lines = await this.prisma.db.orderLine.findMany({ where: { createdAt: p.range } });
    const m = new Map<string, { item: string; variant: string; qty: number; revenue: Decimal; cost: Decimal; unknown: boolean }>();
    for (const l of lines) {
      const q = l.quantity - l.cancelledQty;
      if (q <= 0) continue;
      const k = l.variantId;
      const e = m.get(k) ?? { item: l.itemName, variant: l.variantName, qty: 0, revenue: new Decimal(0), cost: new Decimal(0), unknown: false };
      e.qty += q; e.revenue = e.revenue.plus(D(l.unitPrice).times(q)); e.cost = e.cost.plus(D(l.unitCost).times(q));
      if (!l.recipeVersionId) e.unknown = true;
      m.set(k, e);
    }
    const rows = [...m.values()].sort((a, b) => b.revenue.cmp(a.revenue));
    if (rows.some((r) => r.unknown)) notes.push('unknownCostLines');
    const rev = rows.reduce((s, r) => s.plus(r.revenue), new Decimal(0));
    const cost = rows.reduce((s, r) => s.plus(r.cost), new Decimal(0));
    return [{
      title: 'items',
      columns: [{ key: 'item', type: 'TEXT' }, { key: 'variant', type: 'TEXT' }, { key: 'quantity', type: 'INTEGER' }, { key: 'revenue', type: 'MONEY' }, { key: 'materialCost', type: 'MONEY' }, { key: 'margin', type: 'MONEY' }, { key: 'marginRate', type: 'PERCENT' }],
      rows: rows.map((r) => [r.item, r.variant, r.qty, n(r.revenue), r.unknown ? null : n(r.cost), r.unknown ? null : n(r.revenue.minus(r.cost)), r.unknown ? null : pct(r.revenue.minus(r.cost), r.revenue)]),
      total: ['total', '', rows.reduce((s, r) => s + r.qty, 0), n(rev), n(cost), n(rev.minus(cost)), pct(rev.minus(cost), rev)],
    }];
  }

  private async servers(p: Period): Promise<Table[]> {
    const orders = await this.prisma.db.order.findMany({ where: { submittedAt: p.range }, include: { lines: true } });
    const users = await this.prisma.db.user.findMany({ select: { id: true, fullName: true } });
    const m = new Map<string, { orders: number; units: number; gross: Decimal }>();
    for (const o of orders) {
      const e = m.get(o.serverId) ?? { orders: 0, units: 0, gross: new Decimal(0) };
      e.orders++;
      for (const l of o.lines) { const q = l.quantity - l.cancelledQty; e.units += q; e.gross = e.gross.plus(D(l.unitPrice).times(q)); }
      m.set(o.serverId, e);
    }
    const rows = [...m].map(([id, e]) => [users.find((u) => u.id === id)?.fullName ?? id, e.orders, e.units, n(e.gross)]);
    return [{
      title: 'servers',
      columns: [{ key: 'server', type: 'TEXT' }, { key: 'orders', type: 'INTEGER' }, { key: 'units', type: 'INTEGER' }, { key: 'gross', type: 'MONEY' }],
      rows, total: ['total', rows.reduce((s, r) => s + (r[1] as number), 0), rows.reduce((s, r) => s + (r[2] as number), 0), n(rows.reduce((s, r) => s.plus(r[3] as number), new Decimal(0)))],
    }];
  }

  private async cash(p: Period): Promise<Table[]> {
    const sessions = await this.prisma.db.registerSession.findMany({ where: { openedAt: p.range }, orderBy: { openedAt: 'asc' } });
    const users = await this.prisma.db.user.findMany({ select: { id: true, fullName: true } });
    const fmt = (d: Date | null) => (d ? d.toISOString().slice(0, 16).replace('T', ' ') : '');
    const diff = sessions.reduce((s, x) => s.plus(x.difference ?? 0), new Decimal(0));
    return [{
      title: 'sessions',
      columns: [{ key: 'cashier', type: 'TEXT' }, { key: 'opened', type: 'TEXT' }, { key: 'closed', type: 'TEXT' }, { key: 'openingTotal', type: 'MONEY' }, { key: 'expected', type: 'MONEY' }, { key: 'counted', type: 'MONEY' }, { key: 'difference', type: 'MONEY' }],
      rows: sessions.map((s) => [users.find((u) => u.id === s.cashierId)?.fullName ?? '', fmt(s.openedAt), fmt(s.closedAt), n(s.openingTotal), s.expectedTotal ? n(s.expectedTotal) : null, s.countedTotal ? n(s.countedTotal) : null, s.difference ? n(s.difference) : null]),
      total: ['total', '', '', null, null, null, n(diff)],
    }];
  }

  private async stock(p: Period): Promise<Table[]> {
    const ings = await this.prisma.db.ingredient.findMany({ where: { active: true }, include: { level: true }, orderBy: { name: 'asc' } });
    const moves = await this.prisma.db.stockMovement.groupBy({ by: ['ingredientId', 'kind'], where: { at: p.range }, _sum: { quantity: true } });
    const all = await this.prisma.db.stockMovement.findMany({ where: { at: p.range }, select: { ingredientId: true, kind: true, quantity: true, unitCost: true } });
    const value = new Map<string, Decimal>();
    for (const m of all) add(value, `${m.ingredientId}:${m.kind}`, D(m.quantity).times(m.unitCost));
    const name = (id: string) => ings.find((i) => i.id === id)?.name ?? id;
    return [
      {
        title: 'levels',
        columns: [{ key: 'ingredient', type: 'TEXT' }, { key: 'unit', type: 'TEXT' }, { key: 'quantity', type: 'QUANTITY' }, { key: 'threshold', type: 'QUANTITY' }, { key: 'low', type: 'TEXT' }],
        rows: ings.map((i) => {
          const q = D(i.level?.quantity ?? 0);
          return [i.name, i.baseUnit, Number(q), i.lowThreshold ? Number(i.lowThreshold) : null, i.lowThreshold && q.lte(i.lowThreshold) ? '⚠' : ''];
        }),
      },
      {
        title: 'movements',
        columns: [{ key: 'ingredient', type: 'TEXT' }, { key: 'kind', type: 'TEXT' }, { key: 'quantity', type: 'QUANTITY' }, { key: 'value', type: 'MONEY' }],
        rows: moves.sort((a, b) => name(a.ingredientId).localeCompare(name(b.ingredientId))).map((m) => [name(m.ingredientId), m.kind, Number(m._sum.quantity ?? 0), n(value.get(`${m.ingredientId}:${m.kind}`))]),
      },
    ];
  }

  private async losses(p: Period): Promise<Table[]> {
    const physical = await this.prisma.db.loss.findMany({ where: { declaredAt: p.range, status: { not: 'REJECTED' } }, orderBy: { declaredAt: 'asc' } });
    const unpaid = await this.prisma.db.bill.findMany({ where: { status: 'CLOSED_WITH_LOSS', closedAt: p.range }, include: { session: { include: { table: true } } } });
    return [
      {
        title: 'physicalLosses',
        columns: [{ key: 'date', type: 'TEXT' }, { key: 'kind', type: 'TEXT' }, { key: 'description', type: 'TEXT' }, { key: 'quantity', type: 'QUANTITY' }, { key: 'value', type: 'MONEY' }, { key: 'reason', type: 'TEXT' }],
        rows: physical.map((l) => [p.day(l.declaredAt), l.origin, l.description, l.quantity ? Number(l.quantity) : null, n(l.value), l.reason ?? '']),
        total: ['total', '', '', null, n(physical.reduce((s, l) => s.plus(l.value), new Decimal(0))), ''],
      },
      {
        title: 'financialLosses',
        columns: [{ key: 'date', type: 'TEXT' }, { key: 'number', type: 'INTEGER' }, { key: 'table', type: 'TEXT' }, { key: 'amount', type: 'MONEY' }],
        rows: unpaid.map((b) => [p.day(b.closedAt!), b.number, b.session?.table.number ?? '', n(b.unpaidLoss)]),
        total: ['total', null, '', n(unpaid.reduce((s, b) => s.plus(b.unpaidLoss), new Decimal(0)))],
      },
    ];
  }

  private async purchases(p: Period): Promise<Table[]> {
    const start = new Date(p.from), end = new Date(p.to);
    const list = await this.prisma.db.purchase.findMany({ where: { purchasedOn: { gte: start, lte: end } }, orderBy: { purchasedOn: 'asc' } });
    const sup = await this.prisma.db.supplier.findMany();
    const name = (id: string | null) => sup.find((s) => s.id === id)?.name ?? '—';
    const by = new Map<string, Decimal>();
    for (const x of list) add(by, name(x.supplierId), x.total);
    const total = list.reduce((s, x) => s.plus(x.total), new Decimal(0));
    return [
      { title: 'bySupplier', columns: [{ key: 'supplier', type: 'TEXT' }, { key: 'total', type: 'MONEY' }], rows: [...by].map(([k, v]) => [k, n(v)]), total: ['total', n(total)] },
      {
        title: 'list',
        columns: [{ key: 'date', type: 'TEXT' }, { key: 'number', type: 'INTEGER' }, { key: 'supplier', type: 'TEXT' }, { key: 'reference', type: 'TEXT' }, { key: 'total', type: 'MONEY' }],
        rows: list.map((x) => [x.purchasedOn.toISOString().slice(0, 10), x.number, name(x.supplierId), x.reference ?? '', n(x.total)]),
        total: ['total', null, '', '', n(total)],
      },
    ];
  }

  private async expenses(p: Period): Promise<Table[]> {
    const list = await this.prisma.db.expense.findMany({ where: { spentOn: { gte: new Date(p.from), lte: new Date(p.to) }, voidedAt: null }, orderBy: { spentOn: 'asc' } });
    const by = new Map<string, Decimal>();
    for (const x of list) add(by, x.category, x.amount);
    const total = list.reduce((s, x) => s.plus(x.amount), new Decimal(0));
    return [
      { title: 'byCategory', columns: [{ key: 'category', type: 'TEXT' }, { key: 'total', type: 'MONEY' }], rows: [...by].map(([k, v]) => [k, n(v)]), total: ['total', n(total)] },
      {
        title: 'list',
        columns: [{ key: 'date', type: 'TEXT' }, { key: 'category', type: 'TEXT' }, { key: 'description', type: 'TEXT' }, { key: 'reference', type: 'TEXT' }, { key: 'amount', type: 'MONEY' }],
        rows: list.map((x) => [x.spentOn.toISOString().slice(0, 10), x.category, x.description ?? '', x.reference ?? '', n(x.amount)]),
        total: ['total', '', '', '', n(total)],
      },
    ];
  }

  /** Platform statements: what each partner owes us after commission, and what they paid (PLT-*). */
  private async partners(p: Period): Promise<Table[]> {
    const partners = await this.prisma.db.partner.findMany({ orderBy: { name: 'asc' } });
    const rows: unknown[][] = [];
    for (const pt of partners) {
      const bills = await this.prisma.db.bill.findMany({ where: { partnerId: pt.id, openedAt: p.range, status: { in: ['PAID', 'CLOSED'] } } });
      const gross = bills.reduce((s, b) => s.plus(b.total), new Decimal(0));
      const commission = pt.commissionKind === 'PERCENT' ? money(gross.times(pt.commissionValue).div(100)) : money(D(pt.commissionValue).times(bills.length));
      const payouts = await this.prisma.db.partnerPayout.aggregate({ where: { partnerId: pt.id, receivedOn: { gte: new Date(p.from), lte: new Date(p.to) } }, _sum: { amount: true } });
      const received = D(payouts._sum.amount ?? 0);
      const net = gross.minus(commission);
      rows.push([pt.name, bills.length, n(gross), n(commission), n(net), n(received), n(net.minus(received))]);
    }
    const sum = (i: number) => n(rows.reduce((s, r) => s.plus(r[i] as number), new Decimal(0)));
    return [{
      title: 'partners',
      columns: [{ key: 'partner', type: 'TEXT' }, { key: 'orders', type: 'INTEGER' }, { key: 'gross', type: 'MONEY' }, { key: 'commission', type: 'MONEY' }, { key: 'netExpected', type: 'MONEY' }, { key: 'received', type: 'MONEY' }, { key: 'balance', type: 'MONEY' }],
      rows, total: ['total', rows.reduce((s, r) => s + (r[1] as number), 0), sum(2), sum(3), sum(4), sum(5), sum(6)],
    }];
  }

  /** Financial dashboard (FIN-*): sales, costs, losses, expenses → result; and the cash flow. */
  private async finance(p: Period, notes: string[]): Promise<Table[]> {
    const [sales] = await this.sales(p);
    const [items] = await this.items(p, notes);
    const [partners] = await this.partners(p);
    const [physical, financial] = await this.losses(p);
    const [expenses] = await this.expenses(p);
    const [purchases] = await this.purchases(p);
    const refunds = await this.prisma.db.refund.aggregate({ where: { at: p.range }, _sum: { amount: true } });
    const pays = await this.prisma.db.payment.aggregate({ where: { status: 'CONFIRMED', needsReconcile: false, confirmedAt: p.range, method: { not: 'PARTNER' } }, _sum: { amount: true } });
    const paidPurchases = await this.prisma.db.purchase.aggregate({ where: { purchasedOn: { gte: new Date(p.from), lte: new Date(p.to) }, paid: true }, _sum: { total: true } });
    const net = D(sales.total![4] as number);
    const ref = D(refunds._sum.amount ?? 0);
    const cost = D(items.total![4] as number);
    const comm = D(partners.total![3] as number);
    const lossP = D(physical.total![4] as number);
    const lossF = D(financial.total![3] as number);
    const exp = D(expenses.total![1] as number);
    const result = net.minus(ref).minus(cost).minus(comm).minus(lossP).minus(exp);
    const cashIn = D(pays._sum.amount ?? 0);
    const payouts = D(partners.total![5] as number);
    const bought = D(paidPurchases._sum.total ?? 0);
    void purchases;
    return [
      {
        title: 'indicators',
        columns: [{ key: 'indicator', type: 'TEXT' }, { key: 'amount', type: 'MONEY' }],
        rows: [['net', n(net)], ['refunds', -n(ref)], ['materialCost', -n(cost)], ['commissions', -n(comm)], ['physicalLossValue', -n(lossP)], ['expensesTotal', -n(exp)], ['financialLossValue', n(lossF)]].map(([k, v]) => [k, v]),
        total: ['result', n(result)],
      },
      {
        title: 'cashFlow',
        columns: [{ key: 'indicator', type: 'TEXT' }, { key: 'amount', type: 'MONEY' }],
        rows: [['cashIn', n(cashIn)], ['payoutsReceived', n(payouts)], ['refunds', -n(ref)], ['purchasesPaid', -n(bought)], ['expensesTotal', -n(exp)]],
        total: ['netCashFlow', n(cashIn.plus(payouts).minus(ref).minus(bought).minus(exp))],
      },
    ];
  }

  /** Today at a glance for the manager (dashboard). */
  async dashboard(restaurantId: string) {
    const { p } = await this.period(restaurantId);
    const [bills, openTables, pays, register, low, overrides, failedPrints] = await Promise.all([
      this.prisma.db.bill.findMany({ where: { openedAt: p.range }, select: { total: true, status: true } }),
      this.prisma.db.tableSession.count({ where: { status: 'OPEN' } }),
      this.prisma.db.payment.groupBy({ by: ['method'], where: { status: 'CONFIRMED', needsReconcile: false, confirmedAt: p.range }, _sum: { amount: true } }),
      this.prisma.db.registerSession.findFirst({ where: { status: { in: ['OPEN', 'CLOSING'] } } }),
      this.prisma.db.$queryRaw<{ c: bigint }[]>`SELECT COUNT(*)::bigint AS c FROM "Ingredient" i JOIN "StockLevel" s ON s."ingredientId" = i."id"
        WHERE i."restaurantId" = ${restaurantId} AND i."active" AND i."lowThreshold" IS NOT NULL AND s."quantity" <= i."lowThreshold"`,
      this.prisma.db.stockOverride.count({ where: { task: 'OPEN' } }),
      this.prisma.db.printJob.count({ where: { status: 'FAILED' } }),
    ]);
    const sales = bills.reduce((s, b) => s.plus(b.total), new Decimal(0));
    return {
      day: p.from,
      sales: n(sales), bills: bills.length, averageTicket: bills.length ? n(sales.div(bills.length)) : 0,
      openTables, collected: pays.map((x) => ({ method: x.method, amount: n(x._sum.amount) })),
      register: register ? { open: true, status: register.status, since: register.openedAt } : { open: false },
      alerts: { lowStock: Number(low[0]?.c ?? 0), stockToFix: overrides, failedPrints },
    };
  }
}

@Controller()
export class ReportController {
  constructor(private readonly reports: ReportService, private readonly perms: PermissionGuard) {}

  @Get('dashboard') @RequirePermission('reports.view')
  dashboard(@RestaurantId() rid: string) { return this.reports.dashboard(rid); }

  @Get('reports') @RequirePermission('reports.view')
  list() { return REPORTS; }

  /** GET /reports/:code?from=YYYY-MM-DD&to=YYYY-MM-DD&format=json|pdf|xlsx&lang=fr|en|ar */
  @Get('reports/:code') @RequirePermission('reports.view')
  async report(
    @RestaurantId() rid: string, @CurrentUser() u: AuthUser, @Param('code') code: string, @Res({ passthrough: true }) res: Response,
    @Query('from') from?: string, @Query('to') to?: string, @Query('format') format = 'json', @Query('lang') lang: Lang = 'fr',
  ) {
    if (!(REPORTS as readonly string[]).includes(code)) throw new DomainError('NOT_FOUND');
    if (!['fr', 'en', 'ar'].includes(lang)) lang = 'fr';
    const doc = await this.reports.build(rid, code as Code, from, to);
    if (format === 'json') return toJson(doc, lang);
    if (!(await this.perms.has(u.id, 'reports.export'))) throw new DomainError('PERMISSION_DENIED', { needed: 'reports.export' });
    const name = `${code}_${doc.from}_${doc.to}`;
    if (format === 'pdf') {
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${name}.pdf"`);
      res.end(await toPdf(doc, lang));
      return;
    }
    if (format === 'xlsx') {
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="${name}.xlsx"`);
      res.end(await toXlsx(doc, lang));
      return;
    }
    throw new DomainError('VALIDATION_FAILED', { reason: 'FORMAT' });
  }
}

@Module({ controllers: [ReportController], providers: [ReportService], exports: [ReportService] })
export class ReportingModule {}
