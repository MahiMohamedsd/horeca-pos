import { Body, Controller, Get, Headers, HttpCode, Injectable, Module, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Length, Matches, Max, MaxLength, Min } from 'class-validator';
import { setRestaurant } from '../common/context.js';
import { CurrentUser, Public, RequirePermission, RestaurantId } from '../common/decorators.js';
import type { AuthUser } from '../common/decorators.js';
import { DomainError } from '../common/errors.js';
import { PrismaService, Tx } from '../common/prisma.service.js';
import { randomToken, sha256 } from '../common/tokens.js';
import { NotifyService } from '../notify/notify.service.js';
import { RealtimeGateway } from '../realtime/realtime.gateway.js';

class PrinterDto {
  @IsString() @Length(1, 60) name: string;
  @IsIn(['KITCHEN', 'BAR', 'CASH']) station: string;
  @Matches(/^[A-Za-z0-9.-]+(:\d{2,5})?$/) address: string;
  @IsOptional() @IsBoolean() active?: boolean;
}
class ResultDto {
  @IsOptional() @IsString() @MaxLength(300) error?: string;
}
class ReprintDto {
  @IsOptional() @IsString() printerId?: string;
}
class PollDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(20) max?: number;
}

const CLAIM_TIMEOUT_MS = 30_000;
const WIDTH = 42; // 80 mm paper, font A

export interface TicketLine {
  qty: number;
  name: string;
  options?: string[];
  note?: string | null;
}

const rule = '-'.repeat(WIDTH);

/**
 * Printing through a cloud queue and a local bridge (ADR-07, IMP, AD-13).
 * Jobs are created inside the business transaction; the bridge in the restaurant claims
 * them every 2 s (outbound HTTPS only) and reports printed or failed.
 */
