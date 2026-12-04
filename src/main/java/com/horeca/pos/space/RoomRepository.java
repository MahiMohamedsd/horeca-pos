package com.horeca.pos.space;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface RoomRepository extends JpaRepository<Room, UUID> {
    Optional<Room> findByIdAndRestaurantId(UUID id, UUID restaurantId);
    List<Room> findByRestaurantIdOrderBySortAscNameAsc(UUID restaurantId);
}
