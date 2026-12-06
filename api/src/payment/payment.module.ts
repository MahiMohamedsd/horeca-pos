import { Body, Controller, Get, Header, HttpCode, Module, Param, ParseUUIDPipe, Post, Query, Req, Res } from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize, IsArray, IsIn, IsInt, IsNumberString, IsOptional, IsString, IsUrl, IsUUID, Length, MaxLength, Min, ValidateNested,
} from 'class-validator';
import { randomUUID } from 'node:crypto';
import { ApprovalDto } from '../common/approval.js';
import { setRestaurant } from '../common/context.js';
import {
  Audited, CurrentUser, Idempotent, IdempotencyKey, Public, RequirePermission, RestaurantId, SkipLicence,
} from '../common/decorators.js';
import type { AuthUser } from '../common/decorators.js';
import { DomainError } from '../common/errors.js';
import { LicenceGuard } from '../common/guards.js';
import { D } from '../common/money.js';
import { PrismaService } from '../common/prisma.service.js';
import { balanceOf, billView } from '../ordering/bill-math.js';
import { PrintingModule } from '../printing/printing.module.js';
import { PieceDto } from './change.js';
import { PaymentService } from './payment.service.js';
import { PAYMENT_PROVIDER, SimulatorProvider } from './provider.js';
import { RegisterService } from './register.service.js';

// ───────────── request shapes ─────────────

class LineUnitsDto {
  @IsUUID() lineId: string;
  @IsInt() @Min(1) units: number;
}
class SelectionDto {
  @IsIn(['ITEMS', 'AMOUNT']) mode: 'ITEMS' | 'AMOUNT';
  @IsOptional() @IsArray() @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => LineUnitsDto) lines?: LineUnitsDto[];
  @IsOptional() @IsNumberString() amount?: string;
}
class DirectPaymentDto extends SelectionDto {
  @IsIn(['CARD_TPE', 'PARTNER']) method: 'CARD_TPE' | 'PARTNER';
}
class CashPreviewDto extends SelectionDto {
  @IsArray() @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => PieceDto) received: PieceDto[];
}
class CashConfirmDto {
  @IsUUID() previewId: string;
}
class InterventionDto extends ApprovalDto {
  @IsUUID() previewId: string;
  @IsIn(['CUSTOMER_EXACT', 'OUTSIDE_CHANGE', 'CANCEL']) resolution: 'CUSTOMER_EXACT' | 'OUTSIDE_CHANGE' | 'CANCEL';
  @IsString() @Length(3, 200) reason: string;
}
class PromoDto {
  @IsString() @Length(2, 40) code: string;
}
class RefundDto extends ApprovalDto {
  @IsNumberString() amount: string;
  @IsString() @Length(3, 200) reason: string;
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => LineUnitsDto) lines?: LineUnitsDto[];
}
class PiecesDto {
  @IsArray() @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => PieceDto) pieces: PieceDto[];
}
class CloseDto extends PiecesDto {
  @IsOptional() @IsString() @MaxLength(300) note?: string;
}
class MovementDto extends ApprovalDto {
  @IsIn(['CASH_IN', 'CASH_OUT']) kind: 'CASH_IN' | 'CASH_OUT';
  @IsArray() @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => PieceDto) pieces: PieceDto[];
  @IsString() @Length(3, 200) reason: string;
}
class QrPayDto extends SelectionDto {
  @IsString() @Length(10, 60) session: string;
  @IsOptional() @IsUrl({ require_tld: false }) returnUrl?: string;
}

// ───────────── staff routes ─────────────

@Controller()
export class PaymentController {
  constructor(private readonly payments: PaymentService) {}

  @Post('bills/:id/payments') @Idempotent() @RequirePermission('payments.card') @Audited('payments.direct')
  direct(@RestaurantId() rid: string, @CurrentUser() u: AuthUser, @IdempotencyKey() key: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DirectPaymentDto) {
    return this.payments.payDirect(rid, u, id, key, dto);
  }

  @Post('bills/:id/payments/cash/preview') @HttpCode(200) @RequirePermission('payments.cash')
  preview(@RestaurantId() rid: string, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CashPreviewDto) {
    return this.payments.cashPreview(rid, u, id, dto);
  }

  @Post('bills/:id/payments/cash/confirm') @Idempotent() @RequirePermission('payments.cash')
  confirm(@RestaurantId() rid: string, @CurrentUser() u: AuthUser, @IdempotencyKey() key: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CashConfirmDto) {
    return this.payments.cashConfirm(rid, u, id, key, dto.previewId);
  }

  @Post('bills/:id/payments/cash/intervention') @HttpCode(200) @Idempotent() @RequirePermission('payments.cash')
  intervene(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: InterventionDto) {
    return this.payments.intervene(u, id, dto);
  }

