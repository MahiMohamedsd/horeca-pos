import { Body, Controller, Get, Injectable, Module, Param, ParseUUIDPipe, Patch, Post, Put } from '@nestjs/common';
import { PartialType } from '@nestjs/mapped-types';
import { Type } from 'class-transformer';
import {
  ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsNumberString, IsOptional, IsString, IsUUID, Length, MaxLength, ValidateNested,
} from 'class-validator';
import { CurrentUser, RequirePermission, RestaurantId } from '../common/decorators.js';
import type { AuthUser } from '../common/decorators.js';
import { DomainError } from '../common/errors.js';
import { D, Decimal, money } from '../common/money.js';
import { PrismaService, Tx } from '../common/prisma.service.js';
import { BASE_UNITS } from './units.js';

class CategoryDto {
  @IsString() @Length(1, 60) name: string;
  @IsOptional() @IsInt() sort?: number;
  @IsOptional() @IsUUID() printerId?: string;
  @IsOptional() @IsBoolean() active?: boolean;
}
class VariantDto {
  @IsOptional() @IsUUID() id?: string;
  @IsString() @Length(1, 40) name: string;
  @IsNumberString() price: string;
  @IsOptional() @IsInt() sort?: number;
  @IsOptional() @IsBoolean() active?: boolean;
}
class OptionDto {
  @IsOptional() @IsUUID() id?: string;
  @IsString() @Length(1, 60) name: string;
  @IsIn(['ADD', 'REMOVE']) kind: 'ADD' | 'REMOVE';
  @IsOptional() @IsUUID() ingredientId?: string;
  @IsOptional() @IsNumberString() quantity?: string;
  @IsOptional() @IsNumberString() priceDelta?: string;
  @IsOptional() @IsBoolean() active?: boolean;
}
class ItemDto {
  @IsUUID() categoryId: string;
  @IsString() @Length(1, 80) name: string;
  @IsOptional() @IsIn(['SIMPLE', 'RECIPE']) kind?: 'SIMPLE' | 'RECIPE';
  @IsOptional() @IsString() @MaxLength(300) description?: string;
  @IsOptional() @IsBoolean() available?: boolean;
  @IsOptional() @IsBoolean() active?: boolean;
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => VariantDto) variants?: VariantDto[];
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => OptionDto) options?: OptionDto[];
}
class UpdateItemDto extends PartialType(ItemDto) {}
class IngredientDto {
  @IsString() @Length(1, 80) name: string;
  @IsIn(BASE_UNITS as unknown as string[]) baseUnit: string;
  @IsOptional() @IsIn(['AUTO', 'MANUAL']) tracking?: 'AUTO' | 'MANUAL';
  @IsOptional() @IsNumberString() lowThreshold?: string;
  @IsOptional() @IsNumberString() avgCost?: string;
  @IsOptional() @IsBoolean() isSubRecipe?: boolean;
  @IsOptional() @IsBoolean() active?: boolean;
}
class UpdateIngredientDto extends PartialType(IngredientDto) {}
class UpdateCategoryDto extends PartialType(CategoryDto) {}
class RecipeLineDto {
  @IsUUID() ingredientId: string;
  @IsNumberString() quantity: string;
  @IsOptional() @IsBoolean() removable?: boolean;
}
class RecipeDto {
  @IsArray() @ArrayMinSize(1) @ValidateNested({ each: true }) @Type(() => RecipeLineDto) lines: RecipeLineDto[];
  @IsOptional() @IsNumberString() yieldQty?: string;
}

/** Cost of one unit of a recipe version, from the weighted average cost of its ingredients. */
export async function recipeUnitCost(tx: Tx | PrismaService['db'], recipeVersionId: string): Promise<Decimal> {
  const rv = await tx.recipeVersion.findUnique({ where: { id: recipeVersionId }, include: { lines: true } });
  if (!rv) return new Decimal(0);
  const ings = await tx.ingredient.findMany({ where: { id: { in: rv.lines.map((l) => l.ingredientId) } } });
  const cost = rv.lines.reduce((acc, l) => acc.plus(D(l.quantity).times(ings.find((i) => i.id === l.ingredientId)?.avgCost ?? 0)), new Decimal(0));
  return cost.div(rv.yieldQty);
}

/**
 * Menu, variants, options, ingredients and versioned recipes (CAT, AD-09).
 * Changing a recipe creates a new version: past order lines keep their version and cost.
 */
@Injectable()
export class CatalogService {
  constructor(private readonly prisma: PrismaService) {}

  menu() {
    return this.prisma.db.category.findMany({
      where: { active: true },
      orderBy: { sort: 'asc' },
      include: {
        items: {
          where: { active: true },
          orderBy: { name: 'asc' },
          include: { variants: { where: { active: true }, orderBy: { sort: 'asc' } }, options: { where: { active: true } } },
        },
      },
    });
  }

