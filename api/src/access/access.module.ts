import { Body, Controller, Get, HttpCode, Injectable, Module, Param, ParseUUIDPipe, Patch, Post, Put } from '@nestjs/common';
import { ArrayUnique, IsArray, IsBoolean, IsIn, IsOptional, IsString, IsUUID, Length, Matches, MaxLength } from 'class-validator';
import { hashSecret } from '../auth/auth.service.js';
import { AuditService } from '../common/audit.js';
import { Audited, CurrentUser, RequirePermission, RestaurantId } from '../common/decorators.js';
import type { AuthUser } from '../common/decorators.js';
import { DomainError } from '../common/errors.js';
import { AccessCache } from '../common/guards.js';
import { PRESETS, RESTAURANT_PERMISSIONS } from '../common/permissions.js';
import { PrismaService, Tx } from '../common/prisma.service.js';
import { randomToken, sha256 } from '../common/tokens.js';
import { RealtimeGateway } from '../realtime/realtime.gateway.js';

const CODES = [...RESTAURANT_PERMISSIONS] as string[];

class CreateUserDto {
  @Matches(/^[a-z0-9._-]{3,40}$/) username: string;
  @IsString() @Length(2, 80) fullName: string;
  @IsString() @Length(8, 200) password: string;
  @IsOptional() @Matches(/^\d{4,6}$/) pin?: string;
  @IsOptional() @IsUUID() presetId?: string;
}

class UpdateUserDto {
  @IsOptional() @IsString() @Length(2, 80) fullName?: string;
  @IsOptional() @IsString() @Length(8, 200) password?: string;
  @IsOptional() @Matches(/^\d{4,6}$/) pin?: string;
  @IsOptional() @IsBoolean() active?: boolean;
}

class PermissionsDto {
  @IsArray() @ArrayUnique() @IsIn(CODES, { each: true }) codes: string[];
}

class PresetDto {
  @IsString() @Length(2, 40) name: string;
  @IsArray() @ArrayUnique() @IsIn(CODES, { each: true }) codes: string[];
}

class ApplyPresetDto {
  @IsUUID() presetId: string;
}

class DeviceDto {
  @IsString() @MaxLength(60) name: string;
}

/** Creates the three editable presets of a new restaurant. */
export async function createDefaultPresets(tx: Tx, restaurantId: string) {
  const out: Record<string, string> = {};
  for (const [name, codes] of Object.entries(PRESETS)) {
    const p = await tx.rolePreset.create({
      data: { restaurantId, name, permissions: { create: codes.map((permissionCode) => ({ permissionCode })) } },
    });
    out[name] = p.id;
  }
  return out;
}

/**
 * Accounts and permissions per module and action (CDC v1.4, design pack §11).
 * Default deny: an account has only what is granted. Presets are copied, then editable.
 */
