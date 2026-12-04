package com.horeca.pos.payment;

import jakarta.persistence.*;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.UUID;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;

/**
 * A cash register session (CAI-01): opened by one cashier with a note-by-note count, closed
 * after a recount. Only one session per restaurant can be open (single physical till in V1).
 * The drawer content is kept per denomination by {@link RegisterService}.
 */
@Entity
@Table(name = "register_session")
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class RegisterSession {

    public enum Status { OPEN, CLOSED }

    @Id
    private UUID id;
    private UUID restaurantId;
    private UUID cashierId;

    @Enumerated(EnumType.STRING)
    private Status status;

    private Instant openedAt;
    private Instant closedAt;
    private BigDecimal openingTotal;
    private BigDecimal expectedTotal;
    private BigDecimal countedTotal;
    private BigDecimal difference;
    private String note;

    static RegisterSession open(UUID restaurantId, UUID cashierId, BigDecimal openingTotal) {
        RegisterSession s = new RegisterSession();
        s.id = UUID.randomUUID();
        s.restaurantId = restaurantId;
        s.cashierId = cashierId;
        s.status = Status.OPEN;
        s.openedAt = Instant.now();
        s.openingTotal = openingTotal;
        return s;
    }

    /** Records the closing count; the gap is kept, never corrected (CAI-06). */
    void close(BigDecimal expected, BigDecimal counted, String note) {
        this.status = Status.CLOSED;
        this.closedAt = Instant.now();
        this.expectedTotal = expected;
        this.countedTotal = counted;
        this.difference = counted.subtract(expected);
        this.note = note;
    }
}
