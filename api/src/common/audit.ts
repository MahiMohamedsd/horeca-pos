import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { Observable, tap } from 'rxjs';
import { ctx } from './context.js';
import { AUDIT_KEY, AuthUser } from './decorators.js';
import { DomainError } from './errors.js';
import { PrismaService, Tx } from './prisma.service.js';

export interface AuditEntry {
  action: string;
  objectType?: string;
  objectId?: string;
  outcome?: 'OK' | 'REFUSED';
  reason?: string;
  details?: unknown;
}

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  /** Writes one audit row; inside a transaction when tx is given, so it rolls back with it. */
  async log(entry: AuditEntry, tx?: Tx) {
    const c = ctx();
    const data = {
      restaurantId: c.restaurantId ?? null,
      actorId: c.userId ?? null,
      action: entry.action,
      objectType: entry.objectType,
      objectId: entry.objectId,
      outcome: entry.outcome ?? 'OK',
      reason: entry.reason,
      details: (entry.details ?? undefined) as object | undefined,
    };
    if (tx) await tx.auditEvent.create({ data });
    else await this.prisma.base.auditEvent.create({ data });
  }
}

/**
 * Logs sensitive routes marked with @Audited('action'): refunds, interventions, overrides,
 * permission changes, releases with loss… Refusals are logged too.
 */
@Injectable()
export class AuditInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly audit: AuditService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const action = this.reflector.get<string>(AUDIT_KEY, context.getHandler());
    if (!action) return next.handle();
    const req = context.switchToHttp().getRequest<Request & { user?: AuthUser }>();
    const objectId = (req.params?.id as string | undefined) ?? undefined;
    return next.handle().pipe(
      tap({
        next: (body: any) =>
          void this.audit.log({ action, objectId: objectId ?? body?.id, details: { body: redact(req.body) } }),
        error: (err) => {
          if (err instanceof DomainError)
            void this.audit.log({ action, objectId, outcome: 'REFUSED', reason: err.code, details: { body: redact(req.body) } });
        },
      }),
    );
  }
}

function redact(body: unknown) {
  if (!body || typeof body !== 'object') return body;
  const copy: Record<string, unknown> = { ...(body as Record<string, unknown>) };
  for (const k of ['password', 'pin', 'managerPin', 'code', 'token']) if (k in copy) copy[k] = '***';
  return copy;
}
