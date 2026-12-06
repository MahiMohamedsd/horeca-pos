import { Body, Controller, Delete, Get, HttpCode, Injectable, Module, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  ArrayMinSize, IsArray, IsBoolean, IsDateString, IsInt, IsOptional, IsString, IsUUID, Length, Max, MaxLength, Min, ValidateNested,
} from 'class-validator';
import { ApprovalDto, ApprovalService } from '../common/approval.js';
import { AuditService } from '../common/audit.js';
import { lockBill, nextNumber } from '../common/db-helpers.js';
import { Audited, CurrentUser, Idempotent, RequirePermission, RestaurantId } from '../common/decorators.js';
import type { AuthUser } from '../common/decorators.js';
import { DomainError, isPrismaError } from '../common/errors.js';
import { D } from '../common/money.js';
import { PrismaService } from '../common/prisma.service.js';
import { randomToken } from '../common/tokens.js';
import { balanceOf, billView, isClosed, recalcBill } from '../ordering/bill-math.js';
import { RealtimeGateway } from '../realtime/realtime.gateway.js';

class NameDto {
  @IsString() @Length(1, 60) name: string;
  @IsOptional() @IsInt() sort?: number;
  @IsOptional() @IsBoolean() active?: boolean;
}
class RoomDto extends NameDto {
  @IsUUID() floorId: string;
}
class TableDto {
  @IsUUID() roomId: string;
  @IsString() @Length(1, 10) number: string;
  @IsOptional() @IsInt() @Min(1) @Max(50) capacity?: number;
  @IsOptional() @IsBoolean() active?: boolean;
}
class ReleaseDto extends ApprovalDto {
  @IsOptional() @IsString() @MaxLength(300) reason?: string;
}
class TransferDto {
  @IsUUID() toTableId: string;
}
class MergeDto {
  @IsUUID() fromTableId: string;
  @IsUUID() intoTableId: string;
}
class ReservationDto {
  @IsString() @Length(2, 80) customerName: string;
  @IsOptional() @IsString() @MaxLength(30) phone?: string;
  @IsInt() @Min(1) @Max(200) partySize: number;
  @IsDateString() startsAt: string;
  @IsDateString() endsAt: string;
  @IsArray() @ArrayMinSize(1) @IsUUID('all', { each: true }) tableIds: string[];
  @IsOptional() @IsUUID() wholeRoomId?: string;
  @IsOptional() @IsString() @MaxLength(300) note?: string;
}

/**
 * Floors, rooms, tables, sittings and reservations (ESP, AD-07, AD-08).
 * Each table has a permanent QR token; each sitting gets a new private QR session.
 */
