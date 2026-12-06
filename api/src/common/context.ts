import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Request context, available anywhere during a request without passing it around.
 * restaurantId is set from the signed JWT (staff) or from the table QR (public portal).
 * The tenant Prisma extension reads it to filter every query (design pack ADR-03, §8.8).
 */
export interface RequestContext {
  restaurantId?: string | null;
  userId?: string;
  requestId?: string;
}

export const als = new AsyncLocalStorage<RequestContext>();

export function ctx(): RequestContext {
  return als.getStore() ?? {};
}

/** Sets the restaurant for the rest of the current request (QR portal, bridge). */
export function setRestaurant(restaurantId: string): void {
  const store = als.getStore();
  if (store) store.restaurantId = restaurantId;
}

/** Runs fn with a given restaurant context (seed scripts, tests, background work). */
export function withRestaurant<T>(restaurantId: string | null, fn: () => Promise<T>): Promise<T> {
  return als.run({ restaurantId }, fn);
}
