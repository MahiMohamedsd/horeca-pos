/**
 * HTTP client for the NestJS API (/api/v1).
 *
 * Every call goes through {@link api}: it adds the access token, refreshes it with the HttpOnly
 * cookie when it is about to expire, adds an Idempotency-Key to every write (a retried request
 * is applied once), and turns any non-2xx answer into an {@link ApiError} carrying the stable
 * error code (PERMISSION_DENIED, STOCK_INSUFFICIENT, CHANGE_IMPOSSIBLE…). Screens branch on the
 * code, never on the English message.
 */
import { session } from './session';

export const API = '/api/v1';

/** Error body of the API: { code, message, details, requestId }. */
export interface ApiErrorBody {
  code: string;
  message: string;
  details?: unknown;
  requestId?: string;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

export type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

let refreshing: Promise<boolean> | null = null;

/** Gets a new access token with the refresh cookie (one call at a time). */
export function refresh(): Promise<boolean> {
  refreshing ??= fetch(`${API}/auth/refresh`, { method: 'POST', credentials: 'include' })
    .then(async (res) => {
      if (!res.ok) return false;
      const s = (await res.json()) as { accessToken: string; expiresIn: number };
      session.save(s.accessToken, s.expiresIn, false);
      return true;
    })
    .catch(() => false)
    .finally(() => (refreshing = null));
  return refreshing;
}

/**
 * Calls the API and returns the parsed JSON body (undefined for 204).
 * `path` is relative to /api/v1 (e.g. '/bills'). `key` fixes the Idempotency-Key, so a retry
 * after a network cut reuses it.
 */
export async function api<T = unknown>(method: Method, path: string, body?: unknown, key?: string): Promise<T> {
  if (session.token() && session.expired()) await refresh();
  const send = async () => {
    const headers: Record<string, string> = { Accept: 'application/json' };
    const token = session.token();
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (method !== 'GET') headers['Idempotency-Key'] = key ?? requestId();
    return fetch(API + path, { method, headers, credentials: 'include', body: body === undefined ? undefined : JSON.stringify(body) });
  };
  let res: Response;
  try {
    res = await send();
    if (res.status === 401 && session.token() && (await refresh())) res = await send();
  } catch {
    throw new ApiError(0, 'NETWORK', 'Network unreachable');
  }
  if (res.status === 401 && session.token()) session.clear();
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  const data = text ? safeJson(text) : undefined;
  if (!res.ok) {
    const e = (data ?? {}) as Partial<ApiErrorBody>;
    const details = (e.details && typeof e.details === 'object' ? e.details : {}) as Record<string, unknown>;
    throw new ApiError(res.status, e.code ?? `HTTP_${res.status}`, e.message ?? res.statusText, details);
  }
  return data as T;
}

/** Downloads a file answer (PDF, Excel) with the session token, then saves it in the browser. */
export async function download(path: string, fallbackName: string): Promise<void> {
  if (session.expired()) await refresh();
  const res = await fetch(API + path, { headers: { Authorization: `Bearer ${session.token() ?? ''}` } });
  if (!res.ok) {
    const e = safeJson(await res.text()) as Partial<ApiErrorBody> | undefined;
    throw new ApiError(res.status, e?.code ?? `HTTP_${res.status}`, e?.message ?? res.statusText);
  }
  const name = /filename="?([^";]+)"?/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? fallbackName;
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** A fresh idempotency key: the API applies a request with the same key only once. */
export function requestId(): string {
  return crypto.randomUUID();
}

/** Amounts arrive as strings with two decimals ("1250.00"); screens compute with numbers. */
export const num = (v: string | number | null | undefined): number => (v === null || v === undefined || v === '' ? 0 : Number(v));

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
