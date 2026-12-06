/**
 * Units as the API speaks them (STK-01): every ingredient is stored in a base unit (g, ml or unit);
 * purchases and counts may be entered in a bigger unit and the server converts.
 */
export type BaseUnit = 'g' | 'ml' | 'unit';

/** Units a person may type for an ingredient of each base unit. */
export const UNITS_FOR: Record<string, string[]> = { g: ['g', 'kg'], ml: ['ml', 'cl', 'l'], unit: ['unit', 'dozen'] };

export const FACTOR: Record<string, number> = { g: 1, kg: 1000, ml: 1, cl: 10, l: 1000, unit: 1, dozen: 12 };

/** Translation key of a unit ("kg" → "unit.KG"). */
export const unitKey = (u: string) => `unit.${u.toUpperCase()}`;

/** Converts a typed quantity to the base unit (for the recipe editor, which stores base units). */
export const toBase = (qty: number, unit: string) => qty * (FACTOR[unit] ?? 1);

/** Parses a number typed with a comma or a dot; NaN when empty. */
export const parseNum = (s: string) => (s.trim() === '' ? NaN : Number(s.replace(',', '.')));
