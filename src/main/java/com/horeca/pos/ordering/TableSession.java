package com.horeca.pos.ordering;

import jakarta.persistence.*;
import java.security.SecureRandom;
import java.time.Instant;
import java.util.Base64;
import java.util.UUID;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;

/**
 * One occupation of a table, from its opening to its manual release (FR-ESP-07). A new
 * occupation gets a new {@link #qrSession} secret, so a customer of a previous occupation can
 * no longer see or pay this bill (AT-07).
 */
@Entity
@Table(name = "table_session")
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class TableSession {

    public enum Status { OPEN, CLOSED }

    private static final SecureRandom RANDOM = new SecureRandom();

    @Id
    private UUID id;
    private UUID restaurantId;
    private UUID tableId;

    @Enumerated(EnumType.STRING)
    private Status status;

    /** Random secret binding the customer's QR view to this occupation only. */
    private String qrSession;

    private Instant openedAt;
    private UUID openedBy;
    private Instant closedAt;
    private UUID closedBy;

    public static TableSession open(UUID restaurantId, UUID tableId, UUID by) {
        TableSession s = new TableSession();
        s.id = UUID.randomUUID();
        s.restaurantId = restaurantId;
        s.tableId = tableId;
        s.status = Status.OPEN;
        byte[] secret = new byte[18];
        RANDOM.nextBytes(secret);
        s.qrSession = Base64.getUrlEncoder().withoutPadding().encodeToString(secret);
        s.openedAt = Instant.now();
        s.openedBy = by;
        return s;
    }

    /** Ends the occupation; the table becomes free and the QR session dies. */
    public void close(UUID by) {
        this.status = Status.CLOSED;
        this.closedAt = Instant.now();
        this.closedBy = by;
    }
}
