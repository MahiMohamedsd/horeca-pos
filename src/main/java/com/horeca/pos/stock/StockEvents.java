package com.horeca.pos.stock;

import java.util.UUID;

/** Events of the stock module, used for notifications (STK-06, NOT-01). */
public final class StockEvents {

    private StockEvents() {}

    /**
     * A manual check found an ingredient low or out. This is a follow-up alert for the manager:
     * it never blocks sales, unlike an automatic shortage (STK-06).
     */
    public record ManualCheckAlert(UUID restaurantId, UUID ingredientId, String ingredient, String state) {}
}
