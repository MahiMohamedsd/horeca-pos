import { Injectable } from '@nestjs/common';
import { ApprovalDto, ApprovalService } from '../common/approval.js';
import { AuditService } from '../common/audit.js';
import { nextNumber } from '../common/db-helpers.js';
import type { AuthUser } from '../common/decorators.js';
import { DomainError } from '../common/errors.js';
import { D, Decimal, DecimalLike, money } from '../common/money.js';
import { PrismaService, Tx } from '../common/prisma.service.js';
import { randomToken, sha256 } from '../common/tokens.js';
import { toBase } from '../catalog/units.js';
import { NotifyService } from '../notify/notify.service.js';
import { RealtimeGateway } from '../realtime/realtime.gateway.js';

export interface LineNeedInput {
  variantId: string;
  quantity: number;
  optionIds?: string[];
}

export interface Need {
  ingredientId: string;
  qty: Decimal;
}

export interface MissingNeed {
  ingredientId: string;
  ingredient: string;
  needed: string;
  available: string;
  unit: string;
}

/** A consumed override: these ingredients may go below zero for this order. */
export interface Override {
  id: string;
  covers: (ingredientId: string) => boolean;
}

const OVERRIDE_TTL_MS = 2 * 60_000;

/**
 * Stock by recipe (STK, AD-18). Stock is the sum of movements; StockLevel is kept in sync
 * in the same transaction. Deduction is an atomic conditional UPDATE per ingredient
 * (design pack §7.3): two orders on the last portion, only one goes through.
 */
