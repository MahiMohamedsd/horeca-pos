import { DomainError } from '../common/errors.js';
import { D, Decimal, DecimalLike } from '../common/money.js';

/** Base units (STK-01): every ingredient is stored in g, ml or unit. */
export const BASE_UNITS = ['g', 'ml', 'unit'] as const;
export type BaseUnit = (typeof BASE_UNITS)[number];

const FACTORS: Record<string, { base: BaseUnit; factor: number }> = {
  g: { base: 'g', factor: 1 },
  kg: { base: 'g', factor: 1000 },
  ml: { base: 'ml', factor: 1 },
  cl: { base: 'ml', factor: 10 },
  l: { base: 'ml', factor: 1000 },
  unit: { base: 'unit', factor: 1 },
  dozen: { base: 'unit', factor: 12 },
};

export const ENTERED_UNITS = Object.keys(FACTORS);

/** Converts an entered quantity to the base unit; kg → ml is refused (UNIT_INCOMPATIBLE). */
export function toBase(qty: DecimalLike, enteredUnit: string, baseUnit: string): Decimal {
  const f = FACTORS[enteredUnit];
  if (!f || f.base !== baseUnit) throw new DomainError('UNIT_INCOMPATIBLE', { enteredUnit, baseUnit });
  return D(qty).times(f.factor);
}
