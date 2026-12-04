package com.horeca.pos.payment;

import jakarta.persistence.*;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.UUID;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;

/**
 * One transaction on a bill (PAY-02). Till payments (cash, card, platform) are confirmed when
 * recorded; online payments wait for the provider's confirmation (PAY-04).
 */
@Entity
@Table(name = "payment")
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class Payment {

    public enum Method {
        CASH,
        /** Card on the payment terminal; the POS stores no card data, only the slip reference. */
        CARD,
        /** Paid by the customer from the table QR page through the online provider. */
        ONLINE,
        /** Already paid on a partner platform: no money enters the drawer (EXT-07). */
        PLATFORM
    }

    public enum Status { PENDING, CONFIRMED, FAILED }

    /** How the amount was chosen. */
    public enum Mode { ITEMS, AMOUNT, BALANCE }

    @Id
    private UUID id;
    private UUID restaurantId;
    private UUID billId;
    /** Receipt number, unique per restaurant. */
    private long number;

    @Enumerated(EnumType.STRING)
    private Method method;

    @Enumerated(EnumType.STRING)
    private Status status;

    @Enumerated(EnumType.STRING)
    private Mode mode;

    /** Net amount (after discount). */
    private BigDecimal amount;
    private UUID requestId;
    private String reference;
    private UUID registerId;
    private UUID takenBy;
    private UUID partnerId;
    private Instant createdAt;
    private Instant confirmedAt;
    private String failedReason;

    @SuppressWarnings("java:S107") // a payment is recorded once with all its facts
    static Payment create(UUID restaurantId, UUID billId, long number, Method method, Mode mode, BigDecimal amount,
                          UUID requestId, String reference, UUID registerId, UUID takenBy, UUID partnerId) {
        Payment p = new Payment();
        p.id = UUID.randomUUID();
        p.restaurantId = restaurantId;
        p.billId = billId;
        p.number = number;
        p.method = method;
        p.mode = mode;
        p.amount = amount;
        p.requestId = requestId;
        p.reference = reference;
        p.registerId = registerId;
        p.takenBy = takenBy;
        p.partnerId = partnerId;
        p.createdAt = Instant.now();
        p.status = Status.PENDING;
        return p;
    }

    void confirm() {
        this.status = Status.CONFIRMED;
        this.confirmedAt = Instant.now();
    }

    void fail(String reason) {
        this.status = Status.FAILED;
        this.failedReason = reason;
    }

    /** The online provider's reference, known once the checkout was created. */
    void setReference(String reference) {
        this.reference = reference;
    }
}
