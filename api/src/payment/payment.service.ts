import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Bill, BillMode, PayMethod } from '../generated/prisma/client.js';
import { ApprovalDto, ApprovalService } from '../common/approval.js';
import { AuditService } from '../common/audit.js';
import { withRestaurant } from '../common/context.js';
import { lockBill, lockOpenRegister, nextNumber } from '../common/db-helpers.js';
import type { AuthUser } from '../common/decorators.js';
import { DomainError } from '../common/errors.js';
import { PermissionGuard } from '../common/guards.js';
import { D, Decimal, money } from '../common/money.js';
import { PrismaService, Tx } from '../common/prisma.service.js';
import { NotifyService } from '../notify/notify.service.js';
import { balanceOf, billView, isClosed, recalcBill } from '../ordering/bill-math.js';
import { PrintingService } from '../printing/printing.module.js';
import { RealtimeGateway } from '../realtime/realtime.gateway.js';
import { addPieces, asObject, exactChange, fromObject, PieceDto, Pieces, toPieces, totalOf } from './change.js';
import { PAYMENT_PROVIDER } from './provider.js';
import type { PaymentProvider } from './provider.js';

/** What the payer chose: some units of some lines (ITEMS) or a free amount (AMOUNT). */
export interface Selection {
  mode: BillMode;
  lines?: { lineId: string; units: number }[];
  amount?: string;
}
interface Resolved {
  amount: Decimal;
  allocations: { lineId: string; units: number; gross: Decimal }[];
}

const PREVIEW_TTL_MS = 10 * 60_000;
const ONLINE_PENDING_TTL_MS = 15 * 60_000;

/**
 * Payments (PAY, CAI, QRP; design pack §7.1, §7.2, Figures 15–18).
 * Every payment runs under the bill lock (SELECT … FOR UPDATE), so two payers on the same bill
 * are processed one after the other and an item is never paid twice.
 */