@Injectable()
export class PrintingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notify: NotifyService,
    private readonly realtime: RealtimeGateway,
  ) {}

  /** Kitchen tickets, one per printer, routed by the category of each line (IMP-02). */
  async queueKitchen(
    tx: Tx, restaurantId: string, actorId: string,
    head: { title: string; table?: string | null; orderNumber: number; server: string },
    lines: (TicketLine & { categoryId: string })[],
    kind: 'KITCHEN' | 'DIFF' = 'KITCHEN',
  ) {
    const categories = await tx.category.findMany({ where: { id: { in: [...new Set(lines.map((l) => l.categoryId))] } } });
    const fallback = await tx.printer.findFirst({ where: { active: true, station: 'KITCHEN' } });
    const groups = new Map<string, TicketLine[]>();
    for (const l of lines) {
      const printerId = categories.find((c) => c.id === l.categoryId)?.printerId ?? fallback?.id ?? 'none';
      groups.set(printerId, [...(groups.get(printerId) ?? []), l]);
    }
    for (const [printerId, group] of groups) {
      const body = [
        kind === 'DIFF' ? '*** ANNULATION / CANCELLED ***' : head.title,
        head.table ? `Table ${head.table}` : '',
        `Cmd #${head.orderNumber}  ${new Date().toLocaleTimeString('fr-DZ', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Algiers' })}`,
        `Serveur: ${head.server}`,
        rule,
        ...group.flatMap((l) => [
          `${kind === 'DIFF' ? '-' : ''}${l.qty} x ${l.name}`,
          ...(l.options ?? []).map((o) => `   ${o}`),
          ...(l.note ? [`   >> ${l.note}`] : []),
        ]),
        rule,
      ].filter((x) => x !== '');
      await tx.printJob.create({
        data: {
          restaurantId, printerId: printerId === 'none' ? null : printerId, kind, refType: 'Order', refId: head.title,
          content: body.join('\n'), createdById: actorId, status: printerId === 'none' ? 'FAILED' : 'QUEUED',
          error: printerId === 'none' ? 'No printer configured' : null,
        },
      });
    }
  }

  /** Customer receipt on the cash printer, with the remaining balance (PAY, AD-14). */
  async queueReceipt(tx: Tx, restaurantId: string, actorId: string, content: string[], refId: string) {
    const printer = await tx.printer.findFirst({ where: { active: true, station: 'CASH' } });
    if (!printer) return;
    await tx.printJob.create({
      data: { restaurantId, printerId: printer.id, kind: 'RECEIPT', refType: 'Payment', refId, content: content.join('\n'), createdById: actorId },
    });
  }

  printers() {
    return this.prisma.db.printer.findMany({ orderBy: { name: 'asc' } });
  }
  createPrinter(restaurantId: string, dto: PrinterDto) {
    return this.prisma.db.printer.create({ data: { restaurantId, ...dto } });
  }
  updatePrinter(id: string, dto: PrinterDto) {
    return this.prisma.db.printer.update({ where: { id }, data: dto });
  }

  jobs(status?: string) {
    const s = status && ['QUEUED', 'CLAIMED', 'PRINTED', 'FAILED'].includes(status) ? (status as 'FAILED') : undefined;
    return this.prisma.db.printJob.findMany({ where: { status: s }, orderBy: { createdAt: 'desc' }, take: 100 });
  }

  /** Reprints the same job; a copy of a printed job is marked DUPLICATA (IMP-05). */
  async reprint(id: string, printerId?: string) {
    const job = await this.prisma.db.printJob.findUnique({ where: { id } });
    if (!job) throw new DomainError('NOT_FOUND');
    const copy = job.status === 'PRINTED';
    const content = copy && !job.content.startsWith('DUPLICATA') ? `DUPLICATA\n${job.content}` : job.content;
    return this.prisma.db.printJob.update({
      where: { id },
      data: { status: 'QUEUED', content, copyNumber: copy ? job.copyNumber + 1 : job.copyNumber, printerId: printerId ?? job.printerId, error: null, claimedAt: null },
    });
  }

  /** Whether the print bridge has a token and has called in during the last two minutes (IMP-06). */
  async bridgeStatus(restaurantId: string) {
    const b = await this.prisma.base.printBridge.findUnique({ where: { restaurantId } }); // not a tenant model: filter by hand
    const online = !!b?.lastSeenAt && Date.now() - b.lastSeenAt.getTime() < 120_000;
    return { configured: !!b, online, lastSeenAt: b?.lastSeenAt ?? null };
  }

  /** New bridge token for the restaurant (shown once, replaces the old one). */
  async bridgeToken(restaurantId: string, user: AuthUser) {
    const token = 'pb_' + randomToken(24);
    await this.prisma.base.printBridge.upsert({
      where: { restaurantId },
      create: { restaurantId, tokenHash: sha256(token), createdById: user.id },
      update: { tokenHash: sha256(token), createdById: user.id, lastSeenAt: null },
    });
    return { bridgeToken: token };
  }

  // ───────────── bridge side ─────────────

  private async bridge(token: string) {
    const row = token ? await this.prisma.base.printBridge.findUnique({ where: { tokenHash: sha256(token) } }) : null;
    if (!row) throw new DomainError('UNAUTHENTICATED');
    setRestaurant(row.restaurantId);
    await this.prisma.base.printBridge.update({ where: { restaurantId: row.restaurantId }, data: { lastSeenAt: new Date() } });
    return row.restaurantId;
  }

  /** Claims up to max jobs. Jobs claimed more than 30 s ago without an answer become FAILED. */
  async poll(token: string, max = 10) {
    const restaurantId = await this.bridge(token);
    const stale = await this.prisma.base.printJob.findMany({
      where: { restaurantId, status: 'CLAIMED', claimedAt: { lt: new Date(Date.now() - CLAIM_TIMEOUT_MS) } },
    });
    for (const j of stale) await this.fail(restaurantId, j.id, 'No answer from the bridge within 30 s');
    const claimed = await this.prisma.base.$queryRaw<{ id: string }[]>`
      UPDATE "PrintJob" SET "status" = 'CLAIMED', "claimedAt" = now(), "attempts" = "attempts" + 1
      WHERE "id" IN (
        SELECT "id" FROM "PrintJob" WHERE "restaurantId" = ${restaurantId} AND "status" = 'QUEUED'
        ORDER BY "createdAt" LIMIT ${max} FOR UPDATE SKIP LOCKED)
      RETURNING "id"`;
    if (!claimed.length) return [];
    const jobs = await this.prisma.base.printJob.findMany({ where: { id: { in: claimed.map((c) => c.id) } }, orderBy: { createdAt: 'asc' } });
    const printers = await this.prisma.base.printer.findMany({ where: { restaurantId } });
    return jobs.map((j) => {
      const p = printers.find((x) => x.id === j.printerId);
      return { id: j.id, kind: j.kind, printerName: p?.name ?? '?', printerAddress: p?.address ?? '', content: j.content, copy: j.copyNumber };
    });
  }

  async done(token: string, id: string) {
    const restaurantId = await this.bridge(token);
    const r = await this.prisma.base.printJob.updateMany({ where: { id, restaurantId, status: 'CLAIMED' }, data: { status: 'PRINTED', finishedAt: new Date(), error: null } });
    if (r.count === 0) throw new DomainError('INVALID_STATE');
    return { id, status: 'PRINTED' };
  }

  async failed(token: string, id: string, error?: string) {
    const restaurantId = await this.bridge(token);
    await this.fail(restaurantId, id, error ?? 'Printer error');
    return { id, status: 'FAILED' };
  }

  async heartbeat(token: string) {
    await this.bridge(token);
    return { ok: true };
  }

  /** Failed job: kept open, manager and the waiter concerned are alerted (IMP-04, decision 14). */
  private async fail(restaurantId: string, id: string, error: string) {
    const r = await this.prisma.base.printJob.updateMany({ where: { id, restaurantId, status: 'CLAIMED' }, data: { status: 'FAILED', error, finishedAt: new Date() } });
    if (r.count === 0) return;
    const job = await this.prisma.base.printJob.findUniqueOrThrow({ where: { id } });
    await this.notify.create(restaurantId, { type: 'PRINT_FAILED', severity: 'CRITICAL', audience: 'print.reprint', refType: 'PrintJob', refId: id, params: { error } });
    this.realtime.toRestaurant(restaurantId, 'print.failed', { jobId: id, kind: job.kind });
    if (job.createdById) this.realtime.toUser(job.createdById, 'print.failed', { jobId: id });
  }
}

