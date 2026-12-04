package com.horeca.pos.space;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface TableRepository extends JpaRepository<DiningTable, UUID> {
    Optional<DiningTable> findByIdAndRestaurantId(UUID id, UUID restaurantId);
    List<DiningTable> findByRestaurantIdOrderByNumberAsc(UUID restaurantId);
    boolean existsByRestaurantIdAndNumber(UUID restaurantId, String number);
    /** Public lookup from a scanned QR code; the token is unique platform-wide. */
    Optional<DiningTable> findByQrToken(String qrToken);
}