@Injectable()
export class SpaceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeGateway,
    private readonly approval: ApprovalService,
    private readonly audit: AuditService,
  ) {}

  layout() {
    return this.prisma.db.floor.findMany({
      orderBy: { sort: 'asc' },
      include: { rooms: { orderBy: { sort: 'asc' }, include: { tables: { orderBy: { number: 'asc' } } } } },
    });
  }

  createFloor(restaurantId: string, dto: NameDto) {
    return this.prisma.db.floor.create({ data: { restaurantId, name: dto.name, sort: dto.sort ?? 0 } });
  }
  updateFloor(id: string, dto: NameDto) {
    return this.prisma.db.floor.update({ where: { id }, data: dto });
  }
  async createRoom(restaurantId: string, dto: RoomDto) {
    await this.prisma.db.floor.findUniqueOrThrow({ where: { id: dto.floorId } });
    return this.prisma.db.room.create({ data: { restaurantId, floorId: dto.floorId, name: dto.name, sort: dto.sort ?? 0 } });
  }
  updateRoom(id: string, dto: Partial<RoomDto>) {
    return this.prisma.db.room.update({ where: { id }, data: dto });
  }
  /** A new table gets its permanent QR token automatically (ESP-03). */
  async createTable(restaurantId: string, dto: TableDto) {
    await this.prisma.db.room.findUniqueOrThrow({ where: { id: dto.roomId } });
    return this.prisma.db.diningTable.create({
      data: { restaurantId, roomId: dto.roomId, number: dto.number, capacity: dto.capacity ?? 4, qrToken: randomToken(18) },
    });
  }
  updateTable(id: string, dto: Partial<TableDto>) {
    return this.prisma.db.diningTable.update({ where: { id }, data: dto });
  }

  /** Floor plan with the live state of each table. */
  async tables() {
    const now = new Date();
    const [tables, sessions, reservations] = await Promise.all([
      this.prisma.db.diningTable.findMany({ where: { active: true }, orderBy: { number: 'asc' } }),
      this.prisma.db.tableSession.findMany({ where: { status: 'OPEN' }, include: { bills: { where: { status: { notIn: ['CLOSED', 'CLOSED_WITH_LOSS'] } } } } }),
      this.prisma.db.reservation.findMany({
        where: { status: 'BOOKED', startsAt: { lte: new Date(now.getTime() + 3_600_000) }, endsAt: { gte: now } },
        include: { tables: true },
      }),
    ]);
    return tables.map((t) => {
      const s = sessions.find((x) => x.tableId === t.id);
      const bill = s?.bills[0];
      const reserved = reservations.find((r) => r.tables.some((rt) => rt.tableId === t.id));
      return {
        id: t.id, number: t.number, capacity: t.capacity, roomId: t.roomId,
        state: s ? 'OCCUPIED' : reserved ? 'RESERVED' : 'FREE',
        sessionId: s?.id ?? null,
        openedAt: s?.openedAt ?? null,
        bill: bill ? { id: bill.id, number: bill.number, total: bill.total.toFixed(2), balance: balanceOf(bill).toFixed(2), mode: bill.mode, status: bill.status } : null,
        reservation: reserved ? { id: reserved.id, customerName: reserved.customerName, startsAt: reserved.startsAt } : null,
      };
    });
  }

  async qrSticker(id: string) {
    const t = await this.prisma.db.diningTable.findUnique({ where: { id } });
    if (!t) throw new DomainError('NOT_FOUND');
    const base = process.env.PUBLIC_URL ?? 'https://pos.example.dz';
    return { tableId: t.id, number: t.number, url: `${base}/t/${t.qrToken}` };
  }

  /** Opens a sitting: new QR session + new bill (one OPEN sitting per table, index in DB). */
  async open(restaurantId: string, user: AuthUser, tableId: string) {
    const table = await this.prisma.db.diningTable.findUnique({ where: { id: tableId } });
    if (!table?.active) throw new DomainError('NOT_FOUND');
    try {
      const result = await this.prisma.db.$transaction(async (tx) => {
        const session = await tx.tableSession.create({
          data: { restaurantId, tableId, qrSession: randomToken(18), openedById: user.id },
        });
        const bill = await tx.bill.create({
          data: { restaurantId, number: await nextNumber(tx, restaurantId, 'bill'), channel: 'TABLE', sessionId: session.id, openedById: user.id },
        });
        return { sessionId: session.id, bill: billView({ ...bill, lines: [] }) };
      });
      this.realtime.toRestaurant(restaurantId, 'table.status', { tableId });
      return result;
    } catch (err) {
      if (isPrismaError(err, 'P2002')) throw new DomainError('INVALID_STATE', { reason: 'TABLE_ALREADY_OPEN' });
      throw err;
    }
  }

  /**
   * Releases a table (UC-06, AD-08). Balance 0: closed. Payment pending: refused.
   * Balance > 0: needs a manager (losses.decide); the bill closes with a loss = balance.
   */
  async release(restaurantId: string, user: AuthUser, tableId: string, dto: ReleaseDto) {
    const session = await this.prisma.db.tableSession.findFirst({ where: { tableId, status: 'OPEN' } });
    if (!session) throw new DomainError('INVALID_STATE', { reason: 'TABLE_NOT_OPEN' });
    const result = await this.prisma.db.$transaction(async (tx) => {
      const bills = await tx.bill.findMany({ where: { sessionId: session.id } });
      let loss = D(0);
      for (const b of bills) {
        if (isClosed(b.status)) continue;
        const bill = await lockBill(tx, restaurantId, b.id);
        const pending = await tx.payment.count({ where: { billId: bill.id, status: 'PENDING' } });
        if (pending > 0) throw new DomainError('PAYMENT_IN_PROGRESS');
        const balance = balanceOf(bill);
        if (balance.gt(0)) {
          const approvedBy = await this.approval.approve(user, 'losses.decide', dto);
          loss = loss.plus(balance);
          await tx.bill.update({ where: { id: bill.id }, data: { status: 'CLOSED_WITH_LOSS', unpaidLoss: balance, closedAt: new Date() } });
          await tx.loss.create({
            data: {
              restaurantId, status: 'CONFIRMED', origin: 'UNPAID_BILL', description: `Bill ${bill.number} released unpaid`,
              value: balance, reason: dto.reason ?? 'Released with balance', declaredById: user.id, decidedById: approvedBy, decidedAt: new Date(),
            },
          });
          await this.audit.log({ action: 'tables.release_with_loss', objectType: 'Bill', objectId: bill.id, reason: dto.reason, details: { balance: balance.toFixed(2), approvedBy } }, tx);
        } else {
          await tx.bill.update({ where: { id: bill.id }, data: { status: 'CLOSED', closedAt: new Date() } });
        }
      }
      await tx.tableSession.update({ where: { id: session.id }, data: { status: 'CLOSED', closedAt: new Date(), closedById: user.id } });
      return { tableId, state: 'FREE', loss: loss.toFixed(2) };
    });
    this.realtime.toRestaurant(restaurantId, 'table.status', { tableId });
    this.realtime.toQr(session.qrSession, 'session.closed', {});
    return result;
  }

  /** Moves the open sitting to a free table (bill, orders and payments follow). */
  async transfer(restaurantId: string, tableId: string, toTableId: string) {
    const session = await this.prisma.db.tableSession.findFirst({ where: { tableId, status: 'OPEN' } });
    if (!session) throw new DomainError('INVALID_STATE', { reason: 'TABLE_NOT_OPEN' });
    const target = await this.prisma.db.diningTable.findUnique({ where: { id: toTableId } });
    if (!target?.active) throw new DomainError('NOT_FOUND');
    try {
      await this.prisma.db.tableSession.update({ where: { id: session.id }, data: { tableId: toTableId } });
    } catch (err) {
      if (isPrismaError(err, 'P2002')) throw new DomainError('INVALID_STATE', { reason: 'TARGET_OCCUPIED' });
      throw err;
    }
    this.realtime.toRestaurant(restaurantId, 'table.status', { tableId });
    this.realtime.toRestaurant(restaurantId, 'table.status', { tableId: toTableId });
    return { from: tableId, to: toTableId };
  }

  /**
   * Merges two occupied tables (decision 9: allowed after partial payment): lines, orders and
   * payments of the source bill move to the target bill; nothing is duplicated.
   */
  async merge(restaurantId: string, user: AuthUser, dto: MergeDto) {
    if (dto.fromTableId === dto.intoTableId) throw new DomainError('INVALID_STATE');
    const [from, into] = await Promise.all([
      this.prisma.db.tableSession.findFirst({ where: { tableId: dto.fromTableId, status: 'OPEN' } }),
      this.prisma.db.tableSession.findFirst({ where: { tableId: dto.intoTableId, status: 'OPEN' } }),
    ]);
    if (!from || !into) throw new DomainError('INVALID_STATE', { reason: 'TABLE_NOT_OPEN' });
    await this.prisma.db.$transaction(async (tx) => {
      const fromBill = await tx.bill.findFirst({ where: { sessionId: from.id, status: { notIn: ['CLOSED', 'CLOSED_WITH_LOSS'] } } });
      const intoBill = await tx.bill.findFirst({ where: { sessionId: into.id, status: { notIn: ['CLOSED', 'CLOSED_WITH_LOSS'] } } });
      if (!fromBill || !intoBill) throw new DomainError('INVALID_STATE', { reason: 'NO_OPEN_BILL' });
      // Lock both bills in a fixed order (no deadlock).
      for (const id of [fromBill.id, intoBill.id].sort()) await lockBill(tx, restaurantId, id);
      const pending = await tx.payment.count({ where: { billId: { in: [fromBill.id, intoBill.id] }, status: 'PENDING' } });
      if (pending) throw new DomainError('PAYMENT_IN_PROGRESS');
      if (fromBill.promoCodeId || intoBill.promoCodeId) throw new DomainError('INVALID_STATE', { reason: 'PROMO_ON_BILL' });
      await tx.order.updateMany({ where: { billId: fromBill.id }, data: { billId: intoBill.id } });
      await tx.orderLine.updateMany({ where: { billId: fromBill.id }, data: { billId: intoBill.id } });
      await tx.payment.updateMany({ where: { billId: fromBill.id }, data: { billId: intoBill.id } });
      await tx.refund.updateMany({ where: { billId: fromBill.id }, data: { billId: intoBill.id } });
      const mode = fromBill.mode === 'AMOUNT' || intoBill.mode === 'AMOUNT' ? 'AMOUNT' : 'ITEMS';
      await tx.bill.update({
        where: { id: intoBill.id },
        data: { mode, paidAmount: D(intoBill.paidAmount).plus(fromBill.paidAmount), refunded: D(intoBill.refunded).plus(fromBill.refunded) },
      });
      await tx.bill.update({ where: { id: fromBill.id }, data: { status: 'CLOSED', subtotal: 0, total: 0, paidAmount: 0, refunded: 0, closedAt: new Date() } });
      await tx.tableSession.update({ where: { id: from.id }, data: { status: 'CLOSED', closedAt: new Date(), closedById: user.id } });
      await tx.orderEvent.create({ data: { restaurantId, billId: intoBill.id, actorId: user.id, kind: 'MERGED', detail: { fromBillId: fromBill.id } } });
      await recalcBill(tx, intoBill.id);
    });
    this.realtime.toRestaurant(restaurantId, 'table.status', { tableId: dto.fromTableId });
    this.realtime.toRestaurant(restaurantId, 'table.status', { tableId: dto.intoTableId });
    return { into: dto.intoTableId };
  }

  reservations(from?: string, to?: string) {
    return this.prisma.db.reservation.findMany({
      where: { startsAt: { gte: from ? new Date(from) : undefined, lte: to ? new Date(to) : undefined } },
      include: { tables: true },
      orderBy: { startsAt: 'asc' },
    });
  }

  /** Per table, with a 15-minute hold (decision 10); overlapping bookings are refused. */
  async reserve(restaurantId: string, user: AuthUser, dto: ReservationDto) {
    const startsAt = new Date(dto.startsAt);
    const endsAt = new Date(dto.endsAt);
    if (endsAt <= startsAt) throw new DomainError('VALIDATION_FAILED', { reason: 'END_BEFORE_START' });
    let tableIds = dto.tableIds;
    if (dto.wholeRoomId) {
      const tables = await this.prisma.db.diningTable.findMany({ where: { roomId: dto.wholeRoomId, active: true } });
      tableIds = tables.map((t) => t.id);
    }
    const tables = await this.prisma.db.diningTable.findMany({ where: { id: { in: tableIds }, active: true } });
    if (tables.length !== tableIds.length) throw new DomainError('NOT_FOUND');
    const capacity = tables.reduce((a, t) => a + t.capacity, 0);
    if (capacity < dto.partySize) throw new DomainError('INVALID_STATE', { reason: 'CAPACITY', capacity });
    const conflict = await this.prisma.db.reservation.findFirst({
      where: { status: 'BOOKED', startsAt: { lt: endsAt }, endsAt: { gt: startsAt }, tables: { some: { tableId: { in: tableIds } } } },
    });
    if (conflict) throw new DomainError('INVALID_STATE', { reason: 'RESERVATION_CONFLICT', reservationId: conflict.id });
    return this.prisma.db.reservation.create({
      data: {
        restaurantId, customerName: dto.customerName, phone: dto.phone, partySize: dto.partySize, startsAt, endsAt,
        wholeRoomId: dto.wholeRoomId, note: dto.note, createdById: user.id,
        tables: { create: tableIds.map((tableId) => ({ tableId })) },
      },
      include: { tables: true },
    });
  }

  async setReservationStatus(id: string, status: 'SEATED' | 'CANCELLED' | 'NO_SHOW') {
    const r = await this.prisma.db.reservation.updateMany({ where: { id, status: 'BOOKED' }, data: { status } });
    if (r.count === 0) throw new DomainError('INVALID_STATE');
    return { id, status };
  }
}

