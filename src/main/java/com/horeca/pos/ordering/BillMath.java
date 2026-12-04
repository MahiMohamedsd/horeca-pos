package com.horeca.pos.ordering;

import com.horeca.pos.common.Money;
import java.math.BigDecimal;
import java.util.Collection;

/** Totals of a bill, computed from its lines (never stored, so they cannot drift). */
public final class BillMath {

    private BillMath() {}

    /** Amount of all active (not cancelled) units. */
    public static BigDecimal total(Collection<OrderLine> lines) {
        return Money.of(lines.stream().map(OrderLine::activeAmount).reduce(BigDecimal.ZERO, BigDecimal::add));
    }

    /** What is still to pay. Never negative. */
    public static BigDecimal balance(BigDecimal total, BigDecimal paid) {
        BigDecimal b = total.subtract(paid);
        return b.signum() < 0 ? Money.ZERO : Money.of(b);
    }
}
