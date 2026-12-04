package com.horeca.pos.ordering;

import java.util.UUID;

/**
 * Domain events published by the ordering module, inside the transaction that caused them.
 * Printing listens before commit (the print job is part of the same transaction); live screen
 * updates listen after commit (nothing unconfirmed is ever shown, NFR-TRV-04).
 */
public final class OrderingEvents {

    private OrderingEvents() {}

    /** A new order was submitted: print its preparation tickets. */
    public record OrderSubmitted(UUID restaurantId, UUID orderId, UUID billId) {}

    /** Part of a line was cancelled: print a cancellation ticket. */
    public record LineCancelled(UUID restaurantId, UUID orderId, UUID billId, UUID lineId, int quantity,
                                boolean prepared, String reason) {}

    /** Anything on a bill changed: refresh the screens showing it. */
    public record BillChanged(UUID restaurantId, UUID billId, UUID tableId) {}
}
