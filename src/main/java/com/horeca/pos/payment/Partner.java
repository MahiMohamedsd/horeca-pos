package com.horeca.pos.payment;

import com.horeca.pos.ordering.Rate;
import jakarta.persistence.*;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.UUID;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

/** A delivery platform (Yassir, ...) with its unique code and commission rule (EXT-04, EXT-05). */
@Entity
@Table(name = "partner")
@Getter
@Setter(AccessLevel.PACKAGE)
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class Partner {

    @Id
    private UUID id;
    private UUID restaurantId;
    private String name;
    /** Stored upper-case. */
    private String code;

    @Enumerated(EnumType.STRING)
    private Rate.Kind commissionKind;
    private BigDecimal commissionValue;
    private boolean active;
    private Instant createdAt;

    static Partner create(UUID restaurantId, String name, String code, Rate commission) {
        Partner p = new Partner();
        p.id = UUID.randomUUID();
        p.restaurantId = restaurantId;
        p.name = name;
        p.code = code;
        p.commissionKind = commission.kind();
        p.commissionValue = commission.value();
        p.active = true;
        p.createdAt = Instant.now();
        return p;
    }

    Rate commission() {
        return new Rate(commissionKind, commissionValue);
    }
}
