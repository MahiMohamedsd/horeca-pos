package com.horeca.pos.payment;

import jakarta.persistence.*;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.UUID;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;

/** A cash refund of part of a confirmed payment; the payment and its receipt stay (REM-01, REM-02). */
@Entity
@Table(name = "refund")
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class Refund {

    @Id
    private UUID id;
    private UUID restaurantId;
    private UUID paymentId;
    private UUID billId;
    private BigDecimal amount;
    private String reason;
    private UUID requestId;
    private UUID registerId;
    private Instant at;
    private UUID actorId;

    @SuppressWarnings("java:S107")
    static Refund create(UUID restaurantId, UUID paymentId, UUID billId, BigDecimal amount, String reason,
                         UUID requestId, UUID registerId, UUID actorId) {
        Refund r = new Refund();
        r.id = UUID.randomUUID();
        r.restaurantId = restaurantId;
        r.paymentId = paymentId;
        r.billId = billId;
        r.amount = amount;
        r.reason = reason;
        r.requestId = requestId;
        r.registerId = registerId;
        r.at = Instant.now();
        r.actorId = actorId;
        return r;
    }
}