@Injectable()
export class PaymentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly perms: PermissionGuard,
    private readonly approvals: ApprovalService,
    private readonly audit: AuditService,
    private readonly notify: NotifyService,
    private readonly printing: PrintingService,
    private readonly realtime: RealtimeGateway,
    @Inject(PAYMENT_PROVIDER) readonly provider: PaymentProvider,
  ) {}

  // ───────────── card (TPE) and delivery partner ─────────────

  /**
   * Card on the bank terminal, or "paid to the platform" for partner orders. The cashier records it
   * after the terminal says approved, so it is created CONFIRMED (cash too); only online goes through PENDING.
   */
  async payDirect(restaurantId: string, user: AuthUser, billId: string, requestId: string, dto: Selection & { method: 'CARD_TPE' | 'PARTNER' }) {
    await this.checkModePermission(user, dto.mode);
    const out = await this.prisma.db.$transaction(async (tx) => {
      const bill = await lockBill(tx, restaurantId, billId);
      if (dto.method === 'PARTNER' && !bill.partnerId) throw new DomainError('INVALID_STATE', { reason: 'NOT_A_PARTNER_ORDER' });
      const r = await this.resolve(tx, bill, dto);
      const payment = await this.createConfirmed(tx, restaurantId, user, bill, dto, r, dto.method, requestId);
      const updated = await this.applyToBill(tx, bill, dto, payment.id, r);
      await this.receipt(tx, restaurantId, user.id, updated, payment.id);
      return { payment, bill: updated };
    });
    this.afterPayment(restaurantId, out.bill, out.payment.id);
    return this.paymentView(out.payment.id);
  }

  // ───────────── cash (CAI-02/03/04, AD-14) ─────────────

  /** Step 1: the cashier enters the notes and coins received; the system computes the exact change. */
  async cashPreview(restaurantId: string, user: AuthUser, billId: string, dto: Selection & { received: PieceDto[] }) {
    await this.checkModePermission(user, dto.mode);
    return this.prisma.db.$transaction(async (tx) => {
      const bill = await lockBill(tx, restaurantId, billId);
      const register = await tx.registerSession.findFirst({ where: { status: 'OPEN' }, include: { pieces: true } });
      if (!register) throw new DomainError('REGISTER_NOT_OPEN');
      const r = await this.resolve(tx, bill, dto);
      const received = toPieces(dto.received);
      const receivedTotal = totalOf(received);
      if (D(receivedTotal).lt(r.amount)) throw new DomainError('CASH_INSUFFICIENT', { amount: r.amount.toFixed(2), received: receivedTotal });
      const changeAmount = D(receivedTotal).minus(r.amount);
      const drawer = addPieces(this.drawerOf(register.pieces), received);
      const change = changeAmount.isInteger() ? exactChange(changeAmount.toNumber(), drawer) : null;
      const preview = await tx.cashPreview.create({
        data: {
          restaurantId, billId, sessionId: register.id, amount: r.amount, mode: dto.mode,
          lines: dto.lines ?? undefined, received: asObject(received), change: change ? asObject(change) : undefined,
          changeAmount: money(changeAmount), expiresAt: new Date(Date.now() + PREVIEW_TTL_MS),
        },
      });
      return this.previewView(preview, change !== null);
    });
  }

  /** Step 2: confirms the preview atomically: payment + pieces in/out + balance (Figure 16). */
  async cashConfirm(restaurantId: string, user: AuthUser, billId: string, requestId: string, previewId: string) {
    const out = await this.prisma.db.$transaction(async (tx) => {
      const bill = await lockBill(tx, restaurantId, billId);
      const register = await lockOpenRegister(tx, restaurantId);
      const preview = await tx.cashPreview.findUnique({ where: { id: previewId } });
      if (!preview || preview.billId !== billId) throw new DomainError('NOT_FOUND');
      if (preview.usedAt) throw new DomainError('INVALID_STATE', { reason: 'PREVIEW_USED' });
      if (preview.expiresAt < new Date()) throw new DomainError('INVALID_STATE', { reason: 'PREVIEW_EXPIRED' });
      if (preview.sessionId !== register.id) throw new DomainError('INVALID_STATE', { reason: 'REGISTER_CHANGED' });
      if (preview.resolution === 'CANCEL' || preview.resolution === 'CUSTOMER_EXACT') throw new DomainError('INVALID_STATE', { reason: 'PREVIEW_CANCELLED' });

      const sel: Selection = { mode: preview.mode, lines: (preview.lines as Selection['lines']) ?? undefined, amount: preview.amount.toFixed(2) };
      const r = await this.resolve(tx, bill, sel);
      if (!r.amount.eq(preview.amount)) throw new DomainError('VERSION_CONFLICT', { reason: 'BILL_CHANGED_SINCE_PREVIEW' });

      const received = fromObject(preview.received);
      const changeAmount = D(preview.changeAmount);
      let changeOut: Pieces = new Map();
      const outside = preview.resolution === 'OUTSIDE_CHANGE';
      if (!outside) {
        const drawer = addPieces(this.drawerOf(register.pieces), received);
        const c = changeAmount.isInteger() ? exactChange(changeAmount.toNumber(), drawer) : null;
        if (!c) throw new DomainError('CHANGE_IMPOSSIBLE', { change: changeAmount.toFixed(2), previewId });
        changeOut = c;
      }

      const payment = await this.createConfirmed(tx, restaurantId, user, bill, sel, r, 'CASH', requestId, register.id);
      await this.movePieces(tx, register.id, received, changeOut);
      await tx.cashMovement.create({
        data: {
          restaurantId, sessionId: register.id, kind: 'SALE', amount: r.amount, received: totalOf(received), change: changeAmount,
          paymentId: payment.id, actorId: user.id,
          pieces: { create: this.pieceRows(received, changeOut) },
        },
      });
      if (outside && changeAmount.gt(0)) {
        // Change brought from outside the drawer by the manager: it enters and leaves at once.
        const intervention = await tx.cashIntervention.findFirst({ where: { previewId }, orderBy: { at: 'desc' } });
        await tx.cashMovement.create({
          data: {
            restaurantId, sessionId: register.id, kind: 'INTERVENTION', amount: changeAmount, paymentId: payment.id,
            reason: intervention?.reason ?? 'Change from outside the drawer', approvedById: intervention?.managerId, actorId: user.id,
          },
        });
      }
      await tx.cashPreview.update({ where: { id: previewId }, data: { usedAt: new Date() } });
      const updated = await this.applyToBill(tx, bill, sel, payment.id, r);
      await this.receipt(tx, restaurantId, user.id, updated, payment.id);
      return { payment, bill: updated, change: changeOut };
    });
    this.afterPayment(restaurantId, out.bill, out.payment.id);
    return { ...(await this.paymentView(out.payment.id)), changePieces: asObject(out.change) };
  }

  /**
   * Manager intervention when exact change is impossible (CAI-04). Resolutions:
   * CUSTOMER_EXACT (ask the customer for other pieces: the cashier makes a new preview),
   * OUTSIDE_CHANGE (the manager brings change from outside; the preview becomes confirmable),
   * CANCEL (payment abandoned). Always logged with who and why.
   */
  async intervene(user: AuthUser, billId: string, dto: { previewId: string; resolution: 'CUSTOMER_EXACT' | 'OUTSIDE_CHANGE' | 'CANCEL'; reason: string } & ApprovalDto) {
    const managerId = await this.approvals.approve(user, 'cash.intervene', dto);
    return this.prisma.db.$transaction(async (tx) => {
      const preview = await tx.cashPreview.findUnique({ where: { id: dto.previewId } });
      if (!preview || preview.billId !== billId) throw new DomainError('NOT_FOUND');
      if (preview.usedAt) throw new DomainError('INVALID_STATE', { reason: 'PREVIEW_USED' });
      await tx.cashIntervention.create({ data: { restaurantId: preview.restaurantId, previewId: preview.id, managerId, resolution: dto.resolution, reason: dto.reason } });
      const updated = await tx.cashPreview.update({
        where: { id: preview.id },
        data: { resolution: dto.resolution, expiresAt: new Date(Date.now() + PREVIEW_TTL_MS) },
      });
      await this.audit.log({ action: 'cash.intervention', objectType: 'CashPreview', objectId: preview.id, reason: dto.reason, details: { resolution: dto.resolution, managerId, change: preview.changeAmount.toFixed(2) } }, tx);
      return this.previewView(updated, preview.change !== null);
    });
  }

  // ───────────── promo codes (PRO-02) ─────────────

  async applyPromo(restaurantId: string, billId: string, code: string) {
    const bill = await this.prisma.db.$transaction(async (tx) => {
      const bill = await lockBill(tx, restaurantId, billId);
      if (isClosed(bill.status)) throw new DomainError('INVALID_STATE', { reason: 'BILL_CLOSED' });
      const payments = await tx.payment.count({ where: { billId, status: { in: ['PENDING', 'CONFIRMED'] } } });
      if (payments > 0 || D(bill.paidAmount).gt(0)) throw new DomainError('PROMO_AFTER_PAYMENT');
      const promo = await tx.promoCode.findFirst({ where: { code: code.trim().toUpperCase(), active: true } });
      const today = new Date();
      if (
        !promo || (promo.startsOn && promo.startsOn > today) || (promo.endsOn && new Date(promo.endsOn.getTime() + 86_400_000) <= today) ||
        (promo.maxUses !== null && promo.uses >= promo.maxUses) || (promo.minAmount && D(bill.subtotal).lt(promo.minAmount))
      ) throw new DomainError('PROMO_INVALID');
      if (bill.promoCodeId === promo.id) return bill;
      await tx.promoCode.update({ where: { id: promo.id }, data: { uses: { increment: 1 } } });
      if (bill.promoCodeId) await tx.promoCode.update({ where: { id: bill.promoCodeId }, data: { uses: { decrement: 1 } } });
      await tx.bill.update({ where: { id: billId }, data: { promoCodeId: promo.id } });
      return recalcBill(tx, billId);
    });
    this.realtime.toRestaurant(restaurantId, 'bill.updated', { billId });
    return billView({ ...bill, lines: [] });
  }

  // ───────────── refunds (PAY-05) ─────────────

  /**
   * Refund in cash from the drawer, approved by a manager. In ITEMS mode the refunded units can be
   * named so they become unpaid again (then they can be cancelled).
   */
  async refund(restaurantId: string, user: AuthUser, paymentId: string, requestId: string, dto: { amount: string; reason: string; lines?: { lineId: string; units: number }[] } & ApprovalDto) {
    const approvedBy = await this.approvals.approve(user, 'payments.refund', dto);
    const out = await this.prisma.db.$transaction(async (tx) => {
      const found = await tx.payment.findUnique({ where: { id: paymentId } });
      if (!found) throw new DomainError('NOT_FOUND');
      const bill = await lockBill(tx, restaurantId, found.billId);
      const payment = await tx.payment.findUniqueOrThrow({ where: { id: paymentId } });
      if (payment.status !== 'CONFIRMED') throw new DomainError('INVALID_STATE', { reason: 'PAYMENT_NOT_CONFIRMED' });
      const done = await tx.refund.aggregate({ where: { paymentId }, _sum: { amount: true } });
      const refundable = D(payment.amount).minus(done._sum.amount ?? 0);
      const amount = money(dto.amount);
      if (amount.lte(0) || amount.gt(refundable)) throw new DomainError('AMOUNT_EXCEEDS_BALANCE', { refundable: refundable.toFixed(2) });

      const register = await lockOpenRegister(tx, restaurantId);
      const out = amount.isInteger() ? exactChange(amount.toNumber(), this.drawerOf(register.pieces)) : null;
      if (!out) throw new DomainError('CHANGE_IMPOSSIBLE', { amount: amount.toFixed(2) });

      for (const l of dto.lines ?? []) {
        const line = await tx.orderLine.findUnique({ where: { id: l.lineId } });
        if (!line || line.billId !== bill.id || l.units > line.paidQty) throw new DomainError('INVALID_STATE', { reason: 'UNITS_NOT_PAID', lineId: l.lineId });
        await tx.orderLine.update({ where: { id: l.lineId }, data: { paidQty: { decrement: l.units } } });
      }
      const refund = await tx.refund.create({
        data: { restaurantId, paymentId, billId: bill.id, amount, reason: dto.reason, requestId, approvedById: approvedBy, registerSessionId: register.id, actorId: user.id },
      });
      await this.movePieces(tx, register.id, new Map(), out);
      await tx.cashMovement.create({
        data: {
          restaurantId, sessionId: register.id, kind: 'REFUND', amount: amount.neg(), refundId: refund.id, paymentId, reason: dto.reason,
          approvedById: approvedBy, actorId: user.id, pieces: { create: this.pieceRows(new Map(), out) },
        },
      });
      if (payment.needsReconcile) {
        // Money that never reached the bill (late or mismatched online payment): the bill is unchanged.
        if (amount.eq(refundable)) await tx.payment.update({ where: { id: paymentId }, data: { needsReconcile: false } });
      } else {
        await tx.bill.update({ where: { id: bill.id }, data: { refunded: { increment: amount } } });
      }
      await this.audit.log({ action: 'payments.refund', objectType: 'Payment', objectId: paymentId, reason: dto.reason, details: { amount: amount.toFixed(2), approvedBy } }, tx);
      await this.printing.queueReceipt(tx, restaurantId, user.id, ['REMBOURSEMENT', `Ticket ${bill.number}`, `Montant: ${amount.toFixed(2)} DA`, `Motif: ${dto.reason}`], refund.id);
      return { refund, bill: await recalcBill(tx, bill.id), pieces: out };
    });
    this.realtime.toRestaurant(restaurantId, 'bill.updated', { billId: out.bill.id });
    return { id: out.refund.id, amount: D(out.refund.amount).toFixed(2), pieces: asObject(out.pieces), bill: billView({ ...out.bill, lines: [] }) };
  }

  // ───────────── online (QR, AD-15) ─────────────

  /** Starts an online payment: PENDING until the signed webhook arrives (Figure 18). */
  async startOnline(restaurantId: string, billId: string, requestId: string, sel: Selection, returnUrl: string) {
    const created = await this.prisma.db.$transaction(async (tx) => {
      const bill = await lockBill(tx, restaurantId, billId);
      const r = await this.resolve(tx, bill, sel);
      return tx.payment.create({
        data: {
          restaurantId, billId, number: await nextNumber(tx, restaurantId, 'payment'), method: 'ONLINE_QR', mode: sel.mode,
          status: 'PENDING', amount: r.amount, requestId, intendedLines: sel.mode === 'ITEMS' ? sel.lines : undefined,
        },
      });
    });
    try {
      const checkout = await this.provider.createCheckout({
        paymentId: created.id, amount: D(created.amount).toFixed(2), description: `Bill payment ${created.number}`, returnUrl,
      });
      await this.prisma.db.payment.update({ where: { id: created.id }, data: { providerRef: checkout.providerRef } });
      this.realtime.toRestaurant(restaurantId, 'bill.updated', { billId });
      return { paymentId: created.id, amount: D(created.amount).toFixed(2), checkoutUrl: checkout.url };
    } catch (e) {
      await this.prisma.db.payment.update({ where: { id: created.id }, data: { status: 'FAILED', failedReason: 'PROVIDER_UNAVAILABLE' } });
      throw new DomainError('PROVIDER_UNAVAILABLE', { message: (e as Error).message });
    }
  }

  /**
   * Provider webhook. The event id is stored first: a repeated webhook changes nothing.
   * If the bill changed meanwhile (someone paid the same items), the money is kept as
   * "to reconcile" and the manager is alerted to refund it, never applied twice.
   */
  async webhook(providerName: string, rawBody: string, signature: string | undefined) {
    if (providerName !== this.provider.name) throw new DomainError('NOT_FOUND');
    const event = this.provider.verifyWebhook(rawBody, signature);
    if (!event) throw new DomainError('UNAUTHENTICATED', { reason: 'BAD_SIGNATURE' });
    try {
      await this.prisma.base.webhookEvent.create({ data: { provider: providerName, eventId: event.eventId, payload: JSON.parse(rawBody) } });
    } catch (e) {
      if ((e as { code?: string }).code === 'P2002') return { received: true, duplicate: true };
      throw e;
    }
    const found = await this.prisma.base.payment.findUnique({ where: { providerRef: event.providerRef } });
    if (!found) return { received: true, unknown: true };
    return withRestaurant(found.restaurantId, () => this.applyWebhook(found.restaurantId, found.id, event));
  }

  private async applyWebhook(restaurantId: string, paymentId: string, event: { outcome: 'SUCCEEDED' | 'FAILED'; amount: string; reason?: string }) {
    const out = await this.prisma.db.$transaction(async (tx) => {
      const p0 = await tx.payment.findUniqueOrThrow({ where: { id: paymentId } });
      const bill = await lockBill(tx, restaurantId, p0.billId);
      const payment = await tx.payment.findUniqueOrThrow({ where: { id: paymentId } });
      const late = payment.status === 'FAILED' && payment.failedReason === 'EXPIRED';
      if (payment.status !== 'PENDING' && !(late && event.outcome === 'SUCCEEDED')) return { kind: 'ignored' as const, bill };
      if (event.outcome === 'FAILED') {
        await tx.payment.update({ where: { id: paymentId }, data: { status: 'FAILED', failedReason: event.reason ?? 'DECLINED' } });
        return { kind: 'failed' as const, bill };
      }
      const sel: Selection = { mode: payment.mode, lines: (payment.intendedLines as Selection['lines']) ?? undefined, amount: D(payment.amount).toFixed(2) };
      let r: Resolved | null = null;
      try {
        r = await this.resolve(tx, bill, sel, payment.id);
      } catch {
        r = null;
      }
      if (late || !r || !r.amount.eq(payment.amount) || !D(event.amount).eq(payment.amount)) {
        await tx.payment.update({ where: { id: paymentId }, data: { status: 'CONFIRMED', confirmedAt: new Date(), needsReconcile: true } });
        await this.notify.create(restaurantId, {
          type: 'PAYMENT_RECONCILE', severity: 'CRITICAL', audience: 'payments.refund', refType: 'Payment', refId: paymentId,
          params: { billNumber: bill.number, amount: D(payment.amount).toFixed(2) },
        }, tx);
        return { kind: 'reconcile' as const, bill };
      }
      await tx.payment.update({ where: { id: paymentId }, data: { status: 'CONFIRMED', confirmedAt: new Date() } });
      const updated = await this.applyToBill(tx, bill, sel, paymentId, r);
      await this.receipt(tx, restaurantId, payment.takenById ?? 'system', updated, paymentId);
      return { kind: 'confirmed' as const, bill: updated };
    });
    if (out.kind === 'confirmed') this.afterPayment(restaurantId, out.bill, paymentId);
    if (out.kind === 'failed') this.emit(restaurantId, out.bill, 'payment.failed', { paymentId });
    return { received: true, result: out.kind };
  }

  async paymentView(id: string) {
    const p = await this.prisma.db.payment.findUnique({ where: { id }, include: { allocations: true, bill: true } });
    if (!p) throw new DomainError('NOT_FOUND');
    return {
      id: p.id, number: p.number, billId: p.billId, billNumber: p.bill.number, method: p.method, mode: p.mode, status: p.status,
      amount: D(p.amount).toFixed(2), needsReconcile: p.needsReconcile, at: p.confirmedAt ?? p.createdAt, failedReason: p.failedReason,
      allocations: p.allocations.map((a) => ({ lineId: a.lineId, units: a.units, amount: D(a.grossAmount).toFixed(2) })),
      balance: balanceOf(p.bill).toFixed(2), billStatus: p.bill.status,
    };
  }

  // ───────────── internals ─────────────

  private async checkModePermission(user: AuthUser, mode: BillMode) {
    const needed = mode === 'AMOUNT' ? 'payments.amount' : 'payments.items';
    if (!(await this.perms.has(user.id, needed))) throw new DomainError('PERMISSION_DENIED', { needed });
  }

  /**
   * Checks a selection against the bill as it is now (inside the lock) and computes the amount.
   * ITEMS: only unpaid units; the promo discount is spread in proportion; the last units take the exact balance.
   * AMOUNT: any amount up to the balance.
   */
  private async resolve(tx: Tx, bill: Bill, sel: Selection, selfPaymentId?: string): Promise<Resolved> {
    if (isClosed(bill.status)) throw new DomainError('INVALID_STATE', { reason: 'BILL_CLOSED' });
    await tx.payment.updateMany({
      where: { billId: bill.id, status: 'PENDING', createdAt: { lt: new Date(Date.now() - ONLINE_PENDING_TTL_MS) }, id: selfPaymentId ? { not: selfPaymentId } : undefined },
      data: { status: 'FAILED', failedReason: 'EXPIRED' },
    });
    const pending = await tx.payment.count({ where: { billId: bill.id, status: 'PENDING', id: selfPaymentId ? { not: selfPaymentId } : undefined } });
    if (pending > 0) throw new DomainError('PAYMENT_IN_PROGRESS');
    const balance = balanceOf(bill);
    if (balance.lte(0)) throw new DomainError('INVALID_STATE', { reason: 'BILL_ALREADY_PAID' });

    if (sel.mode === 'AMOUNT') {
      const amount = money(sel.amount ?? 0);
      if (amount.lte(0)) throw new DomainError('VALIDATION_FAILED', { reason: 'AMOUNT_REQUIRED' });
      if (amount.gt(balance)) throw new DomainError('AMOUNT_EXCEEDS_BALANCE', { balance: balance.toFixed(2) });
      return { amount, allocations: [] };
    }

    if (bill.mode === 'AMOUNT') throw new DomainError('BILL_IN_AMOUNT_MODE', { balance: balance.toFixed(2) });
    if (!sel.lines?.length) throw new DomainError('VALIDATION_FAILED', { reason: 'LINES_REQUIRED' });
    const lines = await tx.orderLine.findMany({ where: { billId: bill.id } });
    const allocations: Resolved['allocations'] = [];
    const wanted = new Map<string, number>();
    for (const l of sel.lines) wanted.set(l.lineId, (wanted.get(l.lineId) ?? 0) + l.units);
    for (const [lineId, units] of wanted) {
      const line = lines.find((x) => x.id === lineId);
      if (!line) throw new DomainError('NOT_FOUND', { lineId });
      const unpaid = line.quantity - line.cancelledQty - line.paidQty;
      if (units < 1 || units > unpaid) throw new DomainError('INVALID_STATE', { reason: 'UNITS_NOT_UNPAID', lineId, unpaid });
      allocations.push({ lineId, units, gross: money(D(line.unitPrice).times(units)) });
    }
    const gross = allocations.reduce((s, a) => s.plus(a.gross), new Decimal(0));
    const ratio = D(bill.subtotal).gt(0) ? D(bill.total).div(bill.subtotal) : new Decimal(1);
    let amount = money(gross.times(ratio));
    const everythingLeft = lines.every((l) => l.quantity - l.cancelledQty - l.paidQty === (wanted.get(l.id) ?? 0));
    if (everythingLeft || amount.gt(balance)) amount = balance;
    return { amount, allocations };
  }

  private async createConfirmed(
    tx: Tx, restaurantId: string, user: AuthUser, bill: Bill, sel: Selection, r: Resolved, method: PayMethod, requestId: string, registerSessionId?: string,
  ) {
    const register = registerSessionId ?? (await tx.registerSession.findFirst({ where: { status: 'OPEN' } }))?.id;
    return tx.payment.create({
      data: {
        restaurantId, billId: bill.id, number: await nextNumber(tx, restaurantId, 'payment'), method, mode: sel.mode, status: 'CONFIRMED',
        amount: r.amount, requestId: requestId || randomUUID(), registerSessionId: register, partnerId: method === 'PARTNER' ? bill.partnerId : null,
        takenById: user.id, confirmedAt: new Date(),
      },
    });
  }

  /** Writes allocations, switches to AMOUNT mode if asked (one way), adds the money, recomputes the status. */
  private async applyToBill(tx: Tx, bill: Bill, sel: Selection, paymentId: string, r: Resolved) {
    if (sel.mode === 'AMOUNT' && bill.mode === 'ITEMS') {
      await tx.bill.update({ where: { id: bill.id }, data: { mode: 'AMOUNT' } });
      await tx.orderEvent.create({ data: { restaurantId: bill.restaurantId, billId: bill.id, kind: 'MODE_AMOUNT', actorId: (await tx.payment.findUniqueOrThrow({ where: { id: paymentId } })).takenById ?? 'system', detail: { paymentId } } });
    }
    for (const a of r.allocations) {
      await tx.paymentAllocation.create({ data: { paymentId, lineId: a.lineId, units: a.units, grossAmount: a.gross } });
      await tx.orderLine.update({ where: { id: a.lineId }, data: { paidQty: { increment: a.units } } });
    }
    await tx.bill.update({ where: { id: bill.id }, data: { paidAmount: { increment: r.amount } } });
    const updated = await recalcBill(tx, bill.id);
    if (updated.status === 'PAID' && !updated.sessionId) {
      // Takeaway / phone / platform: nothing to release, the bill closes when fully paid.
      return tx.bill.update({ where: { id: bill.id }, data: { status: 'CLOSED', closedAt: new Date() } });
    }
    return updated;
  }

  private async receipt(tx: Tx, restaurantId: string, actorId: string, bill: Bill, paymentId: string) {
    const p = await tx.payment.findUniqueOrThrow({ where: { id: paymentId }, include: { allocations: true } });
    const lines = p.allocations.length
      ? await tx.orderLine.findMany({ where: { id: { in: p.allocations.map((a) => a.lineId) } } })
      : [];
    const content = [
      `TICKET ${bill.number}  -  PAIEMENT ${p.number}`,
      ...p.allocations.map((a) => `${a.units} x ${lines.find((l) => l.id === a.lineId)?.itemName ?? ''}  ${D(a.grossAmount).toFixed(2)}`),
      `Mode: ${p.method}${p.mode === 'AMOUNT' ? ' (montant)' : ''}`,
      `Paye: ${D(p.amount).toFixed(2)} DA`,
      `Reste a payer: ${balanceOf(bill).toFixed(2)} DA`,
    ];
    await this.printing.queueReceipt(tx, restaurantId, actorId, content, paymentId);
  }

  private afterPayment(restaurantId: string, bill: Bill, paymentId: string) {
    this.emit(restaurantId, bill, 'payment.confirmed', { paymentId, balance: balanceOf(bill).toFixed(2) });
  }

  private emit(restaurantId: string, bill: Bill, event: string, payload: Record<string, unknown>) {
    this.realtime.toRestaurant(restaurantId, event, { billId: bill.id, ...payload });
    this.realtime.toRestaurant(restaurantId, 'bill.updated', { billId: bill.id });
    if (bill.sessionId) {
      void this.prisma.db.tableSession.findUnique({ where: { id: bill.sessionId } }).then((s) => {
        if (s) {
          this.realtime.toQr(s.qrSession, event, { billId: bill.id, ...payload });
          this.realtime.toQr(s.qrSession, 'bill.updated', { billId: bill.id });
        }
      });
    }
  }

  private drawerOf(pieces: { value: number; quantity: number }[]): Pieces {
    return new Map(pieces.map((p) => [p.value, p.quantity]));
  }

  /** Updates the pieces in the drawer. The CHECK (quantity ≥ 0) refuses giving a piece we do not have. */
  async movePieces(tx: Tx, sessionId: string, inPieces: Pieces, outPieces: Pieces) {
    const net = addPieces(inPieces, outPieces, -1);
    for (const [value, delta] of net) {
      if (delta === 0) continue;
      if (delta > 0) {
        await tx.denomination.upsert({
          where: { sessionId_value: { sessionId, value } },
          create: { sessionId, value, quantity: delta },
          update: { quantity: { increment: delta } },
        });
      } else {
        // Plain UPDATE: an upsert would check the CHECK on its (negative) insert row first.
        const n = await tx.denomination.updateMany({ where: { sessionId, value }, data: { quantity: { increment: delta } } });
        if (n.count === 0) throw new DomainError('CASH_INSUFFICIENT', { value });
      }
    }
  }

  pieceRows(inPieces: Pieces, outPieces: Pieces) {
    return [
      ...[...inPieces].filter(([, q]) => q > 0).map(([value, quantity]) => ({ value, direction: 'IN', quantity })),
      ...[...outPieces].filter(([, q]) => q > 0).map(([value, quantity]) => ({ value, direction: 'OUT', quantity })),
    ];
  }

  private previewView(p: { id: string; amount: Decimal; received: unknown; change: unknown; changeAmount: Decimal; resolution: string | null; expiresAt: Date }, possible: boolean) {
    const receivedTotal = totalOf(fromObject(p.received));
    return {
      previewId: p.id,
      amount: D(p.amount).toFixed(2),
      received: p.received,
      receivedTotal: receivedTotal.toFixed(2),
      change: D(p.changeAmount).toFixed(2),
      changePieces: possible ? p.change ?? {} : null,
      status: possible ? 'OK' : p.resolution === 'OUTSIDE_CHANGE' ? 'OUTSIDE_CHANGE' : p.resolution ? 'CANCELLED' : 'CHANGE_IMPOSSIBLE',
      expiresAt: p.expiresAt,
    };
  }
}
