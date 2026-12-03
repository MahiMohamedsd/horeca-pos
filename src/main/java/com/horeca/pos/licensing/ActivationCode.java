package com.horeca.pos.licensing;

import jakarta.persistence.*;
import java.time.Instant;
import java.util.UUID;

@Entity
@Table(name = "activation_code")
public class ActivationCode {
    public enum Status { ISSUED, USED, REVOKED }

    @Id
    private UUID id;
    private UUID restaurantId;
    private String codeHash;
    @Enumerated(EnumType.STRING)
    private Status status;
    private Instant expiresAt;
    private Instant usedAt;
    private UUID usedBy;
    private Instant createdAt;
    private UUID createdBy;

    protected ActivationCode() {}

    public ActivationCode(UUID restaurantId, String codeHash, Instant expiresAt, UUID createdBy) {
        this.id = UUID.randomUUID();
        this.restaurantId = restaurantId;
        this.codeHash = codeHash;
        this.status = Status.ISSUED;
        this.expiresAt = expiresAt;
        this.createdAt = Instant.now();
        this.createdBy = createdBy;
    }

    public UUID getId() { return id; }
    public UUID getRestaurantId() { return restaurantId; }
    public Status getStatus() { return status; }
    public Instant getExpiresAt() { return expiresAt; }
}
