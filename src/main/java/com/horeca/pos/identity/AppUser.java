package com.horeca.pos.identity;

import jakarta.persistence.*;
import java.time.Instant;
import java.util.UUID;

@Entity
@Table(name = "app_user")
public class AppUser {
    @Id
    private UUID id;
    private UUID restaurantId;
    private String username;
    private String fullName;
    private String passwordHash;
    @Enumerated(EnumType.STRING)
    private Role role;
    private boolean active;
    private boolean canCash;
    private Instant createdAt;

    protected AppUser() {}

    public AppUser(UUID restaurantId, String username, String fullName, String passwordHash, Role role) {
        this.id = UUID.randomUUID();
        this.restaurantId = restaurantId;
        this.username = username;
        this.fullName = fullName;
        this.passwordHash = passwordHash;
        this.role = role;
        this.active = true;
        this.createdAt = Instant.now();
    }

    public UUID getId() { return id; }
    public UUID getRestaurantId() { return restaurantId; }
    public String getUsername() { return username; }
    public String getFullName() { return fullName; }
    public String getPasswordHash() { return passwordHash; }
    public Role getRole() { return role; }
    public boolean isActive() { return active; }
    public Instant getCreatedAt() { return createdAt; }
    public void setActive(boolean active) { this.active = active; }
    /** FR-ADM-04: a manager who also works the till. */
    public boolean isCanCash() { return canCash; }
    public void setCanCash(boolean canCash) { this.canCash = canCash; }
}
