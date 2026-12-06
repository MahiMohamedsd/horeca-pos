import { Global, Module } from '@nestjs/common';
import { NotifyService } from '../notify/notify.service.js';
import { RealtimeGateway } from '../realtime/realtime.gateway.js';
import { ApprovalService } from './approval.js';
import { AuditService } from './audit.js';
import { BootstrapService } from './bootstrap.service.js';
import { AccessCache, LicenceGuard, PermissionGuard } from './guards.js';
import { PrismaService } from './prisma.service.js';

/** Shared services available to every module. */
@Global()
@Module({
  providers: [BootstrapService, PrismaService, AccessCache, AuditService, RealtimeGateway, NotifyService, LicenceGuard, PermissionGuard, ApprovalService],
  exports: [PrismaService, AccessCache, AuditService, RealtimeGateway, NotifyService, LicenceGuard, PermissionGuard, ApprovalService],
})
export class CommonModule {}
