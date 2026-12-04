package com.horeca.pos.space;

import jakarta.persistence.*;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.UUID;

@Entity
@Table(name = "dining_table")
public class DiningTable {
    private static final SecureRandom RANDOM = new SecureRandom();

    @Id public UUID id = UUID.randomUUID();
    public UUID restaurantId;
    public UUID roomId;
    public String number;
    public int capacity;
    /** Permanent and unguessable; printed as the table's QR code. */
    public String qrToken = newToken();
    public boolean active = true;

    static String newToken() {
        byte[] b = new byte[18];
        RANDOM.nextBytes(b);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(b);
    }
}
