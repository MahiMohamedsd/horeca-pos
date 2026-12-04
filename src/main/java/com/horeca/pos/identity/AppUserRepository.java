package com.horeca.pos.identity;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

/** Accounts. Restaurant code must use the methods scoped by restaurant. */
public interface AppUserRepository extends JpaRepository<AppUser, UUID> {

    Optional<AppUser> findByUsername(String username);

    boolean existsByUsername(String username);

    boolean existsByRole(Role role);

    /** Finds an account only if it belongs to the given restaurant. */
    Optional<AppUser> findByIdAndRestaurantId(UUID id, UUID restaurantId);

    List<AppUser> findByRestaurantIdOrderByCreatedAt(UUID restaurantId);
}
