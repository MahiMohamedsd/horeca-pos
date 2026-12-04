/**
 * HTTP client for the backend API.
 *
 * Every call goes through {@link api}: it adds the session token, sends and parses JSON, and
 * turns any non-2xx answer into an {@link ApiError} carrying the backend's stable error code
 * (ACCESS_DENIED, STOCK_INSUFFICIENT, CHANGE_UNAVAILABLE...). Screens branch on the code,
 * never on the English message, and show a translated text instead.
 */
import { session } from './session';

/** Error body of the backend (see ApiErrorHandler.ApiError). */
export interface ApiErrorBody {
  code: string;
  message: string;
  fields?: Record<string, string>;
  details?: Record<string, unknown>;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fields: Record<string, string> = {},
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/**
 * Calls the API and returns the parsed JSON body (undefined for 204).
 *
 * A 401 means the token expired or was revoked: the session is cleared so the app returns to
 * the login screen. Network failures surface as ApiError code NETWORK, so the caller can tell
 * "the server said no" from "the server could not be reached" (and retry with the same
 * request id).
 */
export async function api<T = unknown>(method: Method, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  const token = session.token();
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  let res: Response;
  try {
    res = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new ApiError(0, 'NETWORK', 'Network unreachable');
  }
  if (res.status === 401 && token) {
    session.clear();
  }
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  const data = text ? safeJson(text) : undefined;
  if (!res.ok) {
    const e = (data ?? {}) as Partial<ApiErrorBody>;
    throw new ApiError(res.status, e.code ?? `HTTP_${res.status}`, e.message ?? res.statusText, e.fields ?? {}, e.details ?? {});
  }
  return data as T;
}

/** Downloads a file answer (PDF, Excel) with the session token, then saves it in the browser. */
export async function download(path: string, fallbackName: string): Promise<void> {
  const res = await fetch(path, { headers: { Authorization: `Bearer ${session.token() ?? ''}` } });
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

/** A fresh idempotency key: the backend applies a request with the same key only once. */
export function requestId(): string {
  return crypto.randomUUID();
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
