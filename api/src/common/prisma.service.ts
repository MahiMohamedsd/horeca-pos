import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.js';
import { ctx } from './context.js';

/** Models that belong to one restaurant: the tenant extension filters them automatically. */
const TENANT_MODELS = new Set([
  'Licence', 'ActivationCode', 'Subscription', 'User', 'RolePreset', 'Device', 'AuditEvent',
  'Floor', 'Room', 'DiningTable', 'TableSession', 'Reservation',
  'Printer', 'Category', 'MenuItem', 'ItemVariant', 'ItemOption', 'Ingredient', 'RecipeVersion',
  'Counter', 'Bill', 'Order', 'OrderLine', 'OrderEvent',
  'StockLevel', 'StockMovement', 'StockOverride', 'StockCheck', 'Inventory', 'Loss', 'Supplier', 'Purchase',
  'PrintJob', 'Payment', 'Refund', 'PromoCode', 'Partner', 'PartnerPayout', 'Expense',
  'RegisterSession', 'CashMovement', 'CashPreview', 'CashIntervention', 'Notification',
]);
const FILTER_OPS = new Set([
  'findUnique', 'findUniqueOrThrow', 'findFirst', 'findFirstOrThrow', 'findMany',
  'update', 'updateMany', 'delete', 'deleteMany', 'count', 'aggregate', 'groupBy', 'upsert',
]);
const CREATE_OPS = new Set(['create', 'createMany', 'createManyAndReturn', 'upsert']);

function createClient() {
  const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL });
  const base = new PrismaClient({ adapter });
  /**
   * Tenant isolation (ADR-03): restaurantId from the request context is added to every
   * filter and every insert. A row of another restaurant is simply not found (404).
   * Raw SQL is not covered: raw statements always include restaurantId explicitly.
   */
  const scoped = base.$extends({
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }) {
          const restaurantId = ctx().restaurantId;
          if (!restaurantId || !TENANT_MODELS.has(model)) return query(args);
          const a = (args ?? {}) as Record<string, any>;
          if (FILTER_OPS.has(operation)) a.where = { ...(a.where ?? {}), restaurantId };
          if (CREATE_OPS.has(operation)) {
            if (operation === 'upsert') a.create = { ...a.create, restaurantId };
            else if (Array.isArray(a.data)) a.data = a.data.map((d: object) => ({ ...d, restaurantId }));
            else a.data = { ...a.data, restaurantId };
          }
          return query(a);
        },
      },
    },
  });
  return { base, scoped };
}

type Clients = ReturnType<typeof createClient>;
export type Db = Clients['scoped'];
/** Transaction client of the scoped Prisma client. */
export type Tx = Parameters<Parameters<Db['$transaction']>[0]>[0];

@Injectable()
export class PrismaService implements OnModuleDestroy {
  private readonly clients: Clients = createClient();

  /** Tenant-scoped client: use this everywhere in restaurant code. */
  get db(): Db {
    return this.clients.scoped;
  }

  /** Unscoped client: platform console, webhooks, bridge auth, QR token lookup only. */
  get base(): PrismaClient {
    return this.clients.base;
  }

  async onModuleDestroy() {
    await this.clients.base.$disconnect();
  }
}
