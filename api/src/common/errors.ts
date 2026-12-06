import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  Logger,
} from '@nestjs/common';
import type { Response } from 'express';

/**
 * Every business error has a stable code. The POS translates the code (FR/EN/AR);
 * the message is only a hint for developers. See design pack §9.1.
 */
export const ERROR_STATUS = {
  VALIDATION_FAILED: 400,
  IDEMPOTENCY_KEY_REQUIRED: 400,
  UNAUTHENTICATED: 401,
  LICENCE_INACTIVE: 402,
  FEATURE_NOT_SUBSCRIBED: 402,
  PERMISSION_DENIED: 403,
  NOT_FOUND: 404,
  STOCK_INSUFFICIENT: 409,
  BILL_IN_AMOUNT_MODE: 409,
  CANCEL_BELOW_PAID: 409,
  AMOUNT_EXCEEDS_BALANCE: 409,
  CASH_INSUFFICIENT: 409,
  CHANGE_IMPOSSIBLE: 409,
  REGISTER_NOT_OPEN: 409,
  REGISTER_ALREADY_OPEN: 409,
  PAYMENT_IN_PROGRESS: 409,
  BILL_NOT_SETTLED: 409,
  INVALID_STATE: 409,
  VERSION_CONFLICT: 409,
  REQUEST_IN_PROGRESS: 409,
  PROMO_AFTER_PAYMENT: 409,
  ALREADY_EXISTS: 409,
  OVERRIDE_INVALID: 409,
  CODE_INVALID: 422,
  PROMO_INVALID: 422,
  IDEMPOTENCY_KEY_REUSED: 422,
  UNIT_INCOMPATIBLE: 422,
  RECIPE_CYCLE: 422,
  CODE_LOCKED: 423,
  RATE_LIMITED: 429,
  PROVIDER_UNAVAILABLE: 502,
} as const;

export type ErrorCode = keyof typeof ERROR_STATUS;

const MESSAGES: Partial<Record<ErrorCode, string>> = {
  VALIDATION_FAILED: 'Input does not match the expected shape',
  UNAUTHENTICATED: 'Sign-in required',
  LICENCE_INACTIVE: 'The licence of this restaurant is not active',
  FEATURE_NOT_SUBSCRIBED: 'This option is not part of the subscription',
  PERMISSION_DENIED: 'This account is not allowed to do this',
  NOT_FOUND: 'Not found',
  STOCK_INSUFFICIENT: 'Not enough stock for this order',
  BILL_IN_AMOUNT_MODE: 'This bill is paid by amount; items can no longer be selected',
  CANCEL_BELOW_PAID: 'Cancelling would bring the total below the amount already paid; use a refund',
  AMOUNT_EXCEEDS_BALANCE: 'Amount above the remaining balance',
  CASH_INSUFFICIENT: 'Cash received is below the amount to pay',
  CHANGE_IMPOSSIBLE: 'Exact change cannot be given from the drawer; manager intervention needed',
  REGISTER_NOT_OPEN: 'No open till session',
  REGISTER_ALREADY_OPEN: 'A till session is already open',
  PAYMENT_IN_PROGRESS: 'A payment is still pending on this bill',
  BILL_NOT_SETTLED: 'The bill still has a balance',
  INVALID_STATE: 'This action is not possible in the current state',
  VERSION_CONFLICT: 'Changed by someone else meanwhile; reload',
  REQUEST_IN_PROGRESS: 'The same request is already being processed',
  CODE_INVALID: 'Invalid code',
  CODE_LOCKED: 'Too many attempts; code locked',
  IDEMPOTENCY_KEY_REUSED: 'Same Idempotency-Key used with a different request',
  RATE_LIMITED: 'Too many attempts; try again later',
};

export class DomainError extends Error {
  constructor(
    readonly code: ErrorCode,
    readonly details?: unknown,
  ) {
    super(MESSAGES[code] ?? code);
  }
  get status(): number {
    return ERROR_STATUS[this.code];
  }
}

export interface ErrorBody {
  code: string;
  message: string;
  details?: unknown;
  requestId?: string;
}

/** Turns every error into the single error shape of the API. */
@Catch()
export class AllErrorsFilter implements ExceptionFilter {
  private readonly log = new Logger('Errors');

  catch(err: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    const requestId = res.locals?.requestId as string | undefined;
    let status = 500;
    let body: ErrorBody = { code: 'INTERNAL', message: 'Unexpected error', requestId };

    if (err instanceof DomainError) {
      status = err.status;
      body = { code: err.code, message: err.message, details: err.details, requestId };
    } else if (err instanceof HttpException) {
      status = err.getStatus();
      const r = err.getResponse() as { message?: unknown };
      if (status === 400) body = { code: 'VALIDATION_FAILED', message: 'Input does not match the expected shape', details: r?.message, requestId };
      else if (status === 404) body = { code: 'NOT_FOUND', message: 'Not found', requestId };
      else if (status === 401) body = { code: 'UNAUTHENTICATED', message: 'Sign-in required', requestId };
      else if (status === 403) body = { code: 'PERMISSION_DENIED', message: 'Not allowed', requestId };
      else body = { code: 'HTTP_' + status, message: err.message, requestId };
    } else if (isPrismaError(err, 'P2002')) {
      status = 409;
      body = { code: 'ALREADY_EXISTS', message: 'Already exists', requestId };
    } else if (isPrismaError(err, 'P2025')) {
      status = 404;
      body = { code: 'NOT_FOUND', message: 'Not found', requestId };
    } else {
      this.log.error(err instanceof Error ? err.stack : String(err));
    }
    res.status(status).json(body);
  }
}

export function isPrismaError(err: unknown, code: string): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: string }).code === code;
}

export function notFound(): never {
  throw new DomainError('NOT_FOUND');
}