  createCategory(restaurantId: string, dto: CategoryDto) {
    return this.prisma.db.category.create({ data: { restaurantId, name: dto.name, sort: dto.sort ?? 0, printerId: dto.printerId } });
  }
  updateCategory(id: string, dto: Partial<CategoryDto>) {
    return this.prisma.db.category.update({ where: { id }, data: dto });
  }

  async createItem(restaurantId: string, dto: ItemDto) {
    await this.prisma.db.category.findUniqueOrThrow({ where: { id: dto.categoryId } });
    if (!dto.variants?.length) throw new DomainError('VALIDATION_FAILED', { reason: 'AT_LEAST_ONE_VARIANT' });
    return this.prisma.db.menuItem.create({
      data: {
        restaurantId, categoryId: dto.categoryId, name: dto.name, kind: dto.kind ?? 'RECIPE', description: dto.description,
        variants: { create: dto.variants.map((v, i) => ({ restaurantId, name: v.name, price: v.price, sort: v.sort ?? i })) },
        options: { create: (dto.options ?? []).map((o) => ({ restaurantId, name: o.name, kind: o.kind, ingredientId: o.ingredientId, quantity: o.quantity ?? '0', priceDelta: o.priceDelta ?? '0' })) },
      },
      include: { variants: true, options: true },
    });
  }

  /** Updates an item; variants and options with an id are updated, without an id are added. */
  async updateItem(restaurantId: string, id: string, dto: Partial<ItemDto>) {
    await this.prisma.db.menuItem.findUniqueOrThrow({ where: { id } });
    return this.prisma.db.$transaction(async (tx) => {
      await tx.menuItem.update({
        where: { id },
        data: { categoryId: dto.categoryId, name: dto.name, kind: dto.kind, description: dto.description, available: dto.available, active: dto.active },
      });
      for (const v of dto.variants ?? []) {
        if (v.id) await tx.itemVariant.update({ where: { id: v.id }, data: { name: v.name, price: v.price, sort: v.sort, active: v.active } });
        else await tx.itemVariant.create({ data: { restaurantId, itemId: id, name: v.name, price: v.price, sort: v.sort ?? 0 } });
      }
      for (const o of dto.options ?? []) {
        const data = { name: o.name, kind: o.kind, ingredientId: o.ingredientId, quantity: o.quantity ?? '0', priceDelta: o.priceDelta ?? '0', active: o.active };
        if (o.id) await tx.itemOption.update({ where: { id: o.id }, data });
        else await tx.itemOption.create({ data: { restaurantId, itemId: id, ...data, active: true } });
      }
      return tx.menuItem.findUniqueOrThrow({ where: { id }, include: { variants: true, options: true } });
    });
  }

  ingredients() {
    return this.prisma.db.ingredient.findMany({ orderBy: { name: 'asc' }, include: { level: true } });
  }

  /**
   * Full catalogue for the back office: inactive rows included, each variant with its current
   * recipe (in the ingredient base unit), material cost and margin (CAT-01..07).
   */
  async catalogue() {
    const [cats, ings, recipes] = await Promise.all([
      this.prisma.db.category.findMany({
        orderBy: [{ sort: 'asc' }, { name: 'asc' }],
        include: { items: { orderBy: { name: 'asc' }, include: { variants: { orderBy: { sort: 'asc' } }, options: true } } },
      }),
      this.prisma.db.ingredient.findMany(),
      this.prisma.db.recipeVersion.findMany({ where: { current: true }, include: { lines: true } }),
    ]);
    const ing = new Map(ings.map((i) => [i.id, i]));
    const byVariant = new Map(recipes.filter((r) => r.variantId).map((r) => [r.variantId!, r]));
    const costOf = (r: (typeof recipes)[number]) =>
      r.lines.reduce((acc, l) => acc.plus(D(l.quantity).times(ing.get(l.ingredientId)?.avgCost ?? 0)), new Decimal(0)).div(r.yieldQty);
    return cats.map((c) => ({
      id: c.id, name: c.name, sort: c.sort, printerId: c.printerId, active: c.active,
      items: c.items.map((it) => ({
        id: it.id, categoryId: it.categoryId, name: it.name, description: it.description, kind: it.kind,
        available: it.available, active: it.active,
        variants: it.variants.map((v) => {
          const r = byVariant.get(v.id);
          const cost = r ? money(costOf(r)) : null;
          return {
            id: v.id, name: v.name, price: D(v.price).toFixed(2), active: v.active, sort: v.sort,
            recipeVersion: r?.version ?? null,
            recipe: (r?.lines ?? []).map((l) => ({
              ingredientId: l.ingredientId, ingredient: ing.get(l.ingredientId)?.name ?? '?', unit: ing.get(l.ingredientId)?.baseUnit ?? 'unit',
              quantity: D(l.quantity).toString(), removable: l.removable,
            })),
            cost: cost?.toFixed(2) ?? null, margin: cost ? D(v.price).minus(cost).toFixed(2) : null,
          };
        }),
        options: it.options.map((o) => ({
          id: o.id, name: o.name, kind: o.kind, ingredientId: o.ingredientId, quantity: D(o.quantity).toString(),
          priceDelta: D(o.priceDelta).toFixed(2), active: o.active,
        })),
      })),
    }));
  }

