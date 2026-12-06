import { Body, Controller, Get, HttpCode, Injectable, Module, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  IsDateString, IsIn, IsInt, IsNumberString, IsOptional, IsString, Length, Matches, Max, MaxLength, Min, ValidateNested,
} from 'class-validator';
import { createDefaultPresets } from '../access/access.module.js';
import { hashSecret } from '../auth/auth.service.js';
import { AuditService } from '../common/audit.js';
import { Audited, CurrentUser, RequirePermission, RestaurantId, SkipLicence } from '../common/decorators.js';
import type { AuthUser } from '../common/decorators.js';
import { DomainError } from '../common/errors.js';
import { AccessCache, LicenceGuard } from '../common/guards.js';
import { FEATURES, PLATFORM_PERMISSIONS } from '../common/permissions.js';
import { PrismaService } from '../common/prisma.service.js';
import { activationCode, sha256 } from '../common/tokens.js';

class ManagerDto {
  @Matches(/^[a-z0-9._-]{3,40}$/) username: string;
  @IsString() @Length(2, 80) fullName: string;
  @IsString() @Length(8, 200) password: string;
}

class CreateRestaurantDto {
  @IsString() @Length(2, 120) name: string;
  @IsOptional() @IsString() @MaxLength(250) address?: string;
  @IsOptional() @IsString() @MaxLength(30) phone?: string;
  @ValidateNested() @Type(() => ManagerDto) manager: ManagerDto;
}

class UpdateRestaurantDto {
  @IsOptional() @IsString() @Length(2, 120) name?: string;
  @IsOptional() @IsString() @MaxLength(250) address?: string;
  @IsOptional() @IsString() @MaxLength(30) phone?: string;
  @IsOptional() @Matches(/^\d{2}:\d{2}$/) dayCutoff?: string;
}

class ReasonDto {
  @IsString() @Length(3, 300) reason: string;
}

class CodeRequestDto {
  @IsOptional() @IsInt() @Min(1) @Max(36) validMonths?: number;
  @IsOptional() @IsInt() @Min(1) @Max(90) expiresInDays?: number;
}

class SubscriptionDto {
  @IsDateString() startsOn: string;
  @IsDateString() endsOn: string;
  @IsOptional() @IsNumberString() price?: string;
  @IsOptional() @IsIn(['ACTIVE', 'SUSPENDED', 'CANCELLED']) status?: 'ACTIVE' | 'SUSPENDED' | 'CANCELLED';
}

class ActivateDto {
  @Matches(/^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/) code: string;
}

class TeamMemberDto extends ManagerDto {}

const MAX_CODE_ATTEMPTS = 5;

/**
 * Evolvit IT console (AD-03/04/05): restaurants, status, activation codes, paid options.
 * Evolvit staff never see money details of a restaurant (decision 7).
 */
