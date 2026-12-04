package com.horeca.pos.ordering;

import com.horeca.pos.common.Money;
import java.math.BigDecimal;
import java.math.RoundingMode;

/**
 * A percentage or a fixed amount: the shape of both promotions (PRO-01) and partner
 * commissions (EXT-05).
 */
public record Rate(Kind kind, BigDecimal value) {

    public enum Kind { PERCENT, FIXED }

    /**
     * The amount this rate represents on {@code base}: a percentage of it, or the fixed
     * amount capped at the base (a discount never makes a bill negative).
     */
    public BigDecimal on(BigDecimal base) {
        BigDecimal raw = kind == Kind.PERCENT
            ? base.multiply(value).divide(BigDecimal.valueOf(100), 2, RoundingMode.HALF_UP)
            : value;
        return Money.of(raw.min(base).max(BigDecimal.ZERO));
    }
}
