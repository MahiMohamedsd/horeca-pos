import { Injectable } from '@nestjs/common';
import { PrismaService, Tx } from '../common/prisma.service.js';
import { RealtimeGateway } from '../realtime/realtime.gateway.js';

export interface NewNotification {
  type: string; // e.g. STOCK_OVERRIDE, PRINT_FAILED, TILL_GAP, LOW_STOCK
  severity?: 'INFO' | 'WARNING' | 'CRITICAL';
  audience: string; // permission code that sees it
  params?: Record<string, unknown>;
  refType?: string;
  refId?: string;
  dedupKey?: string; // same key not repeated within 1 hour
}

/** In-app notifications (decision 15: push in V2). */
@Injectable()
export class NotifyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeGateway,
  ) {}

  async create(restaurantId: string, n: NewNotification, tx?: Tx) {
    const db = tx ?? this.prisma.db;
    if (n.dedupKey) {
      const recent = await db.notification.findFirst({
        where: { restaurantId, dedupKey: n.dedupKey, createdAt: { gte: new Date(Date.now() - 3_600_000) } },
      });
      if (recent) return recent;
    }
    const row = await db.notification.create({
      data: {
        restaurantId,
        type: n.type,
        severity: n.severity ?? 'INFO',
        audience: n.audience,
        params: (n.params ?? undefined) as object | undefined,
        refType: n.refType,
        refId: n.refId,
        dedupKey: n.dedupKey,
      },
    });
    // Sent right away; when created inside a transaction the screens refetch anyway.
    setImmediate(() => this.realtime.toRestaurant(restaurantId, 'notification.new', { id: row.id, type: row.type }));
    return row;
  }
}