@Controller()
export class SpaceController {
  constructor(private readonly space: SpaceService) {}

  @Get('layout') @RequirePermission('tables.view')
  layout() { return this.space.layout(); }

  @Post('floors') @RequirePermission('space.manage')
  createFloor(@RestaurantId() rid: string, @Body() dto: NameDto) { return this.space.createFloor(rid, dto); }
  @Patch('floors/:id') @RequirePermission('space.manage')
  updateFloor(@Param('id', ParseUUIDPipe) id: string, @Body() dto: NameDto) { return this.space.updateFloor(id, dto); }
  @Post('rooms') @RequirePermission('space.manage')
  createRoom(@RestaurantId() rid: string, @Body() dto: RoomDto) { return this.space.createRoom(rid, dto); }
  @Patch('rooms/:id') @RequirePermission('space.manage')
  updateRoom(@Param('id', ParseUUIDPipe) id: string, @Body() dto: RoomDto) { return this.space.updateRoom(id, dto); }
  @Post('tables') @RequirePermission('space.manage')
  createTable(@RestaurantId() rid: string, @Body() dto: TableDto) { return this.space.createTable(rid, dto); }
  @Patch('tables/:id') @RequirePermission('space.manage')
  updateTable(@Param('id', ParseUUIDPipe) id: string, @Body() dto: TableDto) { return this.space.updateTable(id, dto); }

