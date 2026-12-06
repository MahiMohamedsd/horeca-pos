import { Body, Controller, Get, HttpCode, Injectable, Module, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  IsBoolean, IsDateString, IsIn, IsInt, IsNumberString, IsOptional, IsString, Length, MaxLength, Min,
} from 'class-validator';
import { Audited, CurrentUser, Idempotent, RequirePermission, RestaurantId } from '../common/decorators.js';
import type { AuthUser } from '../common/decorators.js';
import { DomainError } from '../common/errors.js';
import { PermissionGuard } from '../common/guards.js';
import { D } from '../common/money.js';
import { PrismaService } from '../common/prisma.service.js';

class PartnerDto {
  @IsString() @Length(2, 60) name: string;
  @IsString() @Length(2, 20) code: string;
  @IsIn(['PERCENT', 'AMOUNT']) commissionKind: 'PERCENT' | 'AMOUNT';
  @IsNumberString() commissionValue: string;
  @IsOptional() @IsBoolean() active?: boolean;
}
class PayoutDto {
  @IsString() partnerId: string;
  @IsDateString() receivedOn: string;
  @IsNumberString() amount: string;
  @IsDateString() periodFrom: string;
  @IsDateString() periodTo: string;
  @IsOptional() @IsString() @MaxLength(60) reference?: string;
  @IsOptional() @IsString() @MaxLength(300) note?: string;
}
const EXPENSE_CATEGORIES = ['SALARY', 'RENT', 'ENERGY', 'PACKAGING', 'MAINTENANCE', 'OTHER'];
class ExpenseDto {
  @IsDateString() spentOn: string;
  @IsIn(EXPENSE_CATEGORIES) category: string;
  @IsNumberString() amount: string;
  @IsOptional() @IsString() @MaxLength(300) description?: string;
  @IsOptional() @IsString() @MaxLength(60) reference?: string;
}
class VoidDto {
  @IsString() @Length(3, 200) reason: string;
}
class PromoCodeDto {
  @IsString() @Length(2, 40) code: string;
  @IsIn(['PERCENT', 'AMOUNT']) kind: 'PERCENT' | 'AMOUNT';
  @IsNumberString() value: string;
  @IsOptional() @IsDateString() startsOn?: string;
  @IsOptional() @IsDateString() endsOn?: string;
  @IsOptional() @IsNumberString() minAmount?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) maxUses?: number;
  @IsOptional() @IsBoolean() active?: boolean;
}

const day = (s?: string) => (s ? new Date(`${s.slice(0, 10)}T00:00:00Z`) : undefined);

/** Platforms, payouts, expenses and promo codes (PLT, FIN, PRO). */
@Injectable()
export class BackOfficeService {
  constructor(private readonly prisma: PrismaService, private readonly perms: PermissionGuard) {}

  partners() { return this.prisma.db.partner.findMany({ orderBy: { name: 'asc' } }); }
  createPartner(restaurantId: string, dto: PartnerDto) {
    return this.prisma.db.partner.create({ data: { restaurantId, ...dto, code: dto.code.toUpperCase() } });
  }
  updatePartner(id: string, dto: PartnerDto) {
    return this.prisma.db.partner.update({ where: { id }, data: { ...dto, code: dto.code.toUpperCase() } });
  }

  payouts(partnerId?: string) {
    return this.prisma.db.partnerPayout.findMany({ where: { partnerId }, orderBy: { receivedOn: 'desc' }, take: 200 });
  }
  async createPayout(restaurantId: string, user: AuthUser, dto: PayoutDto) {
    await this.prisma.db.partner.findUniqueOrThrow({ where: { id: dto.partnerId } });
    if (D(dto.amount).lte(0) || dto.periodFrom > dto.periodTo) throw new DomainError('VALIDATION_FAILED');
    return this.prisma.db.partnerPayout.create({
      data: {
        restaurantId, partnerId: dto.partnerId, receivedOn: day(dto.receivedOn)!, amount: dto.amount, periodFrom: day(dto.periodFrom)!, periodTo: day(dto.periodTo)!,
        reference: dto.reference, note: dto.note, createdById: user.id,
      },
    });
  }

  expenses(from?: string, to?: string) {
    return this.prisma.db.expense.findMany({ where: { spentOn: { gte: day(from), lte: day(to) } }, orderBy: { spentOn: 'desc' }, take: 500 });
  }
  createExpense(restaurantId: string, user: AuthUser, dto: ExpenseDto) {
    if (D(dto.amount).lte(0)) throw new DomainError('VALIDATION_FAILED', { reason: 'AMOUNT' });
    return this.prisma.db.expense.create({ data: { restaurantId, ...dto, spentOn: day(dto.spentOn)!, createdById: user.id } });
  }
  /** Expenses are never deleted: they are voided with a reason (kept for the audit). */
  async voidExpense(user: AuthUser, id: string, reason: string) {
    const e = await this.prisma.db.expense.findUnique({ where: { id } });
    if (!e) throw new DomainError('NOT_FOUND');
    if (e.voidedAt) throw new DomainError('INVALID_STATE', { reason: 'ALREADY_VOIDED' });
    return this.prisma.db.expense.update({ where: { id }, data: { voidedAt: new Date(), voidedById: user.id, voidReason: reason } });
  }

  promoCodes() { return this.prisma.db.promoCode.findMany({ orderBy: { code: 'asc' } }); }
  createPromo(restaurantId: string, dto: PromoCodeDto) {
    if (dto.kind === 'PERCENT' && (D(dto.value).lte(0) || D(dto.value).gt(100))) throw new DomainError('VALIDATION_FAILED', { reason: 'PERCENT' });
    return this.prisma.db.promoCode.create({ data: { restaurantId, ...this.promoData(dto) } });
  }
  updatePromo(id: string, dto: PromoCodeDto) {
    return this.prisma.db.promoCode.update({ where: { id }, data: this.promoData(dto) });
  }
  private promoData(dto: PromoCodeDto) {
    return { ...dto, code: dto.code.trim().toUpperCase(), startsOn: day(dto.startsOn) ?? null, endsOn: day(dto.endsOn) ?? null, minAmount: dto.minAmount ?? null, maxUses: dto.maxUses ?? null };
  }