@Injectable()
export class StockService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notify: NotifyService,
    private readonly realtime: RealtimeGateway,
    private readonly approval: ApprovalService,
    private readonly audit: AuditService,
  ) {}

  /** Ingredient needs of order lines: current recipe × quantity, adjusted by options. */
  async computeNeeds(tx: Tx, lines: LineNeedInput[]): Promise<{ needs: Need[]; recipeByVariant: Map<string, string> }> {
    const variantIds = [...new Set(lines.map((l) => l.variantId))];
    const recipes = await tx.recipeVersion.findMany({ where: { variantId: { in: variantIds }, current: true }, include: { lines: true } });
    const optionIds = [...new Set(lines.flatMap((l) => l.optionIds ?? []))];
    const options = optionIds.length ? await tx.itemOption.findMany({ where: { id: { in: optionIds } } }) : [];
    const acc = new Map<string, Decimal>();
    const add = (id: string, q: Decimal) => acc.set(id, (acc.get(id) ?? new Decimal(0)).plus(q));
    for (const line of lines) {
      const rv = recipes.find((r) => r.variantId === line.variantId);
      const chosen = options.filter((o) => line.optionIds?.includes(o.id));
      for (const rl of rv?.lines ?? []) {
        const removed = chosen.some((o) => o.kind === 'REMOVE' && o.ingredientId === rl.ingredientId);
        if (removed && rl.removable) continue;
        add(rl.ingredientId, D(rl.quantity).times(line.quantity).div(rv!.yieldQty));
      }
      for (const o of chosen) if (o.kind === 'ADD' && o.ingredientId) add(o.ingredientId, D(o.quantity).times(line.quantity));
    }
    const ids = [...acc.keys()];
    const tracked = ids.length ? await tx.ingredient.findMany({ where: { id: { in: ids }, tracking: 'AUTO' }, select: { id: true } }) : [];
    const keep = new Set(tracked.map((t) => t.id));
    return {
      needs: ids.filter((id) => keep.has(id)).map((id) => ({ ingredientId: id, qty: acc.get(id)! })),
      recipeByVariant: new Map(recipes.map((r) => [r.variantId!, r.id])),
    };
  }

  /**
   * Deducts the needs. Each UPDATE checks and subtracts in one statement; ingredients are
   * processed in id order so two transactions never wait on each other (no deadlock).
   * Any shortage throws STOCK_INSUFFICIENT and the whole transaction rolls back.
   */
  async deduct(
    tx: Tx, restaurantId: string, actorId: string, needs: Need[], ref: { type: string; id: string },
    override?: Override, kind: 'SALE' | 'PRODUCTION_OUT' | 'LOSS' = 'SALE',
  ) {
    const missing: Need[] = [];
    const sorted = [...needs].sort((a, b) => a.ingredientId.localeCompare(b.ingredientId));
    for (const need of sorted) {
      const allowNegative = override?.covers(need.ingredientId) ?? false;
      const updated = await tx.$executeRaw`
        UPDATE "StockLevel" SET "quantity" = "quantity" - ${need.qty.toString()}::numeric
        WHERE "ingredientId" = ${need.ingredientId} AND "restaurantId" = ${restaurantId}
          AND ("quantity" >= ${need.qty.toString()}::numeric OR ${allowNegative})`;
      if (updated === 0) missing.push(need);
    }
    if (missing.length) throw new DomainError('STOCK_INSUFFICIENT', { missing: await this.describe(tx, missing) });
    if (!sorted.length) return;
    const ings = await tx.ingredient.findMany({ where: { id: { in: sorted.map((n) => n.ingredientId) } } });
    await tx.stockMovement.createMany({
      data: sorted.map((n) => ({
        restaurantId, ingredientId: n.ingredientId, quantity: n.qty.neg(), kind,
        unitCost: ings.find((i) => i.id === n.ingredientId)?.avgCost ?? 0, refType: ref.type, refId: ref.id, actorId,
      })),
    });
    await this.lowStockAlerts(tx, restaurantId, sorted.map((n) => n.ingredientId));
  }

  /** Puts ingredients back (cancelled before preparation, ANN). */
  async putBack(tx: Tx, restaurantId: string, actorId: string, needs: Need[], ref: { type: string; id: string }) {
    for (const n of needs) {
      await tx.$executeRaw`UPDATE "StockLevel" SET "quantity" = "quantity" + ${n.qty.toString()}::numeric
        WHERE "ingredientId" = ${n.ingredientId} AND "restaurantId" = ${restaurantId}`;
    }
    if (!needs.length) return;
    await tx.stockMovement.createMany({
      data: needs.map((n) => ({ restaurantId, ingredientId: n.ingredientId, quantity: n.qty, kind: 'RETURN' as const, refType: ref.type, refId: ref.id, actorId })),
    });
    await this.resolveTasks(tx, restaurantId, needs.map((n) => n.ingredientId));
  }

  /** Adds stock with weighted average cost (decision 20). */
  async receive(
    tx: Tx, restaurantId: string, actorId: string, ingredientId: string, qty: Decimal, unitCost: Decimal,
    ref: { type: string; id: string }, kind: 'IN' | 'PRODUCTION_IN' = 'IN',
  ) {
    const rows = await tx.$queryRaw<{ quantity: string }[]>`
      SELECT "quantity"::text FROM "StockLevel" WHERE "ingredientId" = ${ingredientId} AND "restaurantId" = ${restaurantId} FOR UPDATE`;
    if (!rows.length) throw new DomainError('NOT_FOUND', { ingredientId });
    const ing = await tx.ingredient.findUniqueOrThrow({ where: { id: ingredientId } });
    const before = Decimal.max(D(rows[0].quantity), 0);
    const avg = before.plus(qty).gt(0) ? before.times(ing.avgCost).plus(qty.times(unitCost)).div(before.plus(qty)) : unitCost;
    await tx.ingredient.update({ where: { id: ingredientId }, data: { avgCost: avg.toDecimalPlaces(4) } });
    await tx.$executeRaw`UPDATE "StockLevel" SET "quantity" = "quantity" + ${qty.toString()}::numeric
      WHERE "ingredientId" = ${ingredientId} AND "restaurantId" = ${restaurantId}`;
    await tx.stockMovement.create({
      data: { restaurantId, ingredientId, quantity: qty, kind, unitCost, refType: ref.type, refId: ref.id, actorId },
    });
    await this.resolveTasks(tx, restaurantId, [ingredientId]);
  }

  /** Issues a single-use override token valid 2 minutes (manager, stock.override). */
  async createOverride(restaurantId: string, user: AuthUser, ingredientIds: string[], reason: string, approval: ApprovalDto) {
    const approvedById = await this.approval.approve(user, 'stock.override', approval);
    const token = randomToken(24);
    const row = await this.prisma.db.stockOverride.create({
      data: { restaurantId, tokenHash: sha256(token), ingredientIds, reason, approvedById, expiresAt: new Date(Date.now() + OVERRIDE_TTL_MS) },
    });
    await this.audit.log({ action: 'stock.override', objectType: 'StockOverride', objectId: row.id, reason, details: { ingredientIds, approvedById } });
    return { overrideToken: token, expiresAt: row.expiresAt };
  }

  /** Consumes an override token inside the order transaction (single use). */
  async consumeOverride(tx: Tx, restaurantId: string, token: string): Promise<Override> {
    const hash = sha256(token);
    const used = await tx.stockOverride.updateMany({
      where: { tokenHash: hash, restaurantId, usedAt: null, expiresAt: { gt: new Date() } },
      data: { usedAt: new Date() },
    });
    if (used.count === 0) throw new DomainError('OVERRIDE_INVALID');
    const row = await tx.stockOverride.findUniqueOrThrow({ where: { tokenHash: hash } });
    const covered = new Set(row.ingredientIds);
    return { id: row.id, covers: (id) => covered.has(id) };
  }

  async attachOverride(tx: Tx, restaurantId: string, override: Override, orderId: string) {
    await tx.stockOverride.update({ where: { id: override.id }, data: { orderId } });
    await this.notify.create(restaurantId, {
      type: 'STOCK_OVERRIDE', severity: 'WARNING', audience: 'stock.override', refType: 'StockOverride', refId: override.id,
    }, tx);
  }

  /** Any movement that brings the levels back to ≥ 0 resolves the open correction tasks. */
  async resolveTasks(tx: Tx, restaurantId: string, ingredientIds: string[]) {
    const open = await tx.stockOverride.findMany({ where: { restaurantId, task: 'OPEN', usedAt: { not: null }, ingredientIds: { hasSome: ingredientIds } } });
    for (const o of open) {
      const negative = await tx.stockLevel.count({ where: { ingredientId: { in: o.ingredientIds }, quantity: { lt: 0 } } });
      if (negative === 0) await tx.stockOverride.update({ where: { id: o.id }, data: { task: 'RESOLVED', resolvedAt: new Date() } });
    }
  }

  async lowStockAlerts(tx: Tx, restaurantId: string, ingredientIds: string[]) {
    const low = await tx.ingredient.findMany({ where: { id: { in: ingredientIds }, lowThreshold: { not: null } }, include: { level: true } });
    for (const i of low) {
      if (i.level && i.lowThreshold && D(i.level.quantity).lt(i.lowThreshold)) {
        await this.notify.create(restaurantId, {
          type: 'LOW_STOCK', severity: 'WARNING', audience: 'stock.view', refType: 'Ingredient', refId: i.id,
          params: { ingredient: i.name, quantity: D(i.level.quantity).toString(), unit: i.baseUnit }, dedupKey: `low:${i.id}`,
        }, tx);
      }
    }
  }

  async describe(tx: Tx, needs: Need[]): Promise<MissingNeed[]> {
    const ings = await tx.ingredient.findMany({ where: { id: { in: needs.map((n) => n.ingredientId) } }, include: { level: true } });
    return needs.map((n) => {
      const i = ings.find((x) => x.id === n.ingredientId);
      return { ingredientId: n.ingredientId, ingredient: i?.name ?? '?', needed: n.qty.toString(), available: D(i?.level?.quantity).toString(), unit: i?.baseUnit ?? '' };
    });
  }

  // ───────────── back-office operations ─────────────

  levels() {
    return this.prisma.db.ingredient.findMany({ where: { active: true }, include: { level: true }, orderBy: { name: 'asc' } }).then((rows) =>
      rows.map((i) => ({
        id: i.id, name: i.name, unit: i.baseUnit, tracking: i.tracking,
        quantity: D(i.level?.quantity).toString(), negative: D(i.level?.quantity).lt(0),
        low: !!i.lowThreshold && D(i.level?.quantity).lt(i.lowThreshold), avgCost: D(i.avgCost).toString(),
      })),
    );
  }

  movements(ingredientId: string) {
    return this.prisma.db.stockMovement.findMany({ where: { ingredientId }, orderBy: { at: 'desc' }, take: 500 });
  }

  overrides(task?: 'OPEN' | 'RESOLVED') {
    return this.prisma.db.stockOverride.findMany({
      where: { task, usedAt: { not: null } },
      orderBy: { createdAt: 'desc' },
      select: { id: true, ingredientIds: true, reason: true, approvedById: true, createdAt: true, orderId: true, task: true, resolvedAt: true },
    });
  }

  /** Quick delivery from the phone (Figure 14, option A). */
  async quickReceipt(restaurantId: string, user: AuthUser, requestId: string, dto: { ingredientId: string; quantity: string; unit: string; unitCost?: string; supplierId?: string }) {
    return this.purchase(restaurantId, user, requestId, { supplierId: dto.supplierId, lines: [dto] });
  }

  /** Purchase with unit conversion; feeds stock and the average cost (ACH, UC-08, decision 21). */
  async purchase(
    restaurantId: string,
    user: AuthUser,
    requestId: string,
    dto: { supplierId?: string; reference?: string; purchasedOn?: string; paid?: boolean; note?: string; lines: { ingredientId: string; quantity: string; unit: string; unitCost?: string }[] },
  ) {
    return this.prisma.db.$transaction(async (tx) => {
      if (dto.supplierId) await tx.supplier.findUniqueOrThrow({ where: { id: dto.supplierId } });
      const ings = await tx.ingredient.findMany({ where: { id: { in: dto.lines.map((l) => l.ingredientId) } } });
      const lines = dto.lines.map((l) => {
        const ing = ings.find((i) => i.id === l.ingredientId);
        if (!ing) throw new DomainError('NOT_FOUND', { ingredientId: l.ingredientId });
        const base = toBase(l.quantity, l.unit, ing.baseUnit);
        if (base.lte(0)) throw new DomainError('VALIDATION_FAILED', { reason: 'QUANTITY' });
        const lineTotal = money(D(l.unitCost ?? ing.avgCost).times(l.unitCost ? l.quantity : base));
        return { ing, base, entered: D(l.quantity), unit: l.unit, lineTotal, unitCost: lineTotal.div(base) };
      });
      const purchase = await tx.purchase.create({
        data: {
          restaurantId, number: await nextNumber(tx, restaurantId, 'purchase'), supplierId: dto.supplierId, reference: dto.reference,
          purchasedOn: dto.purchasedOn ? new Date(dto.purchasedOn) : new Date(), paid: dto.paid ?? true, note: dto.note,
          total: money(lines.reduce((a, l) => a.plus(l.lineTotal), new Decimal(0))), requestId, createdById: user.id,
          lines: { create: lines.map((l) => ({ ingredientId: l.ing.id, quantity: l.base, enteredQty: l.entered, enteredUnit: l.unit, unitCost: l.unitCost.toDecimalPlaces(4), lineTotal: l.lineTotal })) },
        },
        include: { lines: true },
      });
      for (const l of lines) await this.receive(tx, restaurantId, user.id, l.ing.id, l.base, l.unitCost, { type: 'Purchase', id: purchase.id });
      return purchase;
    }).then((p) => {
      this.realtime.toRestaurant(restaurantId, 'stock.alert', { kind: 'RECEIVED' });
      return p;
    });
  }

  /** Manual check (STK-05/06): never blocks a sale, alerts the manager when LOW or OUT. */
  async check(restaurantId: string, user: AuthUser, dto: { ingredientId: string; state: 'OK' | 'LOW' | 'OUT'; quantity?: string; note?: string }) {
    const ing = await this.prisma.db.ingredient.findUniqueOrThrow({ where: { id: dto.ingredientId } });
    const row = await this.prisma.db.stockCheck.create({
      data: { restaurantId, ingredientId: dto.ingredientId, state: dto.state, quantity: dto.quantity, note: dto.note, checkedById: user.id },
    });
    if (dto.state !== 'OK') {
      await this.notify.create(restaurantId, {
        type: dto.state === 'OUT' ? 'MANUAL_OUT' : 'MANUAL_LOW', severity: 'WARNING', audience: 'stock.view',
        refType: 'Ingredient', refId: ing.id, params: { ingredient: ing.name }, dedupKey: `check:${ing.id}:${dto.state}`,
      });
    }
    return row;
  }

  /** Producing a sub-recipe: ingredients out, sub-recipe in, all at once (STK-08). */
  async produce(restaurantId: string, user: AuthUser, ingredientId: string, quantity: DecimalLike) {
    const qty = D(quantity);
    if (qty.lte(0)) throw new DomainError('VALIDATION_FAILED', { reason: 'QUANTITY' });
    return this.prisma.db.$transaction(async (tx) => {
      const rv = await tx.recipeVersion.findFirst({ where: { ingredientId, current: true }, include: { lines: true } });
      if (!rv) throw new DomainError('INVALID_STATE', { reason: 'NO_SUB_RECIPE' });
      const needs = rv.lines.map((l) => ({ ingredientId: l.ingredientId, qty: D(l.quantity).times(qty).div(rv.yieldQty) }));
      const ref = { type: 'Production', id: rv.id };
      await this.deduct(tx, restaurantId, user.id, needs, ref, undefined, 'PRODUCTION_OUT');
      const ings = await tx.ingredient.findMany({ where: { id: { in: needs.map((n) => n.ingredientId) } } });
      const cost = needs.reduce((a, n) => a.plus(n.qty.times(ings.find((i) => i.id === n.ingredientId)?.avgCost ?? 0)), new Decimal(0));
      await this.receive(tx, restaurantId, user.id, ingredientId, qty, cost.div(qty), ref, 'PRODUCTION_IN');
      return { ingredientId, produced: qty.toString(), cost: money(cost).toFixed(2) };
    });
  }

  /** Physical count: corrections with a reason, value of the gap (INV-01..04). */
  async inventory(restaurantId: string, user: AuthUser, dto: { note?: string; lines: { ingredientId: string; counted: string; reason?: string }[] }) {
    return this.prisma.db.$transaction(async (tx) => {
      const inv = await tx.inventory.create({ data: { restaurantId, number: await nextNumber(tx, restaurantId, 'inventory'), takenById: user.id, note: dto.note } });
      let gap = new Decimal(0);
      for (const l of dto.lines) {
        const rows = await tx.$queryRaw<{ quantity: string }[]>`
          SELECT "quantity"::text FROM "StockLevel" WHERE "ingredientId" = ${l.ingredientId} AND "restaurantId" = ${restaurantId} FOR UPDATE`;
        if (!rows.length) throw new DomainError('NOT_FOUND', { ingredientId: l.ingredientId });
        const ing = await tx.ingredient.findUniqueOrThrow({ where: { id: l.ingredientId } });
        const expected = D(rows[0].quantity);
        const counted = D(l.counted);
        const diff = counted.minus(expected);
        const value = money(diff.times(ing.avgCost));
        gap = gap.plus(value);
        await tx.inventoryLine.create({ data: { inventoryId: inv.id, ingredientId: l.ingredientId, expected, counted, difference: diff, value, reason: l.reason } });
        if (!diff.isZero()) {
          await tx.$executeRaw`UPDATE "StockLevel" SET "quantity" = ${counted.toString()}::numeric
            WHERE "ingredientId" = ${l.ingredientId} AND "restaurantId" = ${restaurantId}`;
          await tx.stockMovement.create({
            data: { restaurantId, ingredientId: l.ingredientId, quantity: diff, kind: 'CORRECTION', unitCost: ing.avgCost, refType: 'Inventory', refId: inv.id, note: l.reason, actorId: user.id },
          });
        }
      }
      await this.resolveTasks(tx, restaurantId, dto.lines.map((l) => l.ingredientId));
      return tx.inventory.update({ where: { id: inv.id }, data: { valueGap: gap }, include: { lines: true } });
    });
  }

  declareLoss(restaurantId: string, user: AuthUser, dto: { origin: string; description: string; ingredientId?: string; quantity?: string; value?: string; orderLineId?: string }) {
    return this.prisma.db.loss.create({
      data: { restaurantId, origin: dto.origin, description: dto.description, ingredientId: dto.ingredientId, quantity: dto.quantity, value: dto.value ?? '0', orderLineId: dto.orderLineId, declaredById: user.id },
    });
  }

  /**
   * Confirms or rejects a declared loss. A physical loss takes the matter out of stock;
   * a loss on a prepared dish (already consumed at sale) records only the value (AD-19).
   */
  async decideLoss(restaurantId: string, user: AuthUser, id: string, decision: 'CONFIRMED' | 'REJECTED', reason?: string) {
    return this.prisma.db.$transaction(async (tx) => {
      const loss = await tx.loss.findUnique({ where: { id } });
      if (!loss) throw new DomainError('NOT_FOUND');
      if (loss.status !== 'DECLARED') throw new DomainError('INVALID_STATE');
      let value = D(loss.value);
      if (decision === 'CONFIRMED' && loss.ingredientId && loss.quantity && !loss.orderLineId) {
        const need = { ingredientId: loss.ingredientId, qty: D(loss.quantity) };
        await this.deduct(tx, restaurantId, user.id, [need], { type: 'Loss', id }, undefined, 'LOSS');
        const ing = await tx.ingredient.findUniqueOrThrow({ where: { id: loss.ingredientId } });
        value = money(D(loss.quantity).times(ing.avgCost));
      }
      return tx.loss.update({ where: { id }, data: { status: decision, value, reason, decidedById: user.id, decidedAt: new Date() } });
    });
  }
}
