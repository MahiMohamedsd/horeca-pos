import { IsIn, IsInt, Max, Min } from 'class-validator';
import { DomainError } from '../common/errors.js';

/** Notes and coins accepted at the till, in DA (CAI-02). */
export const DENOMINATIONS = [2000, 1000, 500, 200, 100, 50, 20, 10, 5] as const;

/** One kind of piece and how many of it: { value: 1000, quantity: 2 } = two 1000 DA notes. */
export class PieceDto {
  @IsIn(DENOMINATIONS as unknown as number[]) value: number;
  @IsInt() @Min(0) @Max(1000) quantity: number;
}

export type Pieces = Map<number, number>;

export function toPieces(list: { value: number; quantity: number }[] | undefined): Pieces {
  const m: Pieces = new Map();
  for (const p of list ?? []) {
    if (!(DENOMINATIONS as readonly number[]).includes(p.value)) throw new DomainError('VALIDATION_FAILED', { reason: 'UNKNOWN_DENOMINATION', value: p.value });
    if (p.quantity > 0) m.set(p.value, (m.get(p.value) ?? 0) + p.quantity);
  }
  return m;
}

export const totalOf = (p: Pieces) => [...p].reduce((s, [v, q]) => s + v * q, 0);
export const countOf = (p: Pieces) => [...p.values()].reduce((s, q) => s + q, 0);
export const asObject = (p: Pieces) => Object.fromEntries([...p].filter(([, q]) => q > 0).sort((a, b) => b[0] - a[0]).map(([v, q]) => [String(v), q]));
export const fromObject = (o: unknown): Pieces => new Map(Object.entries((o ?? {}) as Record<string, number>).map(([v, q]) => [Number(v), q]));

export function addPieces(a: Pieces, b: Pieces, sign: 1 | -1 = 1): Pieces {
  const m = new Map(a);
  for (const [v, q] of b) m.set(v, (m.get(v) ?? 0) + sign * q);
  return m;
}

/**
 * Exact change with the fewest pieces, using only what is physically in the drawer (design pack §7.2).
 * Bounded knapsack over amounts in DA: best[a] = fewest pieces that make exactly a.
 * Each denomination is used at most as many times as there are pieces of it.
 * Returns null when no combination gives the exact amount → CHANGE_IMPOSSIBLE, manager intervention.
 */
export function exactChange(change: number, drawer: Pieces): Pieces | null {
  if (!Number.isInteger(change) || change < 0) return null;
  if (change === 0) return new Map();
  const INF = Number.MAX_SAFE_INTEGER;
  const best = new Array<number>(change + 1).fill(INF);
  // used[i][a] = how many pieces of values[i] in the best way to make a, after considering values[0..i]
  const values = [...drawer.keys()].filter((v) => (drawer.get(v) ?? 0) > 0 && v <= change).sort((a, b) => b - a);
  const used: Int32Array[] = [];
  best[0] = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    const max = drawer.get(v)!;
    const next = best.slice();
    const u = new Int32Array(change + 1);
    for (let a = v; a <= change; a++) {
      // take k pieces of v on top of the best from earlier denominations
      for (let k = 1; k <= max && k * v <= a; k++) {
        const prev = best[a - k * v];
        if (prev !== INF && prev + k < next[a]) {
          next[a] = prev + k;
          u[a] = k;
        }
      }
    }
    for (let a = 0; a <= change; a++) best[a] = next[a];
    used.push(u);
  }
  if (best[change] === INF) return null;
  const out: Pieces = new Map();
  let a = change;
  for (let i = values.length - 1; i >= 0 && a > 0; i--) {
    const k = used[i][a];
    if (k > 0) {
      out.set(values[i], k);
      a -= k * values[i];
    }
  }
  return a === 0 ? out : null;
}
