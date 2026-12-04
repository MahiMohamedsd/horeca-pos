package com.horeca.pos.licensing;

import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface LicenceRepository extends JpaRepository<Licence, UUID> {

    Optional<Licence> findByRestaurantId(UUID restaurantId);
}
