package com.horeca.pos.ordering;

import jakarta.persistence.*;
import java.time.Instant;
import java.util.UUID;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;

/**
 * One submission of lines by a server. There is no preparation status in V1; an order is
 * SUBMITTED, and CANCELLED once all its lines are cancelled.
 */
@Entity
@Table(name = "customer_order")
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class CustomerOrder {

    public enum Status { SUBMITTED, CANCELLED }

    @Id
    private UUID id;
    private UUID restaurantId;
    private UUID billId;
    private long number;

    /** The responsible server; other servers may read but not change it (FR-CMD-05). */
    private UUID serverId;

    /** Client-generated id of the submission, unique per restaurant (idempotency key). */
    private UUID requestId;

    @Enumerated(EnumType.STRING)
    private Status status;

    private Instant submittedAt;

    /** Incremented on every change; a cancellation must quote the version it was made on. */
    private int version;

    public static CustomerOrder submit(UUID restaurantId, UUID billId, long number, UUID serverId, UUID requestId) {
        CustomerOrder o = new CustomerOrder();
        o.id = UUID.randomUUID();
        o.restaurantId = restaurantId;
        o.billId = billId;
        o.number = number;
        o.serverId = serverId;
        o.requestId = requestId;
        o.status = Status.SUBMITTED;
        o.submittedAt = Instant.now();
        return o;
    }

    /** Records a change; marks the order cancelled when nothing is left on it. */
    public void changed(boolean allLinesCancelled) {
        this.version++;
        if (allLinesCancelled) {
            this.status = Status.CANCELLED;
        }
    }

    /** Moves the order to another bill (table transfer or merge, FR-ESP-05). */
    void moveTo(UUID billId) {
        this.billId = billId;
        this.version++;
    }
}