  /** Notifications this account may see: their audience is a permission the account has. */
  async notifications(user: AuthUser, unreadOnly: boolean) {
    if (!user.restaurantId) return [];
    const rows = await this.prisma.db.notification.findMany({
      where: { createdAt: { gte: new Date(Date.now() - 30 * 86_400_000) } },
      include: { reads: { where: { userId: user.id } } },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    const allowed = new Map<string, boolean>();
    const out = [];
    for (const r of rows) {
      if (!allowed.has(r.audience)) allowed.set(r.audience, await this.perms.has(user.id, r.audience as never));
      if (!allowed.get(r.audience)) continue;
      const read = r.reads.length > 0;
      if (unreadOnly && read) continue;
      out.push({ id: r.id, type: r.type, severity: r.severity, params: r.params, refType: r.refType, refId: r.refId, at: r.createdAt, read });
    }
    return out;
  }
  async markRead(user: AuthUser, id: string) {
    const n = await this.prisma.db.notification.findUnique({ where: { id } });
    if (!n) throw new DomainError('NOT_FOUND');
    await this.prisma.db.notificationRead.upsert({
      where: { notificationId_userId: { notificationId: id, userId: user.id } },
      create: { notificationId: id, userId: user.id },
      update: {},
    });
    return { ok: true };
  }

  /** Sensitive actions log (SEC-05): refunds, cancellations, overrides, interventions, permission changes… */
  async audit(q: { from?: string; to?: string; action?: string; actorId?: string; cursor?: string }) {
    const rows = await this.prisma.db.auditEvent.findMany({
      where: {
        at: { gte: day(q.from), lt: q.to ? new Date(day(q.to)!.getTime() + 86_400_000) : undefined },
        action: q.action ? { startsWith: q.action } : undefined,
        actorId: q.actorId,
      },
      orderBy: [{ at: 'desc' }, { id: 'desc' }],
      take: 101,
      ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
    });
    const users = await this.prisma.db.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.actorId).filter(Boolean) as string[])] } }, select: { id: true, fullName: true } });
    return {
      items: rows.slice(0, 100).map((r) => ({ ...r, actor: users.find((u) => u.id === r.actorId)?.fullName ?? null })),
      nextCursor: rows.length > 100 ? rows[99].id : null,
    };
  }
}

@Controller()
export class BackOfficeController {
  constructor(private readonly svc: BackOfficeService) {}

  @Get('partners') @RequirePermission('orders.create')
  partners() { return this.svc.partners(); }
  @Post('partners') @Idempotent() @RequirePermission('finance.manage')
  createPartner(@RestaurantId() rid: string, @Body() dto: PartnerDto) { return this.svc.createPartner(rid, dto); }
  @Patch('partners/:id') @RequirePermission('finance.manage')
  updatePartner(@Param('id', ParseUUIDPipe) id: string, @Body() dto: PartnerDto) { return this.svc.updatePartner(id, dto); }

  @Get('partner-payouts') @RequirePermission('finance.manage')
  payouts(@Query('partnerId') partnerId?: string) { return this.svc.payouts(partnerId); }
  @Post('partner-payouts') @Idempotent() @RequirePermission('finance.manage') @Audited('finance.payout')
  createPayout(@RestaurantId() rid: string, @CurrentUser() u: AuthUser, @Body() dto: PayoutDto) { return this.svc.createPayout(rid, u, dto); }

  @Get('expenses') @RequirePermission('finance.manage')
  expenses(@Query('from') from?: string, @Query('to') to?: string) { return this.svc.expenses(from, to); }
  @Post('expenses') @Idempotent() @RequirePermission('finance.manage')
  createExpense(@RestaurantId() rid: string, @CurrentUser() u: AuthUser, @Body() dto: ExpenseDto) { return this.svc.createExpense(rid, u, dto); }
  @Post('expenses/:id/void') @HttpCode(200) @Idempotent() @RequirePermission('finance.manage') @Audited('finance.expense_void')
  voidExpense(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: VoidDto) { return this.svc.voidExpense(u, id, dto.reason); }

  @Get('promo-codes') @RequirePermission('promo.manage')
  promoCodes() { return this.svc.promoCodes(); }
  @Post('promo-codes') @Idempotent() @RequirePermission('promo.manage')
  createPromo(@RestaurantId() rid: string, @Body() dto: PromoCodeDto) { return this.svc.createPromo(rid, dto); }
  @Patch('promo-codes/:id') @RequirePermission('promo.manage')
  updatePromo(@Param('id', ParseUUIDPipe) id: string, @Body() dto: PromoCodeDto) { return this.svc.updatePromo(id, dto); }

  @Get('notifications')
  notifications(@CurrentUser() u: AuthUser, @Query('unread') unread?: string) { return this.svc.notifications(u, unread === 'true'); }
  @Post('notifications/:id/read') @HttpCode(200)
  read(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.markRead(u, id); }

  @Get('audit') @RequirePermission('audit.view')
  audit(@Query('from') from?: string, @Query('to') to?: string, @Query('action') action?: string, @Query('actorId') actorId?: string, @Query('cursor') cursor?: string) {
    return this.svc.audit({ from, to, action, actorId, cursor });
  }
}

@Module({ controllers: [BackOfficeController], providers: [BackOfficeService] })
export class BackOfficeModule {}
