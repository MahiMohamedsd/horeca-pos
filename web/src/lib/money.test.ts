import { describe, expect, it } from 'vitest';
import { countTotal, formatMoney, parseAmount } from './money';

describe('money', () => {
  it('formats amounts like the receipts', () => {
    expect(formatMoney(1250, 'fr')).toBe('1 250,00');
    expect(formatMoney(1250, 'ar')).toBe('\u20661 250,00\u2069');
    expect(parseAmount(formatMoney(1250, 'ar'))).toBe(1250);
    expect(formatMoney(1250.5, 'en')).toBe('1,250.50');
    expect(formatMoney(null, 'fr')).toBe('');
  });

  it('adds counted notes exactly', () => {
    expect(countTotal({ '2000': 1, '500': 2, '5': 3 })).toBe(3015);
    expect(countTotal({})).toBe(0);
  });

  it('reads amounts typed in any common style', () => {
    expect(parseAmount('1 250,5')).toBe(1250.5);
    expect(parseAmount('1250.50')).toBe(1250.5);
    expect(parseAmount('1,250.50')).toBe(1250.5);
    expect(parseAmount('abc')).toBeNull();
    expect(parseAmount('')).toBeNull();
  });
});
