/**
 * Amounts and numbers.
 *
 * The backend sends amounts as JSON numbers with two decimals (DZD). The screens never add
 * them up for anything that matters: totals, balances and change always come from the
 * backend. Local arithmetic is limited to previews (a cash keypad total), done in centimes to
 * avoid floating-point surprises.
 */

/** "1 250,00" in French and Arabic screens, "1,250.00" in English. Digits stay Latin, as on receipts. */
export function formatMoney(value: number | string | null | undefined, lang: string, withCurrency = false): string {
  if (value === null || value === undefined || value === '') return '';
  const n = typeof value === 'string' ? Number(value) : value;
  const text = new Intl.NumberFormat(lang === 'en' ? 'en-US' : 'fr-FR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
    .format(n)
    .replace(/ | /g, ' ');
  return withCurrency ? `${text} DA` : text;
}

/** Quantities in a reference unit: up to three decimals, no trailing zeros. */
export function formatQty(value: number | string | null | undefined, lang: string): string {
  if (value === null || value === undefined || value === '') return '';
  return new Intl.NumberFormat(lang === 'en' ? 'en-US' : 'fr-FR', { maximumFractionDigits: 3 })
    .format(Number(value))
    .replace(/ | /g, ' ');
}

/** Sum of counted notes and coins, e.g. {"2000": 1, "500": 2} → 3000. Exact (centimes). */
export function countTotal(counts: Record<string, number>): number {
  let centimes = 0;
  for (const [value, n] of Object.entries(counts)) {
    centimes += Math.round(Number(value) * 100) * (n || 0);
  }
  return centimes / 100;
}

/** Parses an amount typed by a person: accepts "1 250,5", "1250.50" and "1,250.50". */
export function parseAmount(text: string): number | null {
  const t = text.trim().replace(/[\s  ]/g, '');
  if (!t) return null;
  // The last separator is the decimal one; any other is grouping.
  const last = Math.max(t.lastIndexOf(','), t.lastIndexOf('.'));
  const normalised = last < 0 ? t : t.slice(0, last).replace(/[.,]/g, '') + '.' + t.slice(last + 1);
  const n = Number(normalised);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null;
}
