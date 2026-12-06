import { Decimal } from '@prisma/client/runtime/client';

/** Money and quantities are exact decimals, never floating point (ADR-04). */
export { Decimal };

export type DecimalLike = Decimal | string | number;

export const D = (v: DecimalLike | null | undefined): Decimal => new Decimal(v ?? 0);

export const sum = (values: DecimalLike[]): Decimal =>
  values.reduce<Decimal>((acc, v) => acc.plus(D(v)), new Decimal(0));

/** Rounds to 2 decimals (DA, centimes). */
export const money = (v: DecimalLike): Decimal => D(v).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

/** JSON-friendly string with 2 decimals. */
export const fmt = (v: DecimalLike | null | undefined): string => money(v ?? 0).toFixed(2);
