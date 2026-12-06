import { Injectable } from '@nestjs/common';
import argon2 from 'argon2';
import { IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import type { AuthUser } from './decorators.js';
import { DomainError } from './errors.js';
import { PermissionGuard } from './guards.js';
import type { PermissionCode } from './permissions.js';
import { PrismaService } from './prisma.service.js';

/** A manager confirming an action on someone else's device: username + PIN. */
export class ApprovalDto {
  @IsOptional() @IsString() @MaxLength(60) managerUsername?: string;
  @IsOptional() @Matches(/^\d{4,6}$/) managerPin?: string;
}

/**
 * Manager approvals (release with a balance, cash intervention, refunds…).
 * If the caller already has the permission, no PIN is needed; otherwise a user of the
 * same restaurant who has it confirms with their PIN on the same device.
 */
@Injectable()
export class ApprovalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly perms: PermissionGuard,
  ) {}

  async approve(caller: AuthUser, permission: PermissionCode, dto: ApprovalDto | undefined): Promise<string> {
    if (await this.perms.has(caller.id, permission)) return caller.id;
    if (!dto?.managerUsername || !dto.managerPin) throw new DomainError('PERMISSION_DENIED', { needed: permission, approval: 'MANAGER_PIN' });
    const manager = await this.prisma.db.user.findFirst({ where: { username: dto.managerUsername.toLowerCase(), active: true } });
    const ok = !!manager?.pinHash && (await argon2.verify(manager.pinHash, dto.managerPin).catch(() => false));
    if (!ok || !(await this.perms.has(manager!.id, permission))) {
      throw new DomainError('PERMISSION_DENIED', { needed: permission, approval: 'REFUSED' });
    }
    return manager!.id;
  }
}
