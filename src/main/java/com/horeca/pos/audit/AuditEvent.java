package com.horeca.pos.audit;

import jakarta.persistence.*;
import java.time.Instant;
import java.util.UUID;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;

/** One line of the audit journal. Immutable once written. */
@Entity
@Table(name = "audit_event")
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class AuditEvent {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    private Instant at;

    /** Restaurant concerned; null for platform-wide or anonymous events. */
    private UUID restaurantId;

    /** Account that acted; null when anonymous (for example a failed login). */
    private UUID actorId;

    private String actorRole;

    /** What happened, as a stable upper-case code such as {@code LICENCE_SUSPEND}. */
    private String action;

    private String objectType;

    private String objectId;

    /** {@code OK} or {@code REFUSED}. */
    private String outcome;

    /** Reason given by the person, when the operation asks for one. */
    private String reason;

    /** Extra facts recorded by the system (old and new value, refusal cause...). */
    private String details;

    AuditEvent(UUID restaurantId, UUID actorId, String actorRole, String action, String objectType,
               String objectId, String outcome, String reason, String details) {
        this.at = Instant.now();
        this.restaurantId = restaurantId;
        this.actorId = actorId;
        this.actorRole = actorRole;
        this.action = action;
        this.objectType = objectType;
        this.objectId = objectId;
        this.outcome = outcome;
        this.reason = reason;
        this.details = details;
    }
}
