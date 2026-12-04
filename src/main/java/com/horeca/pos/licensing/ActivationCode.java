package com.horeca.pos.licensing;

import jakarta.persistence.*;
import java.time.Instant;
import java.util.UUID;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;

/**
 * A single-use activation code issued by Evolvit IT for one restaurant. Only the SHA-256 hash
 * of the code is stored; the code itself is shown once, when it is issued.
 */
@Entity
@Table(name = "activation_code")
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class ActivationCode {

    public enum Status {
        ISSUED,
        USED,
        /** Replaced by a newer code before being used. */
        REVOKED
    }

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

    public ActivationCode(UUID restaurantId, String codeHash, Instant expiresAt, UUID createdBy) {
        this.id = UUID.randomUUID();
        this.restaurantId = restaurantId;
        this.codeHash = codeHash;
        this.status = Status.ISSUED;
        this.expiresAt = expiresAt;
        this.createdAt = Instant.now();
        this.createdBy = createdBy;
    }
}
