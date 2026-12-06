import type { BillMode, BillStatus } from '../generated/prisma/enums.js';
import { DomainError } from '../common/errors.js';
import { D, Decimal, money } from '../common/money.js';
import type { Tx } from '../common/prisma.service.js';

/**
 * Bill state machine (design pack Figure 7, §8.10). Any move not listed is refused.
 * Going to AMOUNT mode is one way.
 */
const BILL_MOVES: Record<BillStatus, BillStatus[]> = {
  OPEN: ['OPEN', 'PARTLY_PAID_ITEMS', 'PARTLY_PAID_AMOUNT', 'PAID', 'CLOSED', 'CLOSED_WITH_LOSS'],
  PARTLY_PAID_ITEMS: ['PARTLY_PAID_ITEMS', 'PARTLY_PAID_AMOUNT', 'PAID', 'CLOSED_WITH_LOSS'],
  PARTLY_PAID_AMOUNT: ['PARTLY_PAID_AMOUNT', 'PAID', 'CLOSED_WITH_LOSS'],
  PAID: ['PAID', 'PARTLY_PAID_ITEMS', 'PARTLY_PAID_AMOUNT', 'CLOSED'],
  CLOSED: [],
  CLOSED_WITH_LOSS: [],
};

export function assertMove(from: BillStatus, to: BillStatus) {
  if (!BILL_MOVES[from].includes(to)) throw new DomainError('INVALID_STATE', { from, to });
}

export function isClosed(status: BillStatus) {
  return status === 'CLOSED' || status === 'CLOSED_WITH_LOSS';
}

/** Status that follows from the mode and the amounts (never set by hand). */
export function statusFor(mode: BillMode, total: Decimal, paid: Decimal): BillStatus {
  if (paid.lte(0)) return total.lte(0) ? 'OPEN' : 'OPEN';
  if (paid.gte(total)) return 'PAID';
  return mode === 'AMOUNT' ? 'PARTLY_PAID_AMOUNT' : 'PARTLY_PAID_ITEMS';
}

/**
 * Recomputes subtotal, discount and total from the lines (quantity − cancelled) and the promo,
 * then the status. Called inside the transaction after any change to lines, promo or payments.
 */
export async function recalcBill(tx: Tx, billId: string) {
  const bill = await tx.bill.findUniqueOrThrow({ where: { id: billId }, include: { lines: true } });
  const subtotal = money(
    bill.lines.reduce((acc, l) => acc.plus(D(l.unitPrice).times(l.quantity - l.cancelledQty)), new Decimal(0)),
  );
  let discount = new Decimal(0);
  if (bill.promoCodeId) {
    const promo = await tx.promoCode.findUnique({ where: { id: bill.promoCodeId } });
    if (promo) {
      discount = promo.kind === 'PERCENT' ? money(subtotal.times(promo.value).div(100)) : money(Decimal.min(promo.value, subtotal));
    }
  }
  const total = money(subtotal.minus(discount));
  const paid = D(bill.paidAmount).minus(bill.refunded);
  const status = isClosed(bill.status) ? bill.status : statusFor(bill.mode, total, paid);
  if (!isClosed(bill.status)) assertMove(bill.status, status);
  return tx.bill.update({
    where: { id: billId },
    data: { subtotal, discount, total, status, version: { increment: 1 } },
  });
}

/** Balance still to pay. */
export const balanceOf = (b: { total: Decimal | string; paidAmount: Decimal | string; refunded: Decimal | string }) =>
  money(D(b.total).minus(D(b.paidAmount).minus(b.refunded)));

/** Public shape of a bill for screens and the QR page. */
export function billView(bill: {
  id: string; number: number; channel: string; mode: string; status: string; subtotal: Decimal; discount: Decimal;
  total: Decimal; paidAmount: Decimal; refunded: Decimal; version: number; sessionId: string | null;
  lines?: { id: string; orderId?: string; itemName: string; variantName: string; quantity: number; cancelledQty: number; paidQty: number; unitPrice: Decimal; note: string | null; options: unknown }[];
}) {
  return {
    id: bill.id,
    number: bill.number,
    channel: bill.channel,
    mode: bill.mode,
    status: bill.status,
    subtotal: bill.subtotal.toFixed(2),
    discount: bill.discount.toFixed(2),
    total: bill.total.toFixed(2),
    paid: D(bill.paidAmount).minus(bill.refunded).toFixed(2),
    balance: balanceOf(bill).toFixed(2),
    version: bill.version,
    lines: (bill.lines ?? []).map((l) => ({
      id: l.id,
      orderId: l.orderId,
      item: l.itemName,
      variant: l.variantName,
      quantity: l.quantity,
      cancelled: l.cancelledQty,
      paid: l.paidQty,
      unpaid: l.quantity - l.cancelledQty - l.paidQty,
      unitPrice: D(l.unitPrice).toFixed(2),
      note: l.note,
      options: l.options,
    })),
  };
}
