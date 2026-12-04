package com.horeca.pos.stock;

import jakarta.persistence.*;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.UUID;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;

/**
 * A physical loss of goods (INV-03), with reason, author, quantity, value and link to the
 * order when it comes from a cancellation (FR-ANN-06). Losses from order cancellations wait
 * for the cashier's confirmation (FR-ANN-05).
 */
@Entity
@Table(name = "loss")
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class Loss {

    public enum Status { PENDING, CONFIRMED, REJECTED }

    public enum Origin {
        /** A prepared item cancelled after submission: stock already left with the order. */
        ORDER_CANCELLATION,
        /** Declared directly (breakage, spoilage): confirming it removes stock. */
        MANUAL
    }

    @Id
    private UUID id;
    private UUID restaurantId;

    @Enumerated(EnumType.STRING)
    private Status status;

    @Enumerated(EnumType.STRING)
    private Origin origin;

    /** Set for {@link Origin#ORDER_CANCELLATION}. */
    private UUID orderLineId;

    /** Set for {@link Origin#MANUAL}. */
    private UUID ingredientId;

    /** What was lost, in words ("2 x Margherita (Moyenne)"). */
    private String description;

    /** Portions for an order line, reference units for an ingredient. */
    private BigDecimal quantity;

    /** Cost value at the time of the loss; null when the cost is unknown. */
    private BigDecimal value;

    private String reason;
    private UUID declaredBy;
    private Instant declaredAt;
    private UUID decidedBy;
    private Instant decidedAt;

    /** A pending loss created by cancelling a prepared order line. */
    public static Loss fromCancellation(UUID restaurantId, UUID orderLineId, String description, int quantity,
                                        BigDecimal value, String reason, UUID declaredBy) {
        Loss l = base(restaurantId, Origin.ORDER_CANCELLATION, description, BigDecimal.valueOf(quantity), value, reason, declaredBy);
        l.orderLineId = orderLineId;
        return l;
    }

    /** A pending loss of an ingredient declared by hand. */
    public static Loss manual(UUID restaurantId, UUID ingredientId, String description, BigDecimal quantity,
                              BigDecimal value, String reason, UUID declaredBy) {
        Loss l = base(restaurantId, Origin.MANUAL, description, quantity, value, reason, declaredBy);
        l.ingredientId = ingredientId;
        return l;
    }

    private static Loss base(UUID restaurantId, Origin origin, String description, BigDecimal quantity,
                             BigDecimal value, String reason, UUID declaredBy) {
        Loss l = new Loss();
        l.id = UUID.randomUUID();
        l.restaurantId = restaurantId;
        l.status = Status.PENDING;
        l.origin = origin;
        l.description = description;
        l.quantity = quantity;
        l.value = value;
        l.reason = reason;
        l.declaredBy = declaredBy;
        l.declaredAt = Instant.now();
        return l;
    }

    /** Records the cashier's decision. */
    void decide(Status decision, UUID by) {
        this.status = decision;
        this.decidedBy = by;
        this.decidedAt = Instant.now();
    }
}
