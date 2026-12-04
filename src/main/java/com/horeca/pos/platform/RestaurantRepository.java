package com.horeca.pos.platform;

import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

/** Restaurants. Unscoped by nature: only platform code and the access guard read it by id. */
public interface RestaurantRepository extends JpaRepository<Restaurant, UUID> {

    List<Restaurant> findAllByOrderByCreatedAtDesc();
}
