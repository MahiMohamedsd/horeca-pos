import { Body, Controller, Get, HttpCode, Module, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  ArrayMinSize, IsArray, IsBoolean, IsDateString, IsIn, IsNumberString, IsOptional, IsString, IsUUID, Length, MaxLength, ValidateNested,
} from 'class-validator';
import { ApprovalDto } from '../common/approval.js';
import { Audited, CurrentUser, Idempotent, IdempotencyKey, RequireFeature, RequirePermission, RestaurantId } from '../common/decorators.js';
import type { AuthUser } from '../common/decorators.js';
import { PrismaService } from '../common/prisma.service.js';
import { ENTERED_UNITS } from '../catalog/units.js';
import { StockService } from './stock.service.js';

class ReceiptLineDto {
  @IsUUID() ingredientId: string;
  @IsNumberString() quantity: string;
  @IsIn(ENTERED_UNITS) unit: string;
  @IsOptional() @IsNumberString() unitCost?: string; // per entered unit
}
class QuickReceiptDto extends ReceiptLineDto {
  @IsOptional() @IsUUID() supplierId?: string;
}
class PurchaseDto {
  @IsOptional() @IsUUID() supplierId?: string;
  @IsOptional() @IsString() @MaxLength(60) reference?: string;
  @IsOptional() @IsDateString() purchasedOn?: string;
  @IsOptional() @IsBoolean() paid?: boolean;
  @IsOptional() @IsString() @MaxLength(300) note?: string;
  @IsArray() @ArrayMinSize(1) @ValidateNested({ each: true }) @Type(() => ReceiptLineDto) lines: ReceiptLineDto[];
}
class OverrideDto extends ApprovalDto {
  @IsArray() @ArrayMinSize(1) @IsUUID('all', { each: true }) ingredientIds: string[];
  @IsString() @Length(3, 300) reason: string;
}
class CheckDto {
  @IsUUID() ingredientId: string;
  @IsIn(['OK', 'LOW', 'OUT']) state: 'OK' | 'LOW' | 'OUT';
  @IsOptional() @IsNumberString() quantity?: string;
  @IsOptional() @IsString() @MaxLength(300) note?: string;
}
class ProductionDto {
  @IsUUID() ingredientId: string;
  @IsNumberString() quantity: string;
}
class InventoryLineDto {
  @IsUUID() ingredientId: string;
  @IsNumberString() counted: string;
  @IsOptional() @IsString() @MaxLength(200) reason?: string;
}
class InventoryDto {
  @IsOptional() @IsString() @MaxLength(300) note?: string;
  @IsArray() @ArrayMinSize(1) @ValidateNested({ each: true }) @Type(() => InventoryLineDto) lines: InventoryLineDto[];
}
class LossDto {
  @IsIn(['BREAKAGE', 'EXPIRED', 'CANCELLED_PREPARED', 'OTHER']) origin: string;
  @IsString() @Length(3, 300) description: string;
  @IsOptional() @IsUUID() ingredientId?: string;
  @IsOptional() @IsNumberString() quantity?: string;
  @IsOptional() @IsNumberString() value?: string;
  @IsOptional() @IsUUID() orderLineId?: string;
}
class DecideDto {
  @IsIn(['CONFIRMED', 'REJECTED']) decision: 'CONFIRMED' | 'REJECTED';
  @IsOptional() @IsString() @MaxLength(300) reason?: string;
}
class SupplierDto {
  @IsString() @Length(2, 80) name: string;
  @IsOptional() @IsString() @MaxLength(30) phone?: string;
  @IsOptional() @IsString() @MaxLength(80) email?: string;
  @IsOptional() @IsString() @MaxLength(250) address?: string;
  @IsOptional() @IsString() @MaxLength(300) note?: string;
  @IsOptional() @IsBoolean() active?: boolean;
}

@Controller()
@RequireFeature('STOCK')
export class StockController {
  constructor(
    private readonly stock: StockService,
    private readonly prisma: PrismaService,
  ) {}

  @Get('stock') @RequirePermission('stock.view')
  levels() { return this.stock.levels(); }

