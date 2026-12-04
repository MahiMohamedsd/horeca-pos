/**
 * Guards the translations: every language has exactly the same keys, every key used in the
 * code exists, and every backend error code has a message. A missing translation therefore
 * fails `npm test` instead of showing a raw key to a customer.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ar } from './ar';
import { en } from './en';
import { fr } from './fr';

const SRC = join(__dirname, '..');

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.tsx?$/.test(name) && !name.endsWith('.test.ts') ? [path] : [];
  });
}

describe('translations', () => {
  it('have the same keys in every language', () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(fr).sort());
    expect(Object.keys(ar).sort()).toEqual(Object.keys(fr).sort());
  });

  it('have no empty text', () => {
    for (const dict of [fr, en, ar]) {
      expect(Object.entries(dict).filter(([, v]) => !v.trim())).toEqual([]);
    }
  });

  it('cover every key written in the code', () => {
    const used = new Set<string>();
    for (const file of sources(SRC)) {
      for (const m of readFileSync(file, 'utf8').matchAll(/\bt\('([a-zA-Z0-9_.]+)'/g)) used.add(m[1]);
    }
    expect([...used].filter((k) => !(k in fr))).toEqual([]);
  });

  it('cover every value of the families built at run time', () => {
    const families: Record<string, string[]> = {
      channel: ['DINE_IN', 'TAKEAWAY', 'PHONE', 'SOCIAL', 'PLATFORM'],
      method: ['CASH', 'CARD', 'ONLINE', 'PLATFORM', 'QR'],
      role: ['SUPER_ADMIN', 'PLATFORM_SUPPORT', 'MANAGER', 'CASHIER', 'SERVER'],
      'pay.status': ['PENDING', 'CONFIRMED', 'FAILED'],
      'print.status': ['PENDING', 'CLAIMED', 'PRINTED', 'ERROR', 'UNKNOWN'],
      notif: ['ONLINE_PAYMENT', 'STOCK_OUT', 'LOW_STOCK', 'MANUAL_CHECK', 'PRINT_INCIDENT'],
      'reports.kind': ['finance', 'sales', 'items', 'servers', 'cash', 'stock', 'losses', 'purchases', 'expenses', 'partners'],
      movement: ['RECEIPT', 'CONSUMPTION', 'PRODUCTION_IN', 'PRODUCTION_OUT', 'RETURN', 'LOSS', 'INVENTORY_ADJUST', 'SUPPLIER_RETURN'],
      unit: ['G', 'KG', 'ML', 'CL', 'L', 'UNIT'],
      error: ['UNAUTHENTICATED', 'ACCESS_DENIED', 'NOT_FOUND', 'LICENSE_INVALID', 'FEATURE_UNAVAILABLE', 'VALIDATION_FAILED',
        'CONFLICT', 'STOCK_INSUFFICIENT', 'ORDER_CONFLICT', 'PAYMENT_CONFLICT', 'CHANGE_UNAVAILABLE', 'TOO_MANY_ATTEMPTS', 'NETWORK'],
    };
    const missing = Object.entries(families).flatMap(([prefix, values]) => values.map((v) => `${prefix}.${v}`)).filter((k) => !(k in fr));
    expect(missing).toEqual([]);
  });
});
