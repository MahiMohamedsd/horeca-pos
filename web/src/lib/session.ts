/**
 * The signed-in account, kept in localStorage so a tablet stays signed in across reloads
 * until the token expires (12 h by default on the backend).
 *
 * The token is the only secret kept in the browser. Everything else (role, restaurant) is
 * re-read from /api/me at start-up, so a role change or a deactivated account applies at once.
 */
export type Role = 'SUPER_ADMIN' | 'PLATFORM_SUPPORT' | 'MANAGER' | 'CASHIER' | 'SERVER';

export interface Me {
  userId: string;
  username: string;
  fullName: string;
  role: Role;
  canCash: boolean;
  restaurantId: string | null;
}

interface Stored {
  token: string;
  expiresAt: string;
}

const KEY = 'horeca.session';
const listeners = new Set<() => void>();

function read(): Stored | null {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Stored | null;
    if (!s || new Date(s.expiresAt).getTime() <= Date.now()) return null;
    return s;
  } catch {
    return null;
  }
}

export const session = {
  token(): string | null {
    return read()?.token ?? null;
  },
  save(token: string, expiresAt: string): void {
    try {
      localStorage.setItem(KEY, JSON.stringify({ token, expiresAt }));
    } catch {
      /* private mode: the session lasts as long as the page */
    }
    listeners.forEach((l) => l());
  },
  clear(): void {
    try {
      localStorage.removeItem(KEY);
    } catch {
      /* ignore */
    }
    listeners.forEach((l) => l());
  },
  /** Called when the user signs in or out (or the token is rejected). */
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};

/** Which screen each role lands on after signing in. */
export function homeOf(me: Me): string {
  switch (me.role) {
    case 'SUPER_ADMIN':
    case 'PLATFORM_SUPPORT':
      return '/platform';
    case 'MANAGER':
      return '/admin';
    case 'CASHIER':
      return '/pos';
    default:
      return '/server';
  }
}

/** Whether this account may take payments (cashier, or a manager who also holds the till). */
export function canCash(me: Me): boolean {
  return me.role === 'CASHIER' || (me.role === 'MANAGER' && me.canCash);
}