@Injectable()
export class AccessService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: AccessCache,
    private readonly realtime: RealtimeGateway,
    private readonly audit: AuditService,
  ) {}

  listUsers() {
    return this.prisma.db.user.findMany({
      orderBy: { fullName: 'asc' },
      select: { id: true, username: true, fullName: true, active: true, presetId: true, lastLoginAt: true, pinHash: true },
    }).then((rows) => rows.map(({ pinHash, ...u }) => ({ ...u, hasPin: !!pinHash })));
  }

  async createUser(restaurantId: string, actor: AuthUser, dto: CreateUserDto) {
    return this.prisma.db.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          restaurantId,
          username: dto.username,
          fullName: dto.fullName,
          passwordHash: await hashSecret(dto.password),
          pinHash: dto.pin ? await hashSecret(dto.pin) : null,
          presetId: dto.presetId,
        },
      });
      if (dto.presetId) await this.copyPreset(tx, user.id, dto.presetId, actor.id);
      return { id: user.id, username: user.username, fullName: user.fullName };
    });
  }

  async updateUser(id: string, actor: AuthUser, dto: UpdateUserDto) {
    const user = await this.prisma.db.user.findUnique({ where: { id } });
    if (!user) throw new DomainError('NOT_FOUND');
    if (dto.active === false && id === actor.id) throw new DomainError('INVALID_STATE', { reason: 'CANNOT_DEACTIVATE_SELF' });
    if (dto.active === false) await this.assertNotLastManager(id);
    await this.prisma.db.user.update({
      where: { id },
      data: {
        fullName: dto.fullName,
        passwordHash: dto.password ? await hashSecret(dto.password) : undefined,
        pinHash: dto.pin ? await hashSecret(dto.pin) : undefined,
        active: dto.active,
      },
    });
    this.cache.activeUsers.delete(id);
    if (dto.active === false) {
      await this.prisma.base.refreshToken.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
      this.realtime.toUser(id, 'session.revoked', {});
    }
    return { id };
  }

  async getPermissions(userId: string) {
    const user = await this.prisma.db.user.findUnique({ where: { id: userId }, include: { permissions: true } });
    if (!user) throw new DomainError('NOT_FOUND');
    return { userId, codes: user.permissions.map((p) => p.permissionCode).sort() };
  }

  /** Replaces the permission set of an account; the POS reloads its menus at once (AT-19). */
  async setPermissions(userId: string, actor: AuthUser, codes: string[]) {
    const user = await this.prisma.db.user.findUnique({ where: { id: userId } });
    if (!user) throw new DomainError('NOT_FOUND');
    if (!codes.includes('permissions.manage')) await this.assertNotLastManager(userId);
    await this.prisma.db.$transaction(async (tx) => {
      await tx.userPermission.deleteMany({ where: { userId } });
      await tx.userPermission.createMany({
        data: codes.map((permissionCode) => ({ userId, permissionCode, restaurantId: user.restaurantId, grantedById: actor.id })),
      });
    });
    this.changed(userId);
    return this.getPermissions(userId);
  }

  async applyPreset(userId: string, actor: AuthUser, presetId: string) {
    const user = await this.prisma.db.user.findUnique({ where: { id: userId } });
    if (!user) throw new DomainError('NOT_FOUND');
    await this.prisma.db.$transaction(async (tx) => {
      await tx.userPermission.deleteMany({ where: { userId } });
      await this.copyPreset(tx, userId, presetId, actor.id);
      await tx.user.update({ where: { id: userId }, data: { presetId } });
    });
    this.changed(userId);
    return this.getPermissions(userId);
  }

  listPresets() {
    return this.prisma.db.rolePreset
      .findMany({ include: { permissions: true }, orderBy: { name: 'asc' } })
      .then((rows) => rows.map((p) => ({ id: p.id, name: p.name, editable: p.editable, codes: p.permissions.map((x) => x.permissionCode).sort() })));
  }

  async createPreset(restaurantId: string, dto: PresetDto) {
    return this.prisma.db.rolePreset.create({
      data: { restaurantId, name: dto.name, permissions: { create: dto.codes.map((permissionCode) => ({ permissionCode })) } },
    });
  }

  async updatePreset(id: string, dto: PresetDto) {
    const preset = await this.prisma.db.rolePreset.findUnique({ where: { id } });
    if (!preset) throw new DomainError('NOT_FOUND');
    await this.prisma.db.$transaction(async (tx) => {
      await tx.rolePreset.update({ where: { id }, data: { name: dto.name } });
      await tx.presetPermission.deleteMany({ where: { presetId: id } });
      await tx.presetPermission.createMany({ data: dto.codes.map((permissionCode) => ({ presetId: id, permissionCode })) });
    });
    return { id };
  }

  /** Registers a shared device (till tablet): enables PIN sign-in there. Token shown once. */
  async registerDevice(restaurantId: string, actor: AuthUser, name: string) {
    const token = randomToken();
    const d = await this.prisma.db.device.create({ data: { restaurantId, name, tokenHash: sha256(token), createdById: actor.id } });
    return { id: d.id, name: d.name, deviceToken: token };
  }

  listDevices() {
    return this.prisma.db.device.findMany({ select: { id: true, name: true, active: true, lastSeenAt: true, createdAt: true } });
  }

  async deactivateDevice(id: string) {
    const r = await this.prisma.db.device.updateMany({ where: { id }, data: { active: false } });
    if (r.count === 0) throw new DomainError('NOT_FOUND');
    return { id };
  }

  private async copyPreset(tx: Tx, userId: string, presetId: string, grantedById: string) {
    const preset = await tx.rolePreset.findUnique({ where: { id: presetId }, include: { permissions: true } });
    if (!preset) throw new DomainError('NOT_FOUND', { presetId });
    await tx.userPermission.createMany({
      data: preset.permissions.map((p) => ({ userId, permissionCode: p.permissionCode, restaurantId: preset.restaurantId, grantedById })),
    });
  }

  /** Never leave a restaurant without anyone able to manage permissions. */
  private async assertNotLastManager(userId: string) {
    const others = await this.prisma.db.user.count({
      where: { id: { not: userId }, active: true, permissions: { some: { permissionCode: 'permissions.manage' } } },
    });
    if (others === 0) throw new DomainError('INVALID_STATE', { reason: 'LAST_MANAGER' });
  }

  private changed(userId: string) {
    this.cache.permissions.delete(userId);
    this.realtime.toUser(userId, 'permissions.changed', {});
  }
}