@Controller()
export class PrintingController {
  constructor(private readonly printing: PrintingService) {}

  @Get('printers') @RequirePermission('printers.manage')
  printers() { return this.printing.printers(); }
  @Post('printers') @RequirePermission('printers.manage')
  create(@RestaurantId() rid: string, @Body() dto: PrinterDto) { return this.printing.createPrinter(rid, dto); }
  @Patch('printers/:id') @RequirePermission('printers.manage')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: PrinterDto) { return this.printing.updatePrinter(id, dto); }
  @Get('printers/bridge') @RequirePermission('printers.manage')
  bridge(@RestaurantId() rid: string) { return this.printing.bridgeStatus(rid); }
  @Post('printers/bridge-token') @RequirePermission('printers.manage')
  token(@RestaurantId() rid: string, @CurrentUser() u: AuthUser) { return this.printing.bridgeToken(rid, u); }

  @Get('print-jobs') @RequirePermission('print.reprint')
  jobs(@Query('status') status?: string) { return this.printing.jobs(status); }
  @Post('print-jobs/:id/reprint') @HttpCode(200) @RequirePermission('print.reprint')
  reprint(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ReprintDto) { return this.printing.reprint(id, dto.printerId); }

  @Public() @Get('bridge/jobs')
  poll(@Headers('x-bridge-token') token: string, @Query() q: PollDto) { return this.printing.poll(token ?? '', q.max ?? 10); }
  @Public() @Post('bridge/jobs/:id/done') @HttpCode(200)
  done(@Headers('x-bridge-token') token: string, @Param('id', ParseUUIDPipe) id: string) { return this.printing.done(token ?? '', id); }
  @Public() @Post('bridge/jobs/:id/failed') @HttpCode(200)
  failed(@Headers('x-bridge-token') token: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ResultDto) { return this.printing.failed(token ?? '', id, dto.error); }
  @Public() @Post('bridge/heartbeat') @HttpCode(200)
  heartbeat(@Headers('x-bridge-token') token: string) { return this.printing.heartbeat(token ?? ''); }
}

@Module({ controllers: [PrintingController], providers: [PrintingService], exports: [PrintingService] })
export class PrintingModule {}
