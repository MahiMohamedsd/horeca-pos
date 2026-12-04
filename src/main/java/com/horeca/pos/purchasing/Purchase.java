package com.horeca.pos.purchasing;

import jakarta.persistence.*;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.UUID;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;

/** A paid purchase, received in full when recorded (ACH-02). Immutable once saved. */
@Entity
@Table(name = "purchase")
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class Purchase {

    @Id
    private UUID id;
    private UUID restaurantId;
    private long number;
    private UUID supplierId;
    private LocalDate purchasedOn;
    private String reference;
    private BigDecimal total;
    private String note;
    private Instant createdAt;
    private UUID createdBy;

    @SuppressWarnings("java:S107")
    static Purchase create(UUID restaurantId, long number, UUID supplierId, LocalDate purchasedOn, String reference,
                           BigDecimal total, String note, UUID createdBy) {
        Purchase p = new Purchase();
        p.id = UUID.randomUUID();
        p.restaurantId = restaurantId;
        p.number = number;
        p.supplierId = supplierId;
        p.purchasedOn = purchasedOn;
        p.reference = reference;
        p.total = total;
        p.note = note;
        p.createdAt = Instant.now();
        p.createdBy = createdBy;
        return p;
    }
}