  @Post('bills/:id/promo') @HttpCode(200) @Idempotent() @RequirePermission('promo.apply')
  promo(@RestaurantId() rid: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PromoDto) {
    return this.payments.applyPromo(rid, id, dto.code);
  }

  @Get('payments/:id') @RequirePermission('bills.view')
  payment(@Param('id', ParseUUIDPipe) id: string) {
    return this.payments.paymentView(id);
  }

  @Post('payments/:id/refunds') @Idempotent() @RequirePermission('payments.cash')
  refund(@RestaurantId() rid: string, @CurrentUser() u: AuthUser, @IdempotencyKey() key: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RefundDto) {
    return this.payments.refund(rid, u, id, key, dto);
  }
}

@Controller('register')
export class RegisterController {
  constructor(private readonly register: RegisterService) {}

  @Get('current') @RequirePermission('cash.view')
  current() { return this.register.current(); }

  @Get('suggest') @RequirePermission('cash.view')
  suggest(@Query('amount') amount: string) { return this.register.suggest(Number(amount)); }

  @Get('sessions') @RequirePermission('cash.view')
  sessions() { return this.register.sessions(); }

  @Get('sessions/:id/report') @RequirePermission('cash.view')
  report(@Param('id', ParseUUIDPipe) id: string) { return this.register.report(id); }

  @Post('open') @Idempotent() @RequirePermission('cash.open')
  open(@RestaurantId() rid: string, @CurrentUser() u: AuthUser, @Body() dto: PiecesDto) { return this.register.open(rid, u, dto.pieces); }

  @Post('movements') @Idempotent() @RequirePermission('cash.movement')
  movement(@RestaurantId() rid: string, @CurrentUser() u: AuthUser, @Body() dto: MovementDto) { return this.register.movement(rid, u, dto); }

  @Post('close/start') @HttpCode(200) @Idempotent() @RequirePermission('cash.close')
  startClose(@RestaurantId() rid: string) { return this.register.startClose(rid); }

  @Post('close') @HttpCode(200) @Idempotent() @RequirePermission('cash.close')
  close(@RestaurantId() rid: string, @CurrentUser() u: AuthUser, @Body() dto: CloseDto) { return this.register.close(rid, u, dto); }
}

// ───────────── public: QR portal, webhook, simulator ─────────────

/**
 * Customer QR page (QRP-01..04). No account: the permanent table token finds the table, and only
 * the CURRENT sitting is shown. The private session id returned here must be sent back to pay,
 * so a photo of the sticker taken yesterday shows nothing and pays nothing.
 */
@Controller('qr')
export class QrController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly payments: PaymentService,
    private readonly licence: LicenceGuard,
  ) {}

  private async sitting(tableToken: string) {
    const table = await this.prisma.base.diningTable.findUnique({ where: { qrToken: tableToken } });
    if (!table || !table.active) throw new DomainError('NOT_FOUND');
    setRestaurant(table.restaurantId);
    const session = await this.prisma.db.tableSession.findFirst({
      where: { tableId: table.id, status: 'OPEN' },
      include: { bills: { where: { status: { notIn: ['CLOSED', 'CLOSED_WITH_LOSS'] } }, include: { lines: { orderBy: { createdAt: 'asc' } } } } },
    });
    const restaurant = await this.prisma.base.restaurant.findUniqueOrThrow({ where: { id: table.restaurantId } });
    return { table, session, restaurant };
  }

  @Get(':tableToken') @Public()
  async view(@Param('tableToken') token: string) {
    const { table, session, restaurant } = await this.sitting(token);
    const state = await this.licence.state(table.restaurantId);
    if (!session || !session.bills[0]) return { restaurant: restaurant.name, table: table.number, open: false };
    const bill = session.bills[0];
    return {
      restaurant: restaurant.name, table: table.number, open: true, session: session.qrSession,
      onlinePayment: state.writable && state.features.has('QR_PAY'),
      bill: billView(bill),
    };
  }

  @Post(':tableToken/pay') @Public() @Idempotent()
  async pay(@Param('tableToken') token: string, @IdempotencyKey() key: string, @Body() dto: QrPayDto) {
    const { table, session } = await this.sitting(token);
    if (!session || session.qrSession !== dto.session || !session.bills[0]) throw new DomainError('NOT_FOUND', { reason: 'SITTING_CLOSED' });
    const state = await this.licence.state(table.restaurantId);
    if (!state.writable) throw new DomainError('LICENCE_INACTIVE');
    if (!state.features.has('QR_PAY')) throw new DomainError('FEATURE_NOT_SUBSCRIBED', { feature: 'QR_PAY' });
    const base = process.env.PUBLIC_URL ?? 'http://localhost:3000';
    return this.payments.startOnline(table.restaurantId, session.bills[0].id, key || randomUUID(), dto, dto.returnUrl ?? `${base}/t/${token}`);
  }

  /** Status and receipt of one online payment (QRP-03); the sitting's session id proves it is the payer's table. */
  @Get('payments/:id') @Public()
  async status(@Param('id', ParseUUIDPipe) id: string, @Query('session') sessionId: string) {
    const p = await this.prisma.base.payment.findUnique({ where: { id }, include: { bill: { include: { session: true } } } });
    if (!p || !p.bill.session || p.bill.session.qrSession !== sessionId) throw new DomainError('NOT_FOUND');
    const restaurant = await this.prisma.base.restaurant.findUniqueOrThrow({ where: { id: p.restaurantId } });
    return {
      id: p.id, number: p.number, status: p.status, amount: D(p.amount).toFixed(2), at: p.confirmedAt ?? p.createdAt,
      restaurant: restaurant.name, billNumber: p.bill.number, balance: balanceOf(p.bill).toFixed(2),
    };
  }
}

