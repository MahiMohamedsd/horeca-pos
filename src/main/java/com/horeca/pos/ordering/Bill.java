package com.horeca.pos.ordering;

import jakarta.persistence.*;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.UUID;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

/**
 * The bill ("addition"): one per table occupation, or one per order without a table.
 * Its total is computed from its lines; {@link #paidAmount} is maintained by the payment
 * module while holding a lock on this row.
 */
@Entity
@Table(name = "bill")
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class Bill {

    public enum Status { OPEN, CLOSED }

    @Id
    private UUID id;
    private UUID restaurantId;

    /** Human-friendly number, unique per restaurant. */
    private long number;

    /** The table occupation; null for an order without a table. */
    private UUID sessionId;

    @Enumerated(EnumType.STRING)
    private Channel channel;

    @Setter
    @Enumerated(EnumType.STRING)
    private Status status;

    /** Sum of confirmed payments. */
    @Setter
    private BigDecimal paidAmount;

    /** Balance written off with the manager's authorisation when the table was freed unpaid. */
    @Setter
    private BigDecimal unpaidLoss;

    private Instant openedAt;

    @Setter
    private Instant closedAt;

    /** Incremented on every change; clients send it back to detect concurrent edits. */
    @Setter
    private int version;

    public static Bill open(UUID restaurantId, long number, UUID sessionId, Channel channel) {
        Bill b = new Bill();
        b.id = UUID.randomUUID();
        b.restaurantId = restaurantId;
        b.number = number;
        b.sessionId = sessionId;
        b.channel = channel;
        b.status = Status.OPEN;
        b.paidAmount = BigDecimal.ZERO.setScale(2);
        b.openedAt = Instant.now();
        return b;
    }

    /**
     * Moves the bill to another occupation (table transfer). The bill keeps its id, number,
     * orders and history; only the table it is attached to changes.
     */
    void moveToSession(UUID newSessionId) {
        this.sessionId = newSessionId;
        touch();
    }

    /** Marks a change for optimistic concurrency checks by the apps. */
    public void touch() {
        this.version++;
    }
}
