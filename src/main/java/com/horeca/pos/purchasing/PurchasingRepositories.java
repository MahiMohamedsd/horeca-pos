package com.horeca.pos.purchasing;

import java.time.LocalDate;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

/** Repositories of the purchasing module. */
public final class PurchasingRepositories {

    private PurchasingRepositories() {}

    public interface Suppliers extends JpaRepository<Supplier, UUID> {
        Optional<Supplier> findByIdAndRestaurantId(UUID id, UUID restaurantId);
        List<Supplier> findByRestaurantIdOrderByNameAsc(UUID restaurantId);
    }

    public interface Purchases extends JpaRepository<Purchase, UUID> {
        Optional<Purchase> findByIdAndRestaurantId(UUID id, UUID restaurantId);
        List<Purchase> findByRestaurantIdAndPurchasedOnBetweenOrderByPurchasedOnDescNumberDesc(UUID restaurantId,
                                                                                              LocalDate from, LocalDate to);
    }

    public interface Lines extends JpaRepository<PurchaseLine, UUID> {
        List<PurchaseLine> findByPurchaseId(UUID purchaseId);
        List<PurchaseLine> findByPurchaseIdIn(Collection<UUID> purchaseIds);
        List<PurchaseLine> findByIngredientIdOrderByIdDesc(UUID ingredientId);
    }
}