@Controller()
export class WebhookController {
  constructor(private readonly payments: PaymentService) {}

  /** Provider confirmation. Signature checked on the raw body; idempotent by event id. */
  @Post('webhooks/payment/:provider') @Public() @SkipLicence() @HttpCode(200)
  webhook(@Param('provider') provider: string, @Req() req: RawBodyRequest<Request>) {
    const raw = req.rawBody?.toString('utf8') ?? JSON.stringify(req.body ?? {});
    return this.payments.webhook(provider, raw, req.headers['x-signature'] as string | undefined);
  }
}

/** Fake checkout page of the simulator provider (until DEC-05). Disabled with PAYMENT_PROVIDER≠simulator. */
@Controller('simulator')
export class SimulatorController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly payments: PaymentService,
    private readonly sim: SimulatorProvider,
  ) {}

  @Get('checkout/:ref') @Public() @Header('Content-Type', 'text/html; charset=utf-8')
  async page(@Param('ref') ref: string, @Query('return') back?: string) {
    const p = await this.prisma.base.payment.findUnique({ where: { providerRef: ref } });
    if (!p) throw new DomainError('NOT_FOUND');
    const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
    return `<!doctype html><html><head><meta name="viewport" content="width=device-width"><title>Payment simulator</title></head>
<body style="font-family:sans-serif;max-width:420px;margin:40px auto;text-align:center">
<h2>Payment simulator</h2><p>Amount: <b>${esc(D(p.amount).toFixed(2))} DA</b></p><p>Status: ${esc(p.status)}</p>
<form method="post" action="${esc(ref)}/complete?outcome=SUCCEEDED&amp;return=${esc(encodeURIComponent(back ?? ''))}"><button style="padding:12px 24px">Pay</button></form><br>
<form method="post" action="${esc(ref)}/complete?outcome=FAILED&amp;return=${esc(encodeURIComponent(back ?? ''))}"><button style="padding:12px 24px">Decline</button></form>
</body></html>`;
  }

  /** Sends the signed webhook like a real provider would, then returns the customer to the restaurant page. */
  @Post('checkout/:ref/complete') @Public() @SkipLicence() @HttpCode(200)
  async complete(@Param('ref') ref: string, @Query('outcome') outcome: string, @Res({ passthrough: true }) res: Response, @Query('return') back?: string) {
    const p = await this.prisma.base.payment.findUnique({ where: { providerRef: ref } });
    if (!p) throw new DomainError('NOT_FOUND');
    const body = JSON.stringify({ eventId: randomUUID(), providerRef: ref, outcome: outcome === 'FAILED' ? 'FAILED' : 'SUCCEEDED', amount: D(p.amount).toFixed(2) });
    const result = await this.payments.webhook('simulator', body, this.sim.sign(body));
    const base = process.env.PUBLIC_URL ?? 'http://localhost:3000';
    // Only back to our own site (no open redirect).
    if (back && (back.startsWith(base) || back.startsWith('/'))) {
      res.redirect(303, back);
      return;
    }
    return result;
  }
}

const simulatorOn = (process.env.PAYMENT_PROVIDER ?? 'simulator') === 'simulator';

@Module({
  imports: [PrintingModule],
  controllers: [PaymentController, RegisterController, QrController, WebhookController, ...(simulatorOn ? [SimulatorController] : [])],
  providers: [PaymentService, RegisterService, SimulatorProvider, { provide: PAYMENT_PROVIDER, useExisting: SimulatorProvider }],
  exports: [PaymentService, RegisterService],
})
export class PaymentModule {}