  /** Purchase prices paid for one ingredient, newest first (STK-03: weighted average comes from these). */
  async priceHistory(ingredientId: string) {
    await this.prisma.db.ingredient.findUniqueOrThrow({ where: { id: ingredientId } }); // tenant check: lines carry no restaurantId
    const rows = await this.prisma.db.purchaseLine.findMany({
      where: { ingredientId },
      include: { purchase: true },
      orderBy: [{ purchase: { purchasedOn: 'desc' } }, { purchase: { createdAt: 'desc' } }],
      take: 50,
    });
    const suppliers = await this.prisma.db.supplier.findMany({ where: { id: { in: rows.map((r) => r.purchase.supplierId).filter((x): x is string => !!x) } } });
    return rows.map((r) => ({
      purchasedOn: r.purchase.purchasedOn.toISOString().slice(0, 10),
      supplier: suppliers.find((s) => s.id === r.purchase.supplierId)?.name ?? null,
      quantity: D(r.quantity).toString(), unitCost: D(r.unitCost).toString(),
    }));
  }

  /** Current recipe of each sub-recipe ingredient (dough...), keyed by ingredient id. */
  async subRecipes() {
    const rows = await this.prisma.db.recipeVersion.findMany({ where: { current: true, ingredientId: { not: null } }, include: { lines: true } });
    return rows.map((r) => ({
      ingredientId: r.ingredientId, version: r.version, yieldQty: D(r.yieldQty).toString(),
      lines: r.lines.map((l) => ({ ingredientId: l.ingredientId, quantity: D(l.quantity).toString() })),
    }));
  }

  async createIngredient(restaurantId: string, dto: IngredientDto) {
    return this.prisma.db.$transaction(async (tx) => {
      const ing = await tx.ingredient.create({
        data: {
          restaurantId, name: dto.name, baseUnit: dto.baseUnit, tracking: dto.tracking ?? 'AUTO',
          lowThreshold: dto.lowThreshold, avgCost: dto.avgCost ?? '0', isSubRecipe: dto.isSubRecipe ?? false,
        },
      });
      await tx.stockLevel.create({ data: { ingredientId: ing.id, restaurantId, quantity: 0 } });
      return ing;
    });
  }

  updateIngredient(id: string, dto: Partial<IngredientDto>) {
    const { baseUnit: _ignored, ...rest } = dto; // the base unit never changes once stock exists
    return this.prisma.db.ingredient.update({ where: { id }, data: rest });
  }

  /** Saves a new version of a variant's recipe (units checked, sub-recipe cycles refused). */
  async setVariantRecipe(restaurantId: string, user: AuthUser, variantId: string, dto: RecipeDto) {
    await this.prisma.db.itemVariant.findUniqueOrThrow({ where: { id: variantId } });
    return this.saveRecipe(restaurantId, user, { variantId }, dto);
  }

  /** Recipe of a sub-recipe ingredient (dough made of flour + water). */
  async setSubRecipe(restaurantId: string, user: AuthUser, ingredientId: string, dto: RecipeDto) {
    const ing = await this.prisma.db.ingredient.findUniqueOrThrow({ where: { id: ingredientId } });
    if (!ing.isSubRecipe) throw new DomainError('INVALID_STATE', { reason: 'NOT_A_SUB_RECIPE' });
    if (dto.lines.some((l) => l.ingredientId === ingredientId)) throw new DomainError('RECIPE_CYCLE');
    await this.assertNoCycle(ingredientId, dto.lines.map((l) => l.ingredientId));
    return this.saveRecipe(restaurantId, user, { ingredientId }, dto);
  }

