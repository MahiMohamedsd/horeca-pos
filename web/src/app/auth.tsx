/**
 * Who is signed in, what they may do, and the restaurant they work for. Loaded from /auth/me at
 * start-up and again whenever the manager changes this account's permissions (live event).
 */
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api } from '../lib/api';
import { useLive } from '../lib/live';
import { can as canDo, session, type Me } from '../lib/session';

export interface MyRestaurant {
  id: string;
  name: string;
  status: string;
  currency: string;
  writable: boolean;
  features: string[];
}

interface AuthState {
  me: Me | null;
  restaurant: MyRestaurant | null;
  ready: boolean;
  signIn(username: string, password: string): Promise<Me>;
  signOut(): void;
  refreshRestaurant(): Promise<void>;
  /** Whether the subscription includes a paid option (STOCK, QR_PAY, PLATFORMS, ADVANCED_REPORTS). */
  has(feature: string): boolean;
  /** Whether this account holds a permission (module.action). */
  can(permission: string): boolean;
}

/** Older screen code names for the paid options → the option codes of the API. */
const FEATURE_ALIASES: Record<string, string> = {
  PURCHASES: 'STOCK', PARTNERS: 'PLATFORMS', QR_PAYMENT: 'QR_PAY', REPORTS_PLUS: 'ADVANCED_REPORTS',
};

const Ctx = createContext<AuthState | null>(null);

function LiveMe({ onChange }: { onChange(): void }) {
  useLive((n) => {
    if (n.type === 'permissions') onChange();
  });
  return null;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [ready, setReady] = useState(false);

  const load = useCallback(async () => {
    if (!session.token()) {
      setMe(null);
      setReady(true);
      return;
    }
    try {
      setMe(await api<Me>('GET', '/auth/me'));
    } catch {
      setMe(null);
    } finally {
      setReady(true);
    }
  }, []);

  useEffect(() => {
    void load();
    return session.subscribe(() => void load());
  }, [load]);

  const signIn = useCallback(async (username: string, password: string) => {
    const r = await api<{ accessToken: string; expiresIn: number }>('POST', '/auth/login', { username, password });
    session.save(r.accessToken, r.expiresIn, false);
    const m = await api<Me>('GET', '/auth/me');
    setMe(m);
    return m;
  }, []);

  const restaurant: MyRestaurant | null = me?.restaurant
    ? { ...me.restaurant, writable: !!me.licence?.writable, features: me.features }
    : null;

  const value: AuthState = {
    me,
    restaurant,
    ready,
    signIn,
    signOut: () => {
      void api('POST', '/auth/logout').catch(() => undefined).finally(() => session.clear());
    },
    refreshRestaurant: load,
    has: (f) => me?.features.includes(FEATURE_ALIASES[f] ?? f) ?? false,
    can: (p) => canDo(me, p),
  };
  return (
    <Ctx.Provider value={value}>
      {me && <LiveMe onChange={() => void load()} />}
      {children}
    </Ctx.Provider>
  );
}

export function useAuth(): AuthState {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useAuth outside AuthProvider');
  return ctx;
}
