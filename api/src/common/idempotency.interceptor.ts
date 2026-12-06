import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { createHash } from 'node:crypto';
import type { Request, Response } from 'express';
import { from, Observable, of, throwError } from 'rxjs';
import { catchError, mergeMap } from 'rxjs/operators';
import { ctx } from './context.js';
import { IDEMPOTENT_KEY } from './decorators.js';
import { DomainError, isPrismaError } from './errors.js';
import { PrismaService } from './prisma.service.js';

/**
 * Idempotency keys (ADR-05). Every write from a device carries Idempotency-Key.
 * First arrival: a record is reserved, the handler runs, its result is stored.
 * Same key again: the stored result is returned and nothing runs twice.
 * Same key with a different body: IDEMPOTENCY_KEY_REUSED. Failed requests are not stored,
 * so the device can retry them with the same key.
 */
@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const enabled = this.reflector.getAllAndOverride<boolean>(IDEMPOTENT_KEY, [context.getHandler(), context.getClass()]);
    if (!enabled) return next.handle();
    const req = context.switchToHttp().getRequest<Request>();
    const res = context.switchToHttp().getResponse<Response>();
    const key = String(req.headers['idempotency-key'] ?? '');
    if (!/^[A-Za-z0-9_\-:.]{8,100}$/.test(key)) return throwError(() => new DomainError('IDEMPOTENCY_KEY_REQUIRED'));
    const scope = `${req.method} ${req.route?.path ?? req.path}`;
    const bodyHash = createHash('sha256').update(scope + JSON.stringify(req.body ?? {}) + JSON.stringify(req.params ?? {})).digest('hex');

    return from(this.reserve(key, scope, bodyHash)).pipe(
      mergeMap((stored) => {
        const restaurantId = ctx().restaurantId ?? 'public';
        if (stored) {
          res.status(stored.status);
          res.setHeader('Idempotent-Replay', 'true');
          return of(stored.response);
        }
        return next.handle().pipe(
          mergeMap((body) =>
            from(
              this.prisma.base.idempotencyRecord.update({
                where: { restaurantId_key: { restaurantId, key } },
                data: { status: this.statusOf(context, req), response: JSON.parse(JSON.stringify(body ?? null)) },
              }),
            ).pipe(mergeMap(() => of(body))),
          ),
          catchError((err) =>
            from(this.prisma.base.idempotencyRecord.deleteMany({ where: { restaurantId, key } })).pipe(
              mergeMap(() => throwError(() => err)),
            ),
          ),
        );
      }),
    );
  }

  private statusOf(context: ExecutionContext, req: Request): number {
    const code = this.reflector.get<number>('__httpCode__', context.getHandler());
    return code ?? (req.method === 'POST' ? 201 : 200);
  }

  /** Returns the stored response when the key was already processed, null when we may run. */
  private async reserve(key: string, scope: string, bodyHash: string) {
    const restaurantId = ctx().restaurantId ?? 'public';
    try {
      await this.prisma.base.idempotencyRecord.create({
        data: { restaurantId, key, scope, bodyHash, status: 0, response: {} },
      });
      return null;
    } catch (err) {
      if (!isPrismaError(err, 'P2002')) throw err;
      const existing = await this.prisma.base.idempotencyRecord.findUnique({
        where: { restaurantId_key: { restaurantId, key } },
      });
      if (!existing) throw new DomainError('REQUEST_IN_PROGRESS');
      if (existing.bodyHash !== bodyHash) throw new DomainError('IDEMPOTENCY_KEY_REUSED');
      if (existing.status === 0) throw new DomainError('REQUEST_IN_PROGRESS');
      return { status: existing.status, response: existing.response };
    }
  }
}
