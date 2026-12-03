package com.horeca.pos.identity;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface AppUserRepository extends JpaRepository<AppUser, UUID> {
    Optional<AppUser> findByUsername(String username);
    boolean existsByUsername(String username);
    boolean existsByRole(Role role);
    Optional<AppUser> findByIdAndRestaurantId(UUID id, UUID restaurantId);
    List<AppUser> findByRestaurantIdOrderByCreatedAt(UUID restaurantId);
}