@Injectable()
export class PlatformService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: AccessCache,
    private readonly audit: AuditService,
    private readonly licence: LicenceGuard,
  ) {}

  async createRestaurant(dto: CreateRestaurantDto) {
    const db = this.prisma.base;
    return db.$transaction(async (tx) => {
      const r = await tx.restaurant.create({ data: { name: dto.name, address: dto.address, phone: dto.phone } });
      const presets = await createDefaultPresets(tx as never, r.id);
      const manager = await tx.user.create({
        data: {
          restaurantId: r.id,
          username: dto.manager.username,
          fullName: dto.manager.fullName,
          passwordHash: await hashSecret(dto.manager.password),
          presetId: presets.Manager,
        },
      });
      const codes = await tx.presetPermission.findMany({ where: { presetId: presets.Manager } });
      await tx.userPermission.createMany({
        data: codes.map((c) => ({ userId: manager.id, permissionCode: c.permissionCode, restaurantId: r.id })),
      });
      return { id: r.id, name: r.name, managerId: manager.id };
    });
  }

  async list(status?: string, q?: string) {
    const rows = await this.prisma.base.restaurant.findMany({
      where: {
        status: status === 'ACTIVE' || status === 'SUSPENDED' ? status : undefined,
        name: q ? { contains: q, mode: 'insensitive' } : undefined,
      },
      orderBy: { name: 'asc' },
      include: { licences: { where: { status: 'ACTIVE' } } },
    });
    return rows.map((r) => ({
      id: r.id, name: r.name, status: r.status, phone: r.phone,
      licenceValidUntil: r.licences[0]?.validUntil ?? null,
    }));
  }

  async sheet(id: string) {
    const db = this.prisma.base;
    const r = await db.restaurant.findUnique({ where: { id } });
    if (!r) throw new DomainError('NOT_FOUND');
    const [licences, subs, users, failedPrints, lastAudit, codes] = await Promise.all([
      db.licence.findMany({ where: { restaurantId: id }, orderBy: { activatedAt: 'desc' } }),
      db.subscription.findMany({ where: { restaurantId: id } }),
      db.user.count({ where: { restaurantId: id, active: true } }),
      db.printJob.count({ where: { restaurantId: id, status: 'FAILED' } }),
      db.auditEvent.findFirst({ where: { restaurantId: id }, orderBy: { at: 'desc' } }),
      db.activationCode.findMany({ where: { restaurantId: id }, orderBy: { createdAt: 'desc' }, select: { id: true, status: true, validMonths: true, expiresAt: true, usedAt: true, createdAt: true } }),
    ]);
    return { restaurant: r, licences, subscriptions: subs, activeUsers: users, incidents: { failedPrints }, lastActivityAt: lastAudit?.at ?? null, codes };
  }

  async update(id: string, dto: UpdateRestaurantDto) {
    await this.prisma.base.restaurant.update({ where: { id }, data: dto });
    return { id };
  }

  async setStatus(id: string, status: 'ACTIVE' | 'SUSPENDED') {
    await this.prisma.base.restaurant.update({ where: { id }, data: { status } });
    this.cache.licences.delete(id);
    return { id, status };
  }

  /** The code is returned once and only its hash is kept. */
  async newCode(restaurantId: string, actor: AuthUser, dto: CodeRequestDto) {
    const r = await this.prisma.base.restaurant.findUnique({ where: { id: restaurantId } });
    if (!r) throw new DomainError('NOT_FOUND');
    const code = activationCode();
    const row = await this.prisma.base.activationCode.create({
      data: {
        restaurantId,
        codeHash: sha256(code),
        validMonths: dto.validMonths ?? 12,
        expiresAt: new Date(Date.now() + (dto.expiresInDays ?? 30) * 86_400_000),
        createdById: actor.id,
      },
    });
    return { id: row.id, code, validMonths: row.validMonths, expiresAt: row.expiresAt };
  }

  async revokeCode(id: string) {
    const r = await this.prisma.base.activationCode.updateMany({ where: { id, status: 'NEW' }, data: { status: 'REVOKED' } });
    if (r.count === 0) throw new DomainError('INVALID_STATE');
    return { id, status: 'REVOKED' };
  }

  async setSubscription(restaurantId: string, feature: string, dto: SubscriptionDto) {
    if (!(feature in FEATURES)) throw new DomainError('NOT_FOUND', { feature });
    const data = {
      startsOn: new Date(dto.startsOn), endsOn: new Date(dto.endsOn),
      price: dto.price ?? '0', status: dto.status ?? 'ACTIVE',
    };
    const s = await this.prisma.base.subscription.upsert({
      where: { restaurantId_featureCode: { restaurantId, featureCode: feature } },
      create: { restaurantId, featureCode: feature, ...data },
      update: data,
    });
    this.cache.licences.delete(restaurantId);
    return s;
  }

  team() {
    return this.prisma.base.user.findMany({ where: { restaurantId: null }, select: { id: true, username: true, fullName: true, active: true } });
  }

  async addTeamMember(dto: TeamMemberDto) {
    const u = await this.prisma.base.user.create({
      data: { restaurantId: null, username: dto.username, fullName: dto.fullName, passwordHash: await hashSecret(dto.password) },
    });
    await this.prisma.base.userPermission.createMany({ data: PLATFORM_PERMISSIONS.map((permissionCode) => ({ userId: u.id, permissionCode })) });
    return { id: u.id };
  }

  /**
   * Manager enters the code (UC-01, AD-04, AT-15/17/18). Consumed atomically: two
   * simultaneous activations with the same code, only one wins. 5 wrong tries per hour lock it.
   */
  async activate(restaurantId: string, actor: AuthUser, code: string) {
    const db = this.prisma.base;
    const since = new Date(Date.now() - 3_600_000);
    const failures = await db.auditEvent.count({ where: { restaurantId, action: 'licence.activate', outcome: 'REFUSED', at: { gte: since } } });
    if (failures >= MAX_CODE_ATTEMPTS) throw new DomainError('CODE_LOCKED');
    const hash = sha256(code);
    const result = await db.$transaction(async (tx) => {
      const consumed = await tx.activationCode.updateMany({
        where: { codeHash: hash, restaurantId, status: 'NEW', expiresAt: { gt: new Date() } },
        data: { status: 'USED', usedAt: new Date(), usedById: actor.id, attempts: { increment: 1 } },
      });
      if (consumed.count === 0) return null;
      const row = await tx.activationCode.findUniqueOrThrow({ where: { codeHash: hash } });
      const current = await tx.licence.findFirst({ where: { restaurantId, status: 'ACTIVE' } });
      const from = current && current.validUntil > new Date() ? current.validUntil : new Date();
      const validUntil = new Date(from);
      validUntil.setMonth(validUntil.getMonth() + row.validMonths);
      if (current) await tx.licence.update({ where: { id: current.id }, data: { status: 'EXPIRED' } });
      return tx.licence.create({ data: { restaurantId, validUntil, codeId: row.id } });
    });
    if (!result) {
      await this.audit.log({ action: 'licence.activate', outcome: 'REFUSED', reason: 'CODE_INVALID' });
      throw new DomainError('CODE_INVALID');
    }
    this.cache.licences.delete(restaurantId);
    await this.audit.log({ action: 'licence.activate', objectType: 'Licence', objectId: result.id });
    return { licenceId: result.id, validUntil: result.validUntil };
  }

  async licenceOf(restaurantId: string) {
    const [licence, subs, state] = await Promise.all([
      this.prisma.base.licence.findFirst({ where: { restaurantId, status: 'ACTIVE' } }),
      this.prisma.base.subscription.findMany({ where: { restaurantId } }),
      this.licence.state(restaurantId),
    ]);
    return { licence, subscriptions: subs, writable: state.writable, features: [...state.features] };
  }
}

