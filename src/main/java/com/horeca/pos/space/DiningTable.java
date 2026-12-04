package com.horeca.pos.space;

import jakarta.persistence.*;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.UUID;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

/**
 * A table. Its id and QR token never change, even when it is moved, renumbered or
 * deactivated, so its history and printed QR code stay valid (FR-ESP-01, FR-ESP-03).
 */
@Entity
@Table(name = "dining_table")
@Getter
@Setter
@NoArgsConstructor
public class DiningTable {

    private static final SecureRandom RANDOM = new SecureRandom();

    @Id
    private UUID id = UUID.randomUUID();
    private UUID restaurantId;
    private UUID roomId;
    /** Number shown to staff and printed on tickets, unique in the restaurant. */
    private String number;
    /** Seats; summed per room, floor and restaurant (FR-ESP-02). */
    private int capacity;
    /**
     * Permanent random token printed in the table's QR code. It identifies the table only;
     * which bill a scan opens is decided by the table's current occupation (DEC-05).
     */
    @Setter(lombok.AccessLevel.NONE)
    private String qrToken = newToken();
    private boolean active = true;

    /** 144 random bits, URL-safe. */
    private static String newToken() {
        byte[] bytes = new byte[18];
        RANDOM.nextBytes(bytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }
}
