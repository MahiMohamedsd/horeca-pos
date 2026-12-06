import { Injectable } from '@nestjs/common';
import { ApprovalDto, ApprovalService } from '../common/approval.js';
import { AuditService } from '../common/audit.js';
import { lockOpenRegister } from '../common/db-helpers.js';
import type { AuthUser } from '../common/decorators.js';
import { DomainError } from '../common/errors.js';
import { D, Decimal, money } from '../common/money.js';
import { PrismaService } from '../common/prisma.service.js';
import { NotifyService } from '../notify/notify.service.js';
import { RealtimeGateway } from '../realtime/realtime.gateway.js';
import { asObject, exactChange, PieceDto, toPieces, totalOf } from './change.js';
import { PaymentService } from './payment.service.js';

/**
 * The till (CAI-01..08). One open session per restaurant (partial unique index).
 * The drawer is known piece by piece: opening count + pieces received − pieces given.
 */
@Injectable()
export class RegisterService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly payments: PaymentService,
    private readonly approvals: ApprovalService,
    private readonly audit: AuditService,
    private readonly notify: NotifyService,
    private readonly realtime: RealtimeGateway,
  ) {}

  /** Opens the till with a count by note and coin (CAI-01). */
  async open(restaurantId: string, user: AuthUser, pieces: PieceDto[]) {
    const p = toPieces(pieces);
    try {
      const session = await this.prisma.db.$transaction(async (tx) => {
        const s = await tx.registerSession.create({ data: { restaurantId, cashierId: user.id, openingTotal: totalOf(p) } });
        await this.payments.movePieces(tx, s.id, p, new Map());
        await tx.cashMovement.create({
          data: { restaurantId, sessionId: s.id, kind: 'OPENING', amount: totalOf(p), actorId: user.id, pieces: { create: this.payments.pieceRows(p, new Map()) } },
        });
        return s;
      });
      this.realtime.toRestaurant(restaurantId, 'register.opened', { sessionId: session.id });
      return this.current();
    } catch (e) {
      if ((e as { code?: string }).code === 'P2002') throw new DomainError('REGISTER_ALREADY_OPEN');
      throw e;
    }
  }

  /** Live drawer: pieces, expected total, movements by kind (CAI-05). */
  async current() {
    const s = await this.prisma.db.registerSession.findFirst({ where: { status: { in: ['OPEN', 'CLOSING'] } }, include: { pieces: { orderBy: { value: 'desc' } } } });
    if (!s) return { open: false };
    return { open: true, ...(await this.summary(s.id)) };
  }

  /** Cash in / cash out with a reason (CAI-06), e.g. buying bread, putting change in. */
  async movement(restaurantId: string, user: AuthUser, dto: { kind: 'CASH_IN' | 'CASH_OUT'; pieces: PieceDto[]; reason: string } & ApprovalDto) {
    const approvedBy = dto.kind === 'CASH_OUT' ? await this.approvals.approve(user, 'cash.movement', dto) : user.id;
    const p = toPieces(dto.pieces);
    const total = totalOf(p);
    if (total <= 0) throw new DomainError('VALIDATION_FAILED', { reason: 'PIECES_REQUIRED' });
    await this.prisma.db.$transaction(async (tx) => {
      const register = await lockOpenRegister(tx, restaurantId);
      const inP = dto.kind === 'CASH_IN' ? p : new Map<number, number>();
      const outP = dto.kind === 'CASH_OUT' ? p : new Map<number, number>();
      for (const [v, q] of outP) {
        const have = register.pieces.find((x) => x.value === v)?.quantity ?? 0;
        if (q > have) throw new DomainError('CASH_INSUFFICIENT', { value: v, have });
      }
      await this.payments.movePieces(tx, register.id, inP, outP);
      await tx.cashMovement.create({
        data: {
          restaurantId, sessionId: register.id, kind: dto.kind, amount: dto.kind === 'CASH_IN' ? total : -total, reason: dto.reason,
          approvedById: approvedBy, actorId: user.id, pieces: { create: this.payments.pieceRows(inP, outP) },
        },
      });
      await this.audit.log({ action: `cash.${dto.kind.toLowerCase()}`, objectType: 'RegisterSession', objectId: register.id, reason: dto.reason, details: { amount: total } }, tx);
    });
    this.realtime.toRestaurant(restaurantId, 'register.updated', {});
    return this.current();
  }

  /** Suggests pieces for a given amount from the drawer (helps cash out / refunds). */
  async suggest(amount: number) {
    const s = await this.prisma.db.registerSession.findFirst({ where: { status: 'OPEN' }, include: { pieces: true } });
    if (!s) throw new DomainError('REGISTER_NOT_OPEN');
    const c = exactChange(amount, new Map(s.pieces.map((p) => [p.value, p.quantity])));
    return { amount, pieces: c ? asObject(c) : null };
  }

  /** Step 1 of closing: no new cash payments, pending online payments may still arrive. */
  async startClose(restaurantId: string) {
    const s = await this.prisma.db.$transaction(async (tx) => {
      const register = await lockOpenRegister(tx, restaurantId);
      return tx.registerSession.update({ where: { id: register.id }, data: { status: 'CLOSING' } });
    });
    this.realtime.toRestaurant(restaurantId, 'register.closing', { sessionId: s.id });
    return this.summary(s.id);
  }

  /**
   * Step 2: the cashier counts every note and coin; the system compares with the expected drawer
   * and stores the gap (CAI-07). A gap above the threshold alerts the manager.
   */
  async close(restaurantId: string, user: AuthUser, dto: { pieces: PieceDto[]; note?: string }) {
    const counted = toPieces(dto.pieces);
    const s = await this.prisma.db.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "RegisterSession" WHERE "restaurantId" = ${restaurantId} AND "status" IN ('OPEN', 'CLOSING') FOR UPDATE`;
      if (!rows.length) throw new DomainError('REGISTER_NOT_OPEN');
      const id = rows[0].id;
      const moves = await tx.cashMovement.aggregate({ where: { sessionId: id }, _sum: { amount: true } });
      const expected = money(moves._sum.amount ?? 0);
      const countedTotal = new Decimal(totalOf(counted));
      const difference = money(countedTotal.minus(expected));
      const closed = await tx.registerSession.update({
        where: { id },
        data: { status: 'CLOSED', closedAt: new Date(), expectedTotal: expected, countedTotal, difference, closingCount: asObject(counted), note: dto.note },
      });
      if (!difference.isZero()) {
        await this.notify.create(restaurantId, {
          type: 'TILL_GAP', severity: difference.abs().gte(Number(process.env.TILL_GAP_ALERT ?? 500)) ? 'CRITICAL' : 'WARNING',
          audience: 'cash.view', refType: 'RegisterSession', refId: id, params: { difference: difference.toFixed(2), expected: expected.toFixed(2), counted: countedTotal.toFixed(2) },
        }, tx);
      }
      await this.audit.log({ action: 'cash.close', objectType: 'RegisterSession', objectId: id, reason: dto.note, details: { expected: expected.toFixed(2), counted: countedTotal.toFixed(2), difference: difference.toFixed(2), by: user.id } }, tx);
      return closed;
    });
    this.realtime.toRestaurant(restaurantId, 'register.closed', { sessionId: s.id, difference: D(s.difference).toFixed(2) });
    return this.report(s.id);
  }

  sessions() {
    return this.prisma.db.registerSession.findMany({ orderBy: { openedAt: 'desc' }, take: 60 });
  }

  /** Z report of one till session (CAI-08). */
  async report(id: string) {
    const s = await this.prisma.db.registerSession.findUnique({ where: { id } });
    if (!s) throw new DomainError('NOT_FOUND');
    const [payments, refunds, cashier] = await Promise.all([
      this.prisma.db.payment.groupBy({ by: ['method'], where: { registerSessionId: id, status: 'CONFIRMED' }, _sum: { amount: true }, _count: true }),
      this.prisma.db.refund.aggregate({ where: { registerSessionId: id }, _sum: { amount: true }, _count: true }),
      this.prisma.db.user.findUnique({ where: { id: s.cashierId }, select: { fullName: true } }),
    ]);
    return {
      ...(await this.summary(id)),
      cashier: cashier?.fullName,
      byMethod: payments.map((p) => ({ method: p.method, count: p._count, amount: D(p._sum.amount).toFixed(2) })),
      refunds: { count: refunds._count, amount: D(refunds._sum.amount).toFixed(2) },
      expected: s.expectedTotal ? D(s.expectedTotal).toFixed(2) : null,
      counted: s.countedTotal ? D(s.countedTotal).toFixed(2) : null,
      difference: s.difference ? D(s.difference).toFixed(2) : null,
      closingCount: s.closingCount,
      note: s.note,
    };
  }

  private async summary(id: string) {
    const s = await this.prisma.db.registerSession.findUniqueOrThrow({ where: { id }, include: { pieces: { orderBy: { value: 'desc' } } } });
    const byKind = await this.prisma.db.cashMovement.groupBy({ by: ['kind'], where: { sessionId: id }, _sum: { amount: true }, _count: true });
    const expected = byKind.reduce((acc, k) => acc.plus(k._sum.amount ?? 0), new Decimal(0));
    return {
      id: s.id, status: s.status, openedAt: s.openedAt, closedAt: s.closedAt, cashierId: s.cashierId,
      opening: D(s.openingTotal).toFixed(2),
      drawer: s.pieces.filter((p) => p.quantity > 0).map((p) => ({ value: p.value, quantity: p.quantity })),
      drawerTotal: s.pieces.reduce((acc, p) => acc + p.value * p.quantity, 0).toFixed(2),
      expected: money(expected).toFixed(2),
      movements: byKind.map((k) => ({ kind: k.kind, count: k._count, amount: D(k._sum.amount).toFixed(2) })),
    };
  }
}
