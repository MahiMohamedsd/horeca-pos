package com.horeca.pos.payment;

import java.util.UUID;

/** Events of the payment module. */
public final class PaymentEvents {

    private PaymentEvents() {}

    /** A payment was confirmed: print the receipt at the till, notify staff (PAY-05, NOT-01). */
    public record PaymentConfirmed(UUID restaurantId, UUID paymentId, UUID billId, Payment.Method method) {}
}