  private async saveRecipe(restaurantId: string, user: AuthUser, owner: { variantId?: string; ingredientId?: string }, dto: RecipeDto) {
    const ids = dto.lines.map((l) => l.ingredientId);
    const found = await this.prisma.db.ingredient.count({ where: { id: { in: ids } } });
    if (found !== new Set(ids).size) throw new DomainError('NOT_FOUND', { reason: 'INGREDIENT' });
    if (dto.lines.some((l) => D(l.quantity).lte(0))) throw new DomainError('VALIDATION_FAILED', { reason: 'QUANTITY' });
    return this.prisma.db.$transaction(async (tx) => {
      const last = await tx.recipeVersion.findFirst({ where: owner, orderBy: { version: 'desc' } });
      await tx.recipeVersion.updateMany({ where: { ...owner, current: true }, data: { current: false } });
      return tx.recipeVersion.create({
        data: {
          restaurantId, ...owner, version: (last?.version ?? 0) + 1, yieldQty: dto.yieldQty ?? '1', createdById: user.id,
          lines: { create: dto.lines.map((l) => ({ ingredientId: l.ingredientId, quantity: l.quantity, removable: l.removable ?? false })) },
        },
        include: { lines: true },
      });
    });
  }

  /** Food cost and margin per variant (CAT-06). */
  async cost(itemId: string) {
    const item = await this.prisma.db.menuItem.findUniqueOrThrow({ where: { id: itemId }, include: { variants: true } });
    const out = [];
    for (const v of item.variants) {
      const rv = await this.prisma.db.recipeVersion.findFirst({ where: { variantId: v.id, current: true } });
      const cost = rv ? money(await recipeUnitCost(this.prisma.db, rv.id)) : new Decimal(0);
      const margin = D(v.price).minus(cost);
      out.push({
        variantId: v.id, variant: v.name, price: D(v.price).toFixed(2), cost: cost.toFixed(2), margin: margin.toFixed(2),
        marginRate: D(v.price).gt(0) ? margin.div(v.price).times(100).toFixed(1) : null, recipeVersion: rv?.version ?? null,
      });
    }
    return { itemId, name: item.name, variants: out };
  }

  private async assertNoCycle(root: string, children: string[]) {
    const seen = new Set<string>();
    const stack = [...children];
    while (stack.length) {
      const id = stack.pop()!;
      if (id === root) throw new DomainError('RECIPE_CYCLE');
      if (seen.has(id)) continue;
      seen.add(id);
      const rv = await this.prisma.db.recipeVersion.findFirst({ where: { ingredientId: id, current: true }, include: { lines: true } });
      for (const l of rv?.lines ?? []) stack.push(l.ingredientId);
    }
  }
}

@Controller()
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  @Get('menu') @RequirePermission('orders.create')
  menu() { return this.catalog.menu(); }

  @Get('catalog') @RequirePermission('catalog.manage')
  catalogue() { return this.catalog.catalogue(); }
  @Get('ingredients/:id/price-history') @RequirePermission('purchases.manage')
  priceHistory(@Param('id', ParseUUIDPipe) id: string) { return this.catalog.priceHistory(id); }
  @Get('sub-recipes') @RequirePermission('catalog.manage')
  subRecipes() { return this.catalog.subRecipes(); }

  @Post('categories') @RequirePermission('catalog.manage')
  createCategory(@RestaurantId() rid: string, @Body() dto: CategoryDto) { return this.catalog.createCategory(rid, dto); }
  @Patch('categories/:id') @RequirePermission('catalog.manage')
  updateCategory(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateCategoryDto) { return this.catalog.updateCategory(id, dto); }

  @Post('items') @RequirePermission('catalog.manage')
  createItem(@RestaurantId() rid: string, @Body() dto: ItemDto) { return this.catalog.createItem(rid, dto); }
  @Patch('items/:id') @RequirePermission('catalog.manage')
  updateItem(@RestaurantId() rid: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateItemDto) { return this.catalog.updateItem(rid, id, dto); }
  @Get('items/:id/cost') @RequirePermission('catalog.view_cost')
  cost(@Param('id', ParseUUIDPipe) id: string) { return this.catalog.cost(id); }

  @Get('ingredients') @RequirePermission('stock.view')
  ingredients() { return this.catalog.ingredients(); }
  @Post('ingredients') @RequirePermission('catalog.manage')
  createIngredient(@RestaurantId() rid: string, @Body() dto: IngredientDto) { return this.catalog.createIngredient(rid, dto); }
  @Patch('ingredients/:id') @RequirePermission('catalog.manage')
  updateIngredient(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateIngredientDto) { return this.catalog.updateIngredient(id, dto); }

  @Put('variants/:id/recipe') @RequirePermission('catalog.manage')
  variantRecipe(@RestaurantId() rid: string, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RecipeDto) {
    return this.catalog.setVariantRecipe(rid, u, id, dto);
  }
  @Put('ingredients/:id/recipe') @RequirePermission('catalog.manage')
  subRecipe(@RestaurantId() rid: string, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RecipeDto) {
    return this.catalog.setSubRecipe(rid, u, id, dto);
  }
}

@Module({ controllers: [CatalogController], providers: [CatalogService], exports: [CatalogService] })
export class CatalogModule {}
