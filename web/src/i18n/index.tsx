/**
 * Translations and text direction (FR / EN / AR, TRV-06).
 *
 * - Keys are short dotted names ("pos.pay"); each language file has exactly the same keys,
 *   which a unit test checks (i18n.test.ts), so a missing translation fails the build.
 * - Placeholders use braces: t('bill.number', { n: 12 }).
 * - Arabic switches the whole document to right-to-left. Layouts use CSS logical properties
 *   (margin-inline-start...), so they mirror without per-language CSS.
 * - Backend error codes are translated with the "error." prefix; unknown codes fall back to
 *   a generic message rather than showing English from the server.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { ar } from './ar';
import { en } from './en';
import { fr } from './fr';
import { ApiError } from '../lib/api';

export type Lang = 'fr' | 'en' | 'ar';
export const LANGS: Lang[] = ['fr', 'en', 'ar'];
export const DICTS: Record<Lang, Record<string, string>> = { fr, en, ar };

const KEY = 'horeca.lang';

export interface I18n {
  lang: Lang;
  dir: 'ltr' | 'rtl';
  setLang(lang: Lang): void;
  /** Translates a key, filling {placeholders}. Shows the key itself if it is missing. */
  t(key: string, params?: Record<string, string | number>): string;
  /** Human message for any error, using the backend code when there is one. */
  error(e: unknown): string;
}

const Ctx = createContext<I18n | null>(null);

function initialLang(fallback?: string): Lang {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved && (LANGS as string[]).includes(saved)) return saved as Lang;
  } catch {
    /* ignore */
  }
  if (fallback && (LANGS as string[]).includes(fallback)) return fallback as Lang;
  const nav = (navigator.language || 'fr').slice(0, 2);
  return (LANGS as string[]).includes(nav) ? (nav as Lang) : 'fr';
}

export function translate(lang: Lang, key: string, params?: Record<string, string | number>): string {
  const text = DICTS[lang][key] ?? DICTS.fr[key] ?? key;
  return params ? text.replace(/\{(\w+)\}/g, (_, p: string) => String(params[p] ?? `{${p}}`)) : text;
}

/**
 * Provides the language to the screens.
 *
 * @param defaultLang language to use when the person never chose one (the table QR page
 *                    passes the restaurant's language)
 * @param persist     whether a choice is remembered on this device (false on customer phones
 *                    would also be acceptable; we keep it so a returning customer keeps theirs)
 */
export function I18nProvider({ children, defaultLang }: { children: ReactNode; defaultLang?: string }) {
  const [lang, setLangState] = useState<Lang>(() => initialLang(defaultLang));
  const dir = lang === 'ar' ? 'rtl' : 'ltr';

  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = dir;
  }, [lang, dir]);

  const setLang = useCallback((l: Lang) => {
    try {
      localStorage.setItem(KEY, l);
    } catch {
      /* ignore */
    }
    setLangState(l);
  }, []);

  const value = useMemo<I18n>(() => {
    const t = (key: string, params?: Record<string, string | number>) => translate(lang, key, params);
    const error = (e: unknown) => {
      if (e instanceof ApiError) {
        const known = DICTS[lang][`error.${e.code}`];
        if (e.code === 'VALIDATION_FAILED' && Object.keys(e.fields).length) {
          return `${t('error.VALIDATION_FAILED')} (${Object.keys(e.fields).join(', ')})`;
        }
        return known ?? t('error.generic');
      }
      return t('error.generic');
    };
    return { lang, dir, setLang, t, error };
  }, [lang, dir, setLang]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useI18n(): I18n {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useI18n outside I18nProvider');
  return ctx;
}
