package com.horeca.pos.identity;

import jakarta.persistence.*;
import java.time.Instant;
import java.util.UUID;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

/**
 * A person who signs in. Accounts are never deleted, only deactivated, so that past orders,
 * payments and audit entries keep their author (FR-ADM-03).
 */
@Entity
@Table(name = "app_user")
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class AppUser {

    @Id
    private UUID id;

    /** The restaurant this account works in; null for Evolvit IT accounts. */
    private UUID restaurantId;

    /** Login name, unique across the platform, stored lower-case. */
    private String username;

    private String fullName;

    /** Password hash in Spring Security's delegating format (bcrypt by default). */
    private String passwordHash;

    @Enumerated(EnumType.STRING)
    private Role role;

    /** False once deactivated: the account can no longer sign in or act. */
    @Setter
    private boolean active;

    /** A manager who also works the till (FR-ADM-04). Ignored for other roles. */
    @Setter
    private boolean canCash;

    private Instant createdAt;

    /** Last successful sign-in, or null if the account never signed in (SUP-03). */
    private Instant lastLoginAt;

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

    /** Records a successful sign-in. */
    public void markSignedIn() {
        this.lastLoginAt = Instant.now();
    }
}
