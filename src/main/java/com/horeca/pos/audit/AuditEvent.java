package com.horeca.pos.audit;

import jakarta.persistence.*;
import java.time.Instant;
import java.util.UUID;

@Entity
@Table(name = "audit_event")
public class AuditEvent {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;
    private Instant at;
    private UUID restaurantId;
    private UUID actorId;
    private String actorRole;
    private String action;
    private String objectType;
    private String objectId;
    private String outcome;
    private String reason;
    private String details;

    protected AuditEvent() {}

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

    public Long getId() { return id; }
    public Instant getAt() { return at; }
    public UUID getRestaurantId() { return restaurantId; }
    public UUID getActorId() { return actorId; }
    public String getActorRole() { return actorRole; }
    public String getAction() { return action; }
    public String getObjectType() { return objectType; }
    public String getObjectId() { return objectId; }
    public String getOutcome() { return outcome; }
    public String getReason() { return reason; }
    public String getDetails() { return details; }
}
