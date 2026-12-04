package com.horeca.pos.space;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

/** Every lookup is scoped by restaurant: there is no unscoped findById in use. */
public final class SpaceRepositories {
    private SpaceRepositories() {}

    public interface Floors extends JpaRepository<Floor, UUID> {
        Optional<Floor> findByIdAndRestaurantId(UUID id, UUID restaurantId);
        List<Floor> findByRestaurantIdOrderBySortAscNameAsc(UUID restaurantId);
    }

    public interface Rooms extends JpaRepository<Room, UUID> {
        Optional<Room> findByIdAndRestaurantId(UUID id, UUID restaurantId);
        List<Room> findByRestaurantIdOrderBySortAscNameAsc(UUID restaurantId);
    }

    public interface Tables extends JpaRepository<DiningTable, UUID> {
        Optional<DiningTable> findByIdAndRestaurantId(UUID id, UUID restaurantId);
        List<DiningTable> findByRestaurantIdOrderByNumberAsc(UUID restaurantId);
        boolean existsByRestaurantIdAndNumber(UUID restaurantId, String number);
        Optional<DiningTable> findByQrToken(String qrToken);
    }
}
