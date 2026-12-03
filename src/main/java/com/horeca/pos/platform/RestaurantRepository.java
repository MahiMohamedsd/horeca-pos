package com.horeca.pos.platform;

import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface RestaurantRepository extends JpaRepository<Restaurant, UUID> {
    List<Restaurant> findAllByOrderByCreatedAtDesc();
}
