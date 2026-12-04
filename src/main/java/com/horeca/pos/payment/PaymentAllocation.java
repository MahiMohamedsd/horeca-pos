package com.horeca.pos.payment;

import jakarta.persistence.*;
import java.io.Serializable;
import java.math.BigDecimal;
import java.util.UUID;
import lombok.AccessLevel;
import lombok.EqualsAndHashCode;
import lombok.Getter;
import lombok.NoArgsConstructor;

/** The part of an order line covered by a payment, in gross (menu price) money. */
@Entity
@Table(name = "payment_allocation")
@IdClass(PaymentAllocation.Key.class)
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class PaymentAllocation {

    @NoArgsConstructor
    @EqualsAndHashCode
    public static class Key implements Serializable {
        private UUID paymentId;
        private UUID lineId;
    }

    @Id
    private UUID paymentId;
    @Id
    private UUID lineId;
    private BigDecimal grossAmount;
    /** Whole units selected (item payments); 0 for a free amount. */
    private int units;

    PaymentAllocation(UUID paymentId, UUID lineId, BigDecimal grossAmount, int units) {
        this.paymentId = paymentId;
        this.lineId = lineId;
        this.grossAmount = grossAmount;
        this.units = units;
    }
}