@Controller()
export class PlatformController {
  constructor(private readonly platform: PlatformService) {}

  @Get('platform/restaurants') @RequirePermission('platform.restaurants')
  list(@Query('status') status?: string, @Query('q') q?: string) { return this.platform.list(status, q); }

  @Post('platform/restaurants') @RequirePermission('platform.restaurants') @Audited('platform.restaurant.create')
  create(@Body() dto: CreateRestaurantDto) { return this.platform.createRestaurant(dto); }

  @Get('platform/restaurants/:id') @RequirePermission('platform.restaurants')
  sheet(@Param('id', ParseUUIDPipe) id: string) { return this.platform.sheet(id); }

  @Patch('platform/restaurants/:id') @RequirePermission('platform.restaurants') @Audited('platform.restaurant.update')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateRestaurantDto) { return this.platform.update(id, dto); }

  @Post('platform/restaurants/:id/suspend') @HttpCode(200) @RequirePermission('platform.status') @Audited('platform.restaurant.suspend')
  suspend(@Param('id', ParseUUIDPipe) id: string, @Body() _dto: ReasonDto) { return this.platform.setStatus(id, 'SUSPENDED'); }

  @Post('platform/restaurants/:id/reactivate') @HttpCode(200) @RequirePermission('platform.status') @Audited('platform.restaurant.reactivate')
  reactivate(@Param('id', ParseUUIDPipe) id: string, @Body() _dto: ReasonDto) { return this.platform.setStatus(id, 'ACTIVE'); }

  @Post('platform/restaurants/:id/activation-codes') @RequirePermission('platform.licences') @Audited('platform.code.create')
  newCode(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser, @Body() dto: CodeRequestDto) { return this.platform.newCode(id, u, dto); }

  @Post('platform/activation-codes/:id/revoke') @HttpCode(200) @RequirePermission('platform.licences') @Audited('platform.code.revoke')
  revoke(@Param('id', ParseUUIDPipe) id: string) { return this.platform.revokeCode(id); }

  @Put('platform/restaurants/:id/subscriptions/:feature') @RequirePermission('platform.options') @Audited('platform.subscription')
  subscription(@Param('id', ParseUUIDPipe) id: string, @Param('feature') feature: string, @Body() dto: SubscriptionDto) {
    return this.platform.setSubscription(id, feature, dto);
  }

  @Get('platform/features') @RequirePermission('platform.restaurants')
  features() { return Object.entries(FEATURES).map(([code, name]) => ({ code, name })); }

  @Get('platform/team') @RequirePermission('platform.team')
  team() { return this.platform.team(); }

  @Post('platform/team') @RequirePermission('platform.team') @Audited('platform.team.add')
  addTeam(@Body() dto: TeamMemberDto) { return this.platform.addTeamMember(dto); }

  @Post('licence/activate') @HttpCode(200) @SkipLicence() @RequirePermission('licence.activate')
  activate(@RestaurantId() rid: string, @CurrentUser() u: AuthUser, @Body() dto: ActivateDto) { return this.platform.activate(rid, u, dto.code); }

  @Get('licence') @SkipLicence()
  licence(@RestaurantId() rid: string) {
    if (!rid) throw new DomainError('NOT_FOUND');
    return this.platform.licenceOf(rid);
  }
}

@Module({ controllers: [PlatformController], providers: [PlatformService], exports: [PlatformService] })
export class PlatformModule {}
