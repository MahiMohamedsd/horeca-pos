package com.horeca.pos.licensing;

import jakarta.persistence.*;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.UUID;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

/** The base licence of one restaurant. Without an active licence every operation is refused. */
@Entity
@Table(name = "licence")
@Getter
@Setter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class Licence {

    public enum Status { NOT_ACTIVATED, ACTIVE, SUSPENDED }

    @Id
    private UUID id;

    private UUID restaurantId;

    @Enumerated(EnumType.STRING)
    private Status status;

    /** Last valid day, or null for no end date. */
    private LocalDate validUntil;

    /** When the activation code was first entered. */
    private Instant activatedAt;

    private Instant createdAt;

    /** Commercial type, free text set by Evolvit IT (for example STANDARD, PREMIUM). */
    private String kind;

    /** Sale price in DZD, or null when not recorded (SUP-13). */
    private BigDecimal price;

    public Licence(UUID restaurantId) {
        this.id = UUID.randomUUID();
        this.restaurantId = restaurantId;
        this.status = Status.NOT_ACTIVATED;
        this.kind = "STANDARD";
        this.createdAt = Instant.now();
    }

    /** Active and not past its end date on the given day. */
    public boolean isUsableOn(LocalDate day) {
        return status == Status.ACTIVE && (validUntil == null || !day.isAfter(validUntil));
    }
}
