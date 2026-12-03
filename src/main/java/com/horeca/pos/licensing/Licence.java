package com.horeca.pos.licensing;

import jakarta.persistence.*;
import java.time.Instant;
import java.time.LocalDate;
import java.util.UUID;

/** The base licence: one per restaurant. Its length and pricing are still open (DEC-03). */
@Entity
@Table(name = "licence")
public class Licence {
    public enum Status { NOT_ACTIVATED, ACTIVE, SUSPENDED }

    @Id
    private UUID id;
    private UUID restaurantId;
    @Enumerated(EnumType.STRING)
    private Status status;
    private LocalDate validUntil;
    private Instant activatedAt;
    private Instant createdAt;

    protected Licence() {}

    public Licence(UUID restaurantId) {
        this.id = UUID.randomUUID();
        this.restaurantId = restaurantId;
        this.status = Status.NOT_ACTIVATED;
        this.createdAt = Instant.now();
    }

    public boolean isUsableOn(LocalDate day) {
        return status == Status.ACTIVE && (validUntil == null || !day.isAfter(validUntil));
    }

    public UUID getId() { return id; }
    public UUID getRestaurantId() { return restaurantId; }
    public Status getStatus() { return status; }
    public LocalDate getValidUntil() { return validUntil; }
    public Instant getActivatedAt() { return activatedAt; }
    public void setStatus(Status status) { this.status = status; }
    public void setValidUntil(LocalDate validUntil) { this.validUntil = validUntil; }
    public void setActivatedAt(Instant activatedAt) { this.activatedAt = activatedAt; }
}
