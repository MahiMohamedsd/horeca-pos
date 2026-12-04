package com.horeca.pos.payment.online;

import java.math.BigDecimal;
import java.util.Map;
import java.util.Optional;

/** What the POS needs from an online payment provider. */
public interface OnlinePaymentProvider {

    /** Where to send the customer, and the provider's reference of the transaction. */
    record Checkout(String reference, String redirectUrl) {}

    /** A verified callback: which transaction, and whether the money was taken. */
    record Outcome(String reference, boolean paid, BigDecimal amount, String reason) {}

    /** Identifier used in the callback URL ({@code /api/public/payments/callback/{id}}). */
    String id();

    /**
     * Creates a checkout for {@code amount}.
     *
     * @param paymentId our payment id, sent to the provider as its order reference
     * @param returnUrl where the provider sends the customer back when done
     */
    Checkout start(String paymentId, BigDecimal amount, String currency, String description, String returnUrl);

    /**
     * Verifies a callback and reads it, or returns empty when its signature is wrong: such a
     * callback is ignored, so nobody can confirm a payment by forging a request (PAY-04).
     */
    Optional<Outcome> verify(String body, Map<String, String> headers);
}
