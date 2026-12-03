package com.horeca.pos.licensing;

import jakarta.persistence.*;
import java.time.Instant;
import java.time.LocalDate;
import java.util.UUID;

/** An optional feature for one restaurant, separate from the base licence. */
@Entity
@Table(name = "subscription")
public class Subscription {
    public enum Status { ACTIVE, SUSPENDED, EXPIRED }

    @Id
    private UUID id;
    private UUID restaurantId;
    private String featureCode;
    @Enumerated(EnumType.STRING)
    private Status status;
    private LocalDate endsOn;
    private Instant updatedAt;

    protected Subscription() {}

    public Subscription(UUID restaurantId, String featureCode) {
        this.id = UUID.randomUUID();
        this.restaurantId = restaurantId;
        this.featureCode = featureCode;
        this.status = Status.SUSPENDED;
        this.updatedAt = Instant.now();
    }

    public boolean isUsableOn(LocalDate day) {
        return status == Status.ACTIVE && (endsOn == null || !day.isAfter(endsOn));
    }

    public UUID getId() { return id; }
    public UUID getRestaurantId() { return restaurantId; }
    public String getFeatureCode() { return featureCode; }
    public Status getStatus() { return status; }
    public LocalDate getEndsOn() { return endsOn; }

    public void change(Status status, LocalDate endsOn) {
        this.status = status;
        this.endsOn = endsOn;
        this.updatedAt = Instant.now();
    }
}
