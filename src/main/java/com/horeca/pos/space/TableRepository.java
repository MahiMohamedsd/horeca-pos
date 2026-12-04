package com.horeca.pos.space;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;

public interface TableRepository extends JpaRepository<DiningTable, UUID> {
    Optional<DiningTable> findByIdAndRestaurantId(UUID id, UUID restaurantId);
    List<DiningTable> findByRestaurantIdOrderByNumberAsc(UUID restaurantId);
    boolean existsByRestaurantIdAndNumber(UUID restaurantId, String number);
    /** Public lookup from a scanned QR code; the token is unique platform-wide. */
    Optional<DiningTable> findByQrToken(String qrToken);

    /** Locks the table row: serialises opening an occupation on the same table. */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select t from DiningTable t where t.id = :id and t.restaurantId = :restaurantId")
    Optional<DiningTable> lock(UUID id, UUID restaurantId);
}
