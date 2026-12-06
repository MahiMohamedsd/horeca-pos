/**
 * The signed-in account.
 *
 * The short access token (15 min) is kept in localStorage so a tablet survives a reload; the
 * long refresh token lives in an HttpOnly cookie the page cannot read. Everything else
 * (permissions, restaurant, options) is re-read from /auth/me, so a permission removed by the
 * manager applies at once (AT-19).
 */
export interface Me {
  user: { id: string; username: string; fullName: string; hasPin: boolean };
  restaurant: { id: string; name: string; status: string; currency: string } | null;
  platform: boolean;
  permissions: string[];
  features: string[];
  licence: { writable: boolean } | null;
}

interface Stored {
  token: string;
  expiresAt: number;
}

const KEY = 'horeca.session';
const listeners = new Set<() => void>();

function read(): Stored | null {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? 'null') as Stored | null;
  } catch {
    return null;
  }
}

export const session = {
  token(): string | null {
    return read()?.token ?? null;
  },
  expired(): boolean {
    const s = read();
    return !s || s.expiresAt <= Date.now() + 15_000;
  },
  save(token: string, expiresInSeconds: number, notify = true): void {
    try {
      localStorage.setItem(KEY, JSON.stringify({ token, expiresAt: Date.now() + expiresInSeconds * 1000 }));
    } catch {
      /* private mode: the session lasts as long as the page */
    }
    if (notify) listeners.forEach((l) => l());
  },
  clear(): void {
    try {
      localStorage.removeItem(KEY);
    } catch {
      /* ignore */
    }
    listeners.forEach((l) => l());
  },
  /** Called when the user signs in or out (or the session is rejected). */
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};

/** Does the account hold this permission (module.action)? The server checks again on every call. */
export function can(me: Me | null, permission: string): boolean {
  return !!me?.permissions.includes(permission);
}

/** Takes orders at the tables (waiter screen). */
export const takesOrders = (me: Me) => can(me, 'tables.open') || can(me, 'orders.create');
/** Holds the till (cashier screen). */
export function canCash(me: Me): boolean {
  return can(me, 'payments.cash') || can(me, 'payments.card');
}
/** Sees the back office (any management permission). */
export const managesRestaurant = (me: Me) =>
  ['reports.view', 'catalog.manage', 'space.manage', 'users.manage', 'stock.view', 'finance.manage', 'printers.manage', 'promo.manage', 'reservations.manage']
    .some((p) => can(me, p));

/** Which screen an account lands on after signing in (unified app: by permissions, not by role). */
export function homeOf(me: Me): string {
  if (me.platform) return '/platform';
  if (can(me, 'reports.view')) return '/admin';
  if (canCash(me)) return '/pos';
  if (takesOrders(me)) return '/server';
  return '/admin';
}
