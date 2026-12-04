package com.horeca.pos.licensing;

import jakarta.persistence.*;
import java.time.Instant;
import java.time.LocalDate;
import java.util.UUID;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;

/**
 * One optional feature for one restaurant, independent of the base licence: turning it off
 * never touches the licence or the restaurant's data (AT-16, AT-20).
 */
@Entity
@Table(name = "subscription")
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class Subscription {

    public enum Status { ACTIVE, SUSPENDED, EXPIRED }

    @Id
    private UUID id;

    private UUID restaurantId;

    private String featureCode;

    @Enumerated(EnumType.STRING)
    private Status status;

    /** Last valid day, or null for no end date. */
    private LocalDate endsOn;

    private Instant updatedAt;

    public Subscription(UUID restaurantId, String featureCode) {
        this.id = UUID.randomUUID();
        this.restaurantId = restaurantId;
        this.featureCode = featureCode;
        this.status = Status.SUSPENDED;
        this.updatedAt = Instant.now();
    }

    /** Active and not past its end date on the given day. */
    public boolean isUsableOn(LocalDate day) {
        return status == Status.ACTIVE && (endsOn == null || !day.isAfter(endsOn));
    }

    /** Sets the status and end date together (activation, suspension, renewal). */
    public void change(Status status, LocalDate endsOn) {
        this.status = status;
        this.endsOn = endsOn;
        this.updatedAt = Instant.now();
    }
}