  @Get('tables') @RequirePermission('tables.view')
  tables() { return this.space.tables(); }
  @Get('tables/:id/qr') @RequirePermission('space.manage')
  qr(@Param('id', ParseUUIDPipe) id: string) { return this.space.qrSticker(id); }

  @Post('tables/:id/open') @Idempotent() @RequirePermission('tables.open')
  open(@RestaurantId() rid: string, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.space.open(rid, u, id); }

  @Post('tables/:id/release') @HttpCode(200) @RequirePermission('tables.release') @Audited('tables.release')
  release(@RestaurantId() rid: string, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReleaseDto) {
    return this.space.release(rid, u, id, dto);
  }
  @Post('tables/:id/transfer') @HttpCode(200) @RequirePermission('tables.transfer') @Audited('tables.transfer')
  transfer(@RestaurantId() rid: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: TransferDto) { return this.space.transfer(rid, id, dto.toTableId); }
  @Post('tables/merge') @HttpCode(200) @RequirePermission('tables.merge') @Audited('tables.merge')
  merge(@RestaurantId() rid: string, @CurrentUser() u: AuthUser, @Body() dto: MergeDto) { return this.space.merge(rid, u, dto); }

  @Get('reservations') @RequirePermission('tables.view')
  reservations(@Query('from') from?: string, @Query('to') to?: string) { return this.space.reservations(from, to); }
  @Post('reservations') @RequirePermission('reservations.manage')
  reserve(@RestaurantId() rid: string, @CurrentUser() u: AuthUser, @Body() dto: ReservationDto) { return this.space.reserve(rid, u, dto); }
  @Post('reservations/:id/seat') @HttpCode(200) @RequirePermission('reservations.manage')
  seat(@Param('id', ParseUUIDPipe) id: string) { return this.space.setReservationStatus(id, 'SEATED'); }
  @Post('reservations/:id/no-show') @HttpCode(200) @RequirePermission('reservations.manage')
  noShow(@Param('id', ParseUUIDPipe) id: string) { return this.space.setReservationStatus(id, 'NO_SHOW'); }
  @Delete('reservations/:id') @RequirePermission('reservations.manage')
  cancel(@Param('id', ParseUUIDPipe) id: string) { return this.space.setReservationStatus(id, 'CANCELLED'); }
}

@Module({ controllers: [SpaceController], providers: [SpaceService], exports: [SpaceService] })
export class SpaceModule {}
