import { Controller, Get, Module } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { AccessModule } from './access/access.module.js';
import { AuthModule } from './auth/auth.controller.js';
import { PlatformModule } from './platform/platform.module.js';
import { SpaceModule } from './space/space.module.js';
import { CatalogModule } from './catalog/catalog.module.js';
import { StockModule } from './stock/stock.module.js';
import { PrintingModule } from './printing/printing.module.js';
import { OrderingModule } from './ordering/ordering.module.js';
import { PaymentModule } from './payment/payment.module.js';
import { ReportingModule } from './reporting/reporting.module.js';
import { BackOfficeModule } from './backoffice/backoffice.module.js';
import { AuditInterceptor } from './common/audit.js';
import { CommonModule } from './common/common.module.js';
import { Public } from './common/decorators.js';
import { JwtAuthGuard, LicenceGuard, PermissionGuard } from './common/guards.js';
import { IdempotencyInterceptor } from './common/idempotency.interceptor.js';

@Controller('health')
class HealthController {
  @Public()
  @Get()
  health() {
    return { status: 'ok' };
  }
}

/**
 * Root module. Guards run in this order on every request (design pack Figure 2):
 * JWT → tenant (in JwtAuthGuard) → licence & option → permission.
 */
@Module({
  imports: [CommonModule, AuthModule, AccessModule, PlatformModule, SpaceModule, CatalogModule, StockModule, PrintingModule, OrderingModule, PaymentModule, ReportingModule, BackOfficeModule],
  controllers: [HealthController],
  providers: [
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: LicenceGuard },
    { provide: APP_GUARD, useClass: PermissionGuard },
    { provide: APP_INTERCEPTOR, useClass: AuditInterceptor },
    { provide: APP_INTERCEPTOR, useClass: IdempotencyInterceptor },
  ],
})
export class AppModule {}