  @Get('stock/:ingredientId/movements') @RequirePermission('stock.view')
  movements(@Param('ingredientId', ParseUUIDPipe) id: string) { return this.stock.movements(id); }

  @Post('stock/receipts') @Idempotent() @RequirePermission('stock.receive')
  receipt(@RestaurantId() rid: string, @CurrentUser() u: AuthUser, @IdempotencyKey() key: string, @Body() dto: QuickReceiptDto) {
    return this.stock.quickReceipt(rid, u, key, dto);
  }

  @Post('stock/overrides') @RequirePermission('orders.create') @Audited('stock.override.request')
  override(@RestaurantId() rid: string, @CurrentUser() u: AuthUser, @Body() dto: OverrideDto) {
    return this.stock.createOverride(rid, u, dto.ingredientIds, dto.reason, dto);
  }

  @Get('stock/overrides') @RequirePermission('stock.view')
  overrides(@Query('task') task?: 'OPEN' | 'RESOLVED') { return this.stock.overrides(task === 'OPEN' || task === 'RESOLVED' ? task : undefined); }

  @Post('stock/checks') @RequirePermission('stock.check')
  check(@RestaurantId() rid: string, @CurrentUser() u: AuthUser, @Body() dto: CheckDto) { return this.stock.check(rid, u, dto); }

  @Post('stock/productions') @RequirePermission('stock.produce')
  produce(@RestaurantId() rid: string, @CurrentUser() u: AuthUser, @Body() dto: ProductionDto) { return this.stock.produce(rid, u, dto.ingredientId, dto.quantity); }

  @Post('inventories') @RequirePermission('stock.inventory') @Audited('stock.inventory')
  inventory(@RestaurantId() rid: string, @CurrentUser() u: AuthUser, @Body() dto: InventoryDto) { return this.stock.inventory(rid, u, dto); }

  @Get('inventories') @RequirePermission('stock.inventory')
  inventories() { return this.prisma.db.inventory.findMany({ orderBy: { takenAt: 'desc' }, include: { lines: true }, take: 50 }); }

  @Post('losses') @RequirePermission('losses.declare')
  declare(@RestaurantId() rid: string, @CurrentUser() u: AuthUser, @Body() dto: LossDto) { return this.stock.declareLoss(rid, u, dto); }

  @Get('losses') @RequirePermission('losses.decide')
  losses(@Query('status') status?: 'DECLARED' | 'CONFIRMED' | 'REJECTED') { return this.prisma.db.loss.findMany({ where: { status }, orderBy: { declaredAt: 'desc' }, take: 200 }); }

  @Post('losses/:id/decide') @HttpCode(200) @RequirePermission('losses.decide') @Audited('losses.decide')
  decide(@RestaurantId() rid: string, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DecideDto) {
    return this.stock.decideLoss(rid, u, id, dto.decision, dto.reason);
  }

  @Get('suppliers') @RequirePermission('purchases.manage')
  suppliers() { return this.prisma.db.supplier.findMany({ orderBy: { name: 'asc' } }); }

  @Post('suppliers') @RequirePermission('purchases.manage')
  createSupplier(@RestaurantId() rid: string, @Body() dto: SupplierDto) { return this.prisma.db.supplier.create({ data: { restaurantId: rid, ...dto } }); }

  @Patch('suppliers/:id') @RequirePermission('purchases.manage')
  updateSupplier(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SupplierDto) { return this.prisma.db.supplier.update({ where: { id }, data: dto }); }

  @Post('purchases') @Idempotent() @RequirePermission('purchases.manage')
  purchase(@RestaurantId() rid: string, @CurrentUser() u: AuthUser, @IdempotencyKey() key: string, @Body() dto: PurchaseDto) {
    return this.stock.purchase(rid, u, key, dto);
  }

  @Get('purchases') @RequirePermission('purchases.manage')
  purchases() { return this.prisma.db.purchase.findMany({ orderBy: { createdAt: 'desc' }, include: { lines: true }, take: 100 }); }
}

@Module({ controllers: [StockController], providers: [StockService], exports: [StockService] })
export class StockModule {}
