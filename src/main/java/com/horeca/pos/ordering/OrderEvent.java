package com.horeca.pos.ordering;

import jakarta.persistence.*;
import java.time.Instant;
import java.util.UUID;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;

/** One entry of an order's history: who did what and when (FR-CMD-09). */
@Entity
@Table(name = "order_event")
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class OrderEvent {

    public enum Kind { SUBMITTED, LINE_CANCELLED }

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;
    private UUID restaurantId;
    private UUID orderId;
    private Instant at;
    private UUID actorId;

    @Enumerated(EnumType.STRING)
    private Kind kind;

    /** What changed, in words ("cancelled 1 x Café, not prepared: customer left"). */
    private String detail;

    public OrderEvent(UUID restaurantId, UUID orderId, UUID actorId, Kind kind, String detail) {
        this.restaurantId = restaurantId;
        this.orderId = orderId;
        this.at = Instant.now();
        this.actorId = actorId;
        this.kind = kind;
        this.detail = detail;
    }
}
