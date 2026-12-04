/**
 * Who is signed in, and the restaurant they work for. Loaded once at start-up from /api/me
 * and /api/restaurant, then shared with every screen through context.
 */
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api } from '../lib/api';
import { session, type Me } from '../lib/session';

export interface RestaurantSettings {
  name: string;
  address?: string;
  phone?: string;
  logoUrl?: string;
  primaryColor?: string;
  defaultLanguage: string;
  currency: string;
  paymentMethods: string[];
  receiptFooter?: string;
}

export interface MyRestaurant {
  id: string;
  name: string;
  status: string;
  licenceStatus: string;
  licenceValidUntil?: string;
  features: string[];
  settings: RestaurantSettings;
}

interface AuthState {
  me: Me | null;
  restaurant: MyRestaurant | null;
  ready: boolean;
  signIn(username: string, password: string): Promise<Me>;
  signOut(): void;
  refreshRestaurant(): Promise<void>;
  /** Whether the restaurant's subscription includes an optional feature (STOCK, REPORTS_PLUS...). */
  has(feature: string): boolean;
}

const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [restaurant, setRestaurant] = useState<MyRestaurant | null>(null);
  const [ready, setReady] = useState(false);

  const load = useCallback(async () => {
    if (!session.token()) {
      setMe(null);
      setRestaurant(null);
      setReady(true);
      return;
    }
    try {
      const m = await api<Me>('GET', '/api/me');
      setMe(m);
      setRestaurant(m.restaurantId ? await api<MyRestaurant>('GET', '/api/restaurant').catch(() => null) : null);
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

  // The restaurant's colour becomes the brand colour of every screen.
  useEffect(() => {
    const colour = restaurant?.settings.primaryColor;
    if (colour) document.documentElement.style.setProperty('--brand', colour);
    else document.documentElement.style.removeProperty('--brand');
  }, [restaurant]);

  const signIn = useCallback(async (username: string, password: string) => {
    const r = await api<{ token: string; expiresAt: string }>('POST', '/api/auth/login', { username, password });
    session.save(r.token, r.expiresAt);
    const m = await api<Me>('GET', '/api/me');
    return m;
  }, []);

  const value: AuthState = {
    me,
    restaurant,
    ready,
    signIn,
    signOut: () => session.clear(),
    refreshRestaurant: async () => setRestaurant(await api<MyRestaurant>('GET', '/api/restaurant')),
    has: (f) => restaurant?.features.includes(f) ?? false,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useAuth outside AuthProvider');
  return ctx;
}
