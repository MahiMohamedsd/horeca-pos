import { DomainError } from './errors.js';
import type { Tx } from './prisma.service.js';

/**
 * Next number of a per-restaurant counter (bill, order, payment, purchase…), without gaps:
 * the counter row is locked by the UPDATE until the transaction ends.
 */
export async function nextNumber(tx: Tx, restaurantId: string, name: string): Promise<number> {
  const rows = await tx.$queryRaw<{ value: number }[]>`
    INSERT INTO "Counter" ("restaurantId", "name", "value") VALUES (${restaurantId}, ${name}, 1)
    ON CONFLICT ("restaurantId", "name") DO UPDATE SET "value" = "Counter"."value" + 1
    RETURNING "value"`;
  return Number(rows[0].value);
}

/**
 * Locks a bill row until the end of the transaction (SELECT … FOR UPDATE), so two payments
 * or an order and a payment on the same bill are processed one after the other.
 */
export async function lockBill(tx: Tx, restaurantId: string, billId: string) {
  const locked = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "Bill" WHERE "id" = ${billId} AND "restaurantId" = ${restaurantId} FOR UPDATE`;
  if (locked.length === 0) throw new DomainError('NOT_FOUND');
  return tx.bill.findUniqueOrThrow({ where: { id: billId } });
}

/** Locks the open till session of the restaurant (one per restaurant). */
export async function lockOpenRegister(tx: Tx, restaurantId: string) {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "RegisterSession" WHERE "restaurantId" = ${restaurantId} AND "status" = 'OPEN' FOR UPDATE`;
  if (rows.length === 0) throw new DomainError('REGISTER_NOT_OPEN');
  return tx.registerSession.findUniqueOrThrow({ where: { id: rows[0].id }, include: { pieces: true } });
}
