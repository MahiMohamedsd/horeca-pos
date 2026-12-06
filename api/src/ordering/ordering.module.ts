import { Body, Controller, Get, HttpCode, Injectable, Module, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Max, MaxLength, Min, ValidateNested,
} from 'class-validator';
import { randomUUID } from 'node:crypto';
import { AuditService } from '../common/audit.js';
import { lockBill, nextNumber } from '../common/db-helpers.js';
import { Audited, CurrentUser, Idempotent, IdempotencyKey, RequirePermission, RestaurantId } from '../common/decorators.js';
import type { AuthUser } from '../common/decorators.js';
import { DomainError } from '../common/errors.js';
import { LicenceGuard, PermissionGuard } from '../common/guards.js';
import { D, money } from '../common/money.js';
import { PrismaService, Tx } from '../common/prisma.service.js';
import { recipeUnitCost } from '../catalog/catalog.module.js';
import { PrintingModule, PrintingService } from '../printing/printing.module.js';
import { RealtimeGateway } from '../realtime/realtime.gateway.js';
import { StockModule } from '../stock/stock.module.js';
import { Override, StockService } from '../stock/stock.service.js';
import { balanceOf, billView, isClosed, recalcBill } from './bill-math.js';

class OrderLineDto {
  @IsUUID() variantId: string;
  @IsInt() @Min(1) @Max(99) quantity: number;
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsUUID('all', { each: true }) optionIds?: string[];
  @IsOptional() @IsString() @MaxLength(200) note?: string;
}
class CreateOrderDto {
  @IsUUID() billId: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(60) @ValidateNested({ each: true }) @Type(() => OrderLineDto) lines: OrderLineDto[];
  @IsOptional() @IsString() overrideToken?: string;
}
class AddLinesDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(60) @ValidateNested({ each: true }) @Type(() => OrderLineDto) lines: OrderLineDto[];
  @IsOptional() @IsString() overrideToken?: string;
}
class CancelLineDto {
  @IsInt() @Min(1) quantity: number;
  @IsString() @Length(3, 200) reason: string;
  @IsBoolean() prepared: boolean;
}
class NoTableBillDto {
  @IsIn(['TAKEAWAY', 'PHONE', 'WHATSAPP', 'PLATFORM']) channel: 'TAKEAWAY' | 'PHONE' | 'WHATSAPP' | 'PLATFORM';
  @IsOptional() @IsUUID() partnerId?: string;
}

/**
 * Bills, orders, additions and cancellations (CMD, ANN, EXT, AD-10/11/12).
 * Submitting an order is ONE transaction: order + lines + stock + kitchen tickets (§8.6).
 */
