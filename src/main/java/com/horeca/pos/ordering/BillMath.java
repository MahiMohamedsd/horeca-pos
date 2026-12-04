package com.horeca.pos.ordering;

import com.horeca.pos.common.Money;
import java.math.BigDecimal;
import java.util.Collection;

/**
 * Amounts of a bill, computed from its lines and its money fields (never stored, so they
 * cannot drift). PAY-01: total, discount, paid, refunded and remaining balance.
 *
 * <pre>
 *   gross    = sum of active lines at menu price
 *   discount = promotion applied on gross (0 without promotion)
 *   net      = gross - discount                  what the customer owes
 *   balance  = net - paid - pending              what can still be paid now
 * </pre>
 * Refunds give money back without reopening the balance: what was paid stays paid (REM-01).
 */
public final class BillMath {

    private BillMath() {}

    public record Totals(BigDecimal gross, BigDecimal discount, BigDecimal net, BigDecimal paid, BigDecimal pending,
                         BigDecimal refunded, BigDecimal balance) {

        /** Net amount per gross amount: 1 without discount, 0.9 with 10% off. */
        public BigDecimal netRatio() {
            return gross.signum() == 0 ? BigDecimal.ONE : net.divide(gross, 10, java.math.RoundingMode.HALF_UP);
        }
    }

    /** Amount of all active (not cancelled) units at menu price. */
    public static BigDecimal total(Collection<OrderLine> lines) {
        return Money.of(lines.stream().map(OrderLine::activeAmount).reduce(BigDecimal.ZERO, BigDecimal::add));
    }

    public static Totals totals(Bill bill, Collection<OrderLine> lines) {
        BigDecimal gross = total(lines);
        BigDecimal discount = bill.discount() == null ? Money.ZERO : bill.discount().on(gross);
        BigDecimal net = gross.subtract(discount);
        BigDecimal balance = net.subtract(bill.getPaidAmount()).subtract(bill.getPendingAmount());
        return new Totals(gross, discount, net, Money.of(bill.getPaidAmount()), Money.of(bill.getPendingAmount()),
            Money.of(bill.getRefundedAmount()), balance.signum() < 0 ? Money.ZERO : Money.of(balance));
    }
}
