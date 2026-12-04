package com.horeca.pos.stock;

import java.math.BigDecimal;
import java.util.UUID;

/** Events of the stock module, used for notifications (STK-06, NOT-01). */
public final class StockEvents {

    private StockEvents() {}

    /**
     * A manual check found an ingredient low or out. This is a follow-up alert for the manager:
     * it never blocks sales, unlike an automatic shortage (STK-06).
     */
    public record ManualCheckAlert(UUID restaurantId, UUID ingredientId, String ingredient, String state) {}

    /**
     * A sale brought an automatically tracked ingredient to or below its alert threshold
     * (STK-06). Published inside the sale's transaction; listeners act after it commits.
     */
    public record LowStock(UUID restaurantId, UUID ingredientId, String ingredient, BigDecimal quantity,
                           BigDecimal threshold, String unit) {}

    /**
     * An order was refused because an ingredient ran out (STK-04). Published just before the
     * order's transaction rolls back, so listeners must not rely on that transaction.
     */
    public record ShortageRefused(UUID restaurantId, UUID ingredientId, String ingredient, BigDecimal needed,
                                  BigDecimal available) {}
}
