package com.horeca.pos.stock;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface LossRepository extends JpaRepository<Loss, UUID> {
    Optional<Loss> findByIdAndRestaurantId(UUID id, UUID restaurantId);
    List<Loss> findByRestaurantIdAndStatusOrderByDeclaredAtDesc(UUID restaurantId, Loss.Status status);
}