@Controller()
export class AccessController {
  constructor(private readonly access: AccessService) {}

  @Get('users') @RequirePermission('users.manage')
  users() { return this.access.listUsers(); }

  @Post('users') @RequirePermission('users.manage') @Audited('users.create')
  createUser(@RestaurantId() rid: string, @CurrentUser() u: AuthUser, @Body() dto: CreateUserDto) { return this.access.createUser(rid, u, dto); }

  @Patch('users/:id') @RequirePermission('users.manage') @Audited('users.update')
  updateUser(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser, @Body() dto: UpdateUserDto) { return this.access.updateUser(id, u, dto); }

  @Post('users/:id/deactivate') @HttpCode(200) @RequirePermission('users.manage') @Audited('users.deactivate')
  deactivate(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) { return this.access.updateUser(id, u, { active: false }); }

  @Get('users/:id/permissions') @RequirePermission('permissions.manage')
  getPermissions(@Param('id', ParseUUIDPipe) id: string) { return this.access.getPermissions(id); }

  @Put('users/:id/permissions') @RequirePermission('permissions.manage') @Audited('permissions.set')
  setPermissions(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser, @Body() dto: PermissionsDto) { return this.access.setPermissions(id, u, dto.codes); }

  @Post('users/:id/apply-preset') @HttpCode(200) @RequirePermission('permissions.manage') @Audited('permissions.preset')
  applyPreset(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser, @Body() dto: ApplyPresetDto) { return this.access.applyPreset(id, u, dto.presetId); }

  @Get('permissions') @RequirePermission('permissions.manage')
  catalogue() { return CODES.map((code) => ({ code, module: code.split('.')[0], action: code.split('.')[1] })); }

  @Get('presets') @RequirePermission('permissions.manage')
  presets() { return this.access.listPresets(); }

  @Post('presets') @RequirePermission('permissions.manage')
  createPreset(@RestaurantId() rid: string, @Body() dto: PresetDto) { return this.access.createPreset(rid, dto); }

  @Patch('presets/:id') @RequirePermission('permissions.manage')
  updatePreset(@Param('id', ParseUUIDPipe) id: string, @Body() dto: PresetDto) { return this.access.updatePreset(id, dto); }

  @Get('devices') @RequirePermission('devices.manage')
  devices() { return this.access.listDevices(); }

  @Post('devices') @RequirePermission('devices.manage') @Audited('devices.register')
  registerDevice(@RestaurantId() rid: string, @CurrentUser() u: AuthUser, @Body() dto: DeviceDto) { return this.access.registerDevice(rid, u, dto.name); }

  @Post('devices/:id/deactivate') @HttpCode(200) @RequirePermission('devices.manage') @Audited('devices.deactivate')
  deactivateDevice(@Param('id', ParseUUIDPipe) id: string) { return this.access.deactivateDevice(id); }
}

@Module({ controllers: [AccessController], providers: [AccessService], exports: [AccessService] })
export class AccessModule {}
