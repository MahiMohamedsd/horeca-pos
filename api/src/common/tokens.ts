import { createHash, randomBytes, randomInt } from 'node:crypto';
import jwt from 'jsonwebtoken';
import type { AuthUser } from './decorators.js';

const secret = () => {
  const s = process.env.JWT_SECRET;
  if (!s || s.length < 32) throw new Error('JWT_SECRET must be set (32+ characters)');
  return s;
};

export const ACCESS_TTL_SECONDS = 15 * 60;
export const REFRESH_TTL_DAYS = 14;

export function signAccess(user: AuthUser): string {
  return jwt.sign(
    { sub: user.id, rid: user.restaurantId, un: user.username, fn: user.fullName, dev: user.deviceId },
    secret(),
    { expiresIn: ACCESS_TTL_SECONDS, algorithm: 'HS256' },
  );
}

export function verifyAccess(token: string): AuthUser | null {
  try {
    const p = jwt.verify(token, secret(), { algorithms: ['HS256'] }) as Record<string, any>;
    return { id: p.sub, restaurantId: p.rid ?? null, username: p.un, fullName: p.fn, deviceId: p.dev };
  } catch {
    return null;
  }
}

/** Random opaque token (refresh tokens, device tokens, bridge tokens, QR tokens). */
export const randomToken = (bytes = 32): string => randomBytes(bytes).toString('base64url');

/** One-way hash for opaque tokens stored in the database. */
export const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');

/** Activation code shown once to Evolvit IT: XXXX-XXXX-XXXX, no ambiguous letters. */
export function activationCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const part = () => Array.from({ length: 4 }, () => alphabet[randomInt(alphabet.length)]).join('');
  return `${part()}-${part()}-${part()}`;
}
