package com.horeca.pos.common;

import java.math.BigDecimal;
import java.math.RoundingMode;

/**
 * Money rules (SRS data invariants): amounts are exact decimals with two places, never
 * floating point. The currency is the restaurant's (DZD in V1) and is not stored per amount.
 */
public final class Money {
    private Money() {}

    /** Zero with the money scale. */
    public static final BigDecimal ZERO = BigDecimal.ZERO.setScale(2);

    /** Rounds to two decimals, half up (the usual cash rounding). */
    public static BigDecimal of(BigDecimal value) {
        return value.setScale(2, RoundingMode.HALF_UP);
    }

    /** Converts a whole number of dinars. */
    public static BigDecimal of(long value) {
        return BigDecimal.valueOf(value).setScale(2);
    }
}