@Injectable()
export class OrderingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stock: StockService,
    private readonly printing: PrintingService,
    private readonly realtime: RealtimeGateway,
    private readonly licence: LicenceGuard,
    private readonly perms: PermissionGuard,
    private readonly audit: AuditService,
  ) {}

  async openBills() {
    const bills = await this.prisma.db.bill.findMany({
      where: { status: { notIn: ['CLOSED', 'CLOSED_WITH_LOSS'] } },
      include: { session: { include: { table: true } } },
      orderBy: { openedAt: 'asc' },
    });
    return bills.map((b) => ({
      id: b.id, number: b.number, channel: b.channel, tableId: b.session?.tableId ?? null, table: b.session?.table.number ?? null, mode: b.mode, status: b.status,
      total: b.total.toFixed(2), balance: balanceOf(b).toFixed(2), openedAt: b.openedAt,
    }));
  }

  async bill(id: string) {
    const bill = await this.prisma.db.bill.findUnique({
      where: { id },
      include: {
        lines: { orderBy: { createdAt: 'asc' } }, payments: { orderBy: { createdAt: 'asc' } }, session: { include: { table: true } },
        orders: { orderBy: { submittedAt: 'asc' } },
      },
    });
    if (!bill) throw new DomainError('NOT_FOUND');
    const servers = await this.prisma.db.user.findMany({ where: { id: { in: [...new Set(bill.orders.map((o) => o.serverId))] } }, select: { id: true, fullName: true } });
    return {
      ...billView(bill),
      tableId: bill.session?.tableId ?? null,
      table: bill.session?.table.number ?? null,
      partnerId: bill.partnerId,
      openedAt: bill.openedAt,
      refunded: D(bill.refunded).toFixed(2),
      orders: bill.orders.map((o) => ({ id: o.id, number: o.number, serverId: o.serverId, server: servers.find((u) => u.id === o.serverId)?.fullName ?? '', submittedAt: o.submittedAt })),
      payments: bill.payments.map((p) => ({ id: p.id, number: p.number, method: p.method, mode: p.mode, status: p.status, amount: p.amount.toFixed(2), at: p.confirmedAt ?? p.createdAt })),
    };
  }

  /** Order without a table: takeaway, phone, WhatsApp or delivery platform (UC-07). */
  async createBill(restaurantId: string, user: AuthUser, dto: NoTableBillDto) {
    if (dto.channel === 'PLATFORM' && !dto.partnerId) throw new DomainError('VALIDATION_FAILED', { reason: 'PARTNER_REQUIRED' });
    if (dto.partnerId) await this.prisma.db.partner.findUniqueOrThrow({ where: { id: dto.partnerId } });
    const bill = await this.prisma.db.$transaction(async (tx) =>
      tx.bill.create({
        data: { restaurantId, number: await nextNumber(tx, restaurantId, 'bill'), channel: dto.channel, partnerId: dto.partnerId, openedById: user.id },
      }),
    );
    return billView({ ...bill, lines: [] });
  }

  /** Submits an order (Figure 13). Idempotency is handled by the interceptor + unique requestId. */
  async submit(restaurantId: string, user: AuthUser, requestId: string, dto: CreateOrderDto) {
    const existing = await this.prisma.db.order.findFirst({ where: { requestId } });
    if (existing) return this.orderView(existing.id);
    const orderId = randomUUID();
    const bill = await this.prisma.db.$transaction(async (tx) => {
      const bill = await lockBill(tx, restaurantId, dto.billId);
      await this.assertOpen(tx, bill);
      const number = await nextNumber(tx, restaurantId, 'order');
      await tx.order.create({ data: { id: orderId, restaurantId, billId: bill.id, number, serverId: user.id, requestId } });
      await this.addLines(tx, restaurantId, user, bill, { id: orderId, number }, dto.lines, dto.overrideToken);
      await tx.orderEvent.create({ data: { restaurantId, billId: bill.id, orderId, actorId: user.id, kind: 'SUBMITTED' } });
      return recalcBill(tx, bill.id);
    });
    this.changed(restaurantId, bill.id, bill.sessionId);
    this.realtime.toRestaurant(restaurantId, 'order.submitted', { orderId, billId: bill.id });
    return this.orderView(orderId);
  }

  /** Adds lines to a submitted order (author, or anyone with orders.edit_any). */
  async addToOrder(restaurantId: string, user: AuthUser, orderId: string, dto: AddLinesDto) {
    const order = await this.prisma.db.order.findUnique({ where: { id: orderId } });
    if (!order) throw new DomainError('NOT_FOUND');
    if (order.serverId !== user.id && !(await this.perms.has(user.id, 'orders.edit_any'))) throw new DomainError('PERMISSION_DENIED', { needed: 'orders.edit_any' });
    const bill = await this.prisma.db.$transaction(async (tx) => {
      const bill = await lockBill(tx, restaurantId, order.billId);
      await this.assertOpen(tx, bill);
      await this.addLines(tx, restaurantId, user, bill, { id: order.id, number: order.number }, dto.lines, dto.overrideToken);
      await tx.orderEvent.create({ data: { restaurantId, billId: bill.id, orderId, actorId: user.id, kind: 'ADDED', detail: { lines: dto.lines.length } } });
      return recalcBill(tx, bill.id);
    });
    this.changed(restaurantId, bill.id, bill.sessionId);
    return this.orderView(orderId);
  }

  /**
   * Cancels units of a line (UC-03, AD-11). Only unpaid units. In amount mode, the new total
   * must stay ≥ what was paid, otherwise CANCEL_BELOW_PAID (use a refund).
   * Not prepared: ingredients go back to stock. Prepared: a loss is declared for the cashier.
   */
  async cancelLine(restaurantId: string, user: AuthUser, lineId: string, dto: CancelLineDto) {
    const line = await this.prisma.db.orderLine.findUnique({ where: { id: lineId }, include: { order: true } });
    if (!line) throw new DomainError('NOT_FOUND');
    if (line.order.serverId !== user.id && !(await this.perms.has(user.id, 'orders.cancel_any'))) throw new DomainError('PERMISSION_DENIED', { needed: 'orders.cancel_any' });
    const bill = await this.prisma.db.$transaction(async (tx) => {
      const bill = await lockBill(tx, restaurantId, line.billId);
      if (isClosed(bill.status)) throw new DomainError('INVALID_STATE', { reason: 'BILL_CLOSED' });
      const fresh = await tx.orderLine.findUniqueOrThrow({ where: { id: lineId } });
      const unpaid = fresh.quantity - fresh.cancelledQty - fresh.paidQty;
      if (dto.quantity > unpaid) throw new DomainError('INVALID_STATE', { reason: 'UNITS_PAID_OR_CANCELLED', unpaid });
      const value = money(D(fresh.unitPrice).times(dto.quantity));
      if (bill.mode === 'AMOUNT' && D(bill.total).minus(value).lt(D(bill.paidAmount).minus(bill.refunded))) {
        throw new DomainError('CANCEL_BELOW_PAID', { paid: D(bill.paidAmount).minus(bill.refunded).toFixed(2), newTotal: D(bill.total).minus(value).toFixed(2) });
      }
      await tx.orderLine.update({ where: { id: lineId }, data: { cancelledQty: { increment: dto.quantity } } });
      const opts = (fresh.options as { optionId: string }[] | null) ?? [];
      if (await this.hasStock(restaurantId)) {
        if (!dto.prepared) {
          const { needs } = await this.stock.computeNeeds(tx, [{ variantId: fresh.variantId, quantity: dto.quantity, optionIds: opts.map((o) => o.optionId) }]);
          await this.stock.putBack(tx, restaurantId, user.id, needs, { type: 'OrderLine', id: lineId });
        }
      }
      if (dto.prepared) {
        await tx.loss.create({
          data: {
            restaurantId, origin: 'CANCELLED_PREPARED', orderLineId: lineId, description: `${dto.quantity} x ${fresh.itemName} cancelled after preparation`,
            value: money(D(fresh.unitCost).times(dto.quantity)), reason: dto.reason, declaredById: user.id,
          },
        });
      }
      await tx.orderEvent.create({ data: { restaurantId, billId: bill.id, orderId: fresh.orderId, lineId, actorId: user.id, kind: 'CANCELLED', detail: { quantity: dto.quantity, reason: dto.reason, prepared: dto.prepared } } });
      const session = bill.sessionId ? await tx.tableSession.findUnique({ where: { id: bill.sessionId }, include: { table: true } }) : null;
      await this.printing.queueKitchen(tx, restaurantId, user.id,
        { title: `ORDER ${line.order.number}`, table: session?.table.number, orderNumber: line.order.number, server: user.fullName },
        [{ qty: dto.quantity, name: `${fresh.itemName} ${fresh.variantName}`, categoryId: fresh.categoryId, note: dto.reason }], 'DIFF');
      await this.audit.log({ action: 'orders.cancel_line', objectType: 'OrderLine', objectId: lineId, reason: dto.reason, details: { quantity: dto.quantity, prepared: dto.prepared } }, tx);
      return recalcBill(tx, bill.id);
    });
    this.changed(restaurantId, bill.id, bill.sessionId);
    return this.bill(bill.id);
  }

  /** Prints the bill for the customer (addition / pre-bill) on the cash printer. */
  async printBill(restaurantId: string, user: AuthUser, id: string) {
    const b = await this.bill(id);
    const content = [
      `ADDITION ${b.number}${b.table ? `  -  TABLE ${b.table}` : ''}`,
      ...b.lines.filter((l) => l.quantity - l.cancelled > 0).map((l) => `${l.quantity - l.cancelled} x ${l.item} ${l.variant !== 'Standard' ? l.variant : ''}  ${D(l.unitPrice).times(l.quantity - l.cancelled).toFixed(2)}`),
      `Sous-total: ${b.subtotal} DA`,
      ...(D(b.discount).gt(0) ? [`Remise: -${b.discount} DA`] : []),
      `Total: ${b.total} DA`,
      ...(D(b.paid).gt(0) ? [`Deja paye: ${b.paid} DA`, `Reste: ${b.balance} DA`] : []),
    ];
    await this.prisma.db.$transaction((tx) => this.printing.queueReceipt(tx, restaurantId, user.id, content, id));
    return { queued: true };
  }

  // ───────────── internals ─────────────

  private async addLines(
    tx: Tx, restaurantId: string, user: AuthUser,
    bill: { id: string; sessionId: string | null },
    order: { id: string; number: number },
    lines: OrderLineDto[], overrideToken?: string,
  ) {
    const variants = await tx.itemVariant.findMany({
      where: { id: { in: [...new Set(lines.map((l) => l.variantId))] }, active: true },
      include: { item: { include: { options: { where: { active: true } } } } },
    });
    const priced = lines.map((l) => {
      const v = variants.find((x) => x.id === l.variantId);
      if (!v || !v.item.active) throw new DomainError('NOT_FOUND', { variantId: l.variantId });
      if (!v.item.available) throw new DomainError('INVALID_STATE', { reason: 'ITEM_UNAVAILABLE', item: v.item.name });
      const chosen = (l.optionIds ?? []).map((id) => {
        const o = v.item.options.find((x) => x.id === id);
        if (!o) throw new DomainError('NOT_FOUND', { optionId: id });
        return o;
      });
      const unitPrice = money(chosen.reduce((acc, o) => acc.plus(o.priceDelta), D(v.price)));
      return { l, v, chosen, unitPrice };
    });

    let recipeByVariant = new Map<string, string>();
    let override: Override | undefined;
    if (await this.hasStock(restaurantId)) {
      const r = await this.stock.computeNeeds(tx, lines);
      recipeByVariant = r.recipeByVariant;
      if (overrideToken) override = await this.stock.consumeOverride(tx, restaurantId, overrideToken);
      await this.stock.deduct(tx, restaurantId, user.id, r.needs, { type: 'Order', id: order.id }, override);
      if (override) await this.stock.attachOverride(tx, restaurantId, override, order.id);
    }

    const costs = new Map<string, string>();
    for (const rv of new Set(recipeByVariant.values())) costs.set(rv, (await recipeUnitCost(tx, rv)).toFixed(4));
    await tx.orderLine.createMany({
      data: priced.map(({ l, v, chosen, unitPrice }) => {
        const rv = recipeByVariant.get(v.id);
        return {
          restaurantId, orderId: order.id, billId: bill.id, itemId: v.itemId, variantId: v.id, recipeVersionId: rv ?? null,
          categoryId: v.item.categoryId, itemName: v.item.name, variantName: v.name, quantity: l.quantity, unitPrice,
          unitCost: rv ? costs.get(rv)! : '0', note: l.note,
          options: chosen.map((o) => ({ optionId: o.id, name: o.name, kind: o.kind, priceDelta: D(o.priceDelta).toFixed(2) })),
        };
      }),
    });

    const session = bill.sessionId ? await tx.tableSession.findUnique({ where: { id: bill.sessionId }, include: { table: true } }) : null;
    await this.printing.queueKitchen(tx, restaurantId, user.id,
      { title: `ORDER ${order.number}`, table: session?.table.number, orderNumber: order.number, server: user.fullName },
      priced.map(({ l, v, chosen }) => ({
        qty: l.quantity, name: `${v.item.name}${v.name && v.name !== 'Standard' ? ' ' + v.name : ''}`, categoryId: v.item.categoryId,
        options: chosen.map((o) => (o.kind === 'REMOVE' ? 'SANS ' : '+ ') + o.name), note: l.note,
      })));
  }

  private async assertOpen(tx: Tx, bill: { status: string; sessionId: string | null }) {
    if (isClosed(bill.status as 'CLOSED')) throw new DomainError('INVALID_STATE', { reason: 'BILL_CLOSED' });
    if (bill.sessionId) {
      const s = await tx.tableSession.findUnique({ where: { id: bill.sessionId } });
      if (s?.status !== 'OPEN') throw new DomainError('INVALID_STATE', { reason: 'TABLE_NOT_OPEN' });
    }
  }

  private async hasStock(restaurantId: string) {
    return (await this.licence.state(restaurantId)).features.has('STOCK');
  }

  private async orderView(orderId: string) {
    const o = await this.prisma.db.order.findUniqueOrThrow({ where: { id: orderId }, include: { lines: true } });
    return {
      id: o.id, number: o.number, billId: o.billId, submittedAt: o.submittedAt,
      lines: o.lines.map((l) => ({ id: l.id, item: l.itemName, variant: l.variantName, quantity: l.quantity, cancelled: l.cancelledQty, unitPrice: D(l.unitPrice).toFixed(2), options: l.options, note: l.note })),
      bill: await this.bill(o.billId),
    };
  }

  private changed(restaurantId: string, billId: string, sessionId: string | null) {
    this.realtime.toRestaurant(restaurantId, 'bill.updated', { billId });
    if (sessionId) {
      void this.prisma.db.tableSession.findUnique({ where: { id: sessionId } }).then((s) => {
        if (s) this.realtime.toQr(s.qrSession, 'bill.updated', { billId });
      });
    }
  }
}

