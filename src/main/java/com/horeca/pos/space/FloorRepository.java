package com.horeca.pos.space;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface FloorRepository extends JpaRepository<Floor, UUID> {
    Optional<Floor> findByIdAndRestaurantId(UUID id, UUID restaurantId);
    List<Floor> findByRestaurantIdOrderBySortAscNameAsc(UUID restaurantId);
}