@Controller()
export class OrderingController {
  constructor(private readonly ordering: OrderingService) {}

  @Get('bills') @RequirePermission('bills.view')
  bills(@Query('status') _status?: string) { return this.ordering.openBills(); }

  @Get('bills/:id') @RequirePermission('bills.view')
  bill(@Param('id', ParseUUIDPipe) id: string) { return this.ordering.bill(id); }

  @Post('bills/:id/print') @HttpCode(200) @RequirePermission('bills.view')
  print(@RestaurantId() rid: string, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.ordering.printBill(rid, u, id); }

  @Post('bills') @Idempotent() @RequirePermission('orders.create')
  createBill(@RestaurantId() rid: string, @CurrentUser() u: AuthUser, @Body() dto: NoTableBillDto) { return this.ordering.createBill(rid, u, dto); }

  @Post('orders') @Idempotent() @RequirePermission('orders.create')
  submit(@RestaurantId() rid: string, @CurrentUser() u: AuthUser, @IdempotencyKey() key: string, @Body() dto: CreateOrderDto) {
    return this.ordering.submit(rid, u, key, dto);
  }

  @Post('orders/:id/lines') @Idempotent() @RequirePermission('orders.edit_own')
  add(@RestaurantId() rid: string, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AddLinesDto) {
    return this.ordering.addToOrder(rid, u, id, dto);
  }

  @Post('order-lines/:id/cancel') @HttpCode(200) @Idempotent() @RequirePermission('orders.cancel_own') @Audited('orders.cancel')
  cancel(@RestaurantId() rid: string, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CancelLineDto) {
    return this.ordering.cancelLine(rid, u, id, dto);
  }
}

@Module({ imports: [StockModule, PrintingModule], controllers: [OrderingController], providers: [OrderingService], exports: [OrderingService] })
export class OrderingModule {}
