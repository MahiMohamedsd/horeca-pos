package com.horeca.pos.catalog;

import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

/**
 * Repositories of the catalogue, grouped because they are small. Restaurant-owned rows are
 * always looked up together with the restaurant id.
 */
public final class CatalogRepositories {

    private CatalogRepositories() {}

    public interface Ingredients extends JpaRepository<Ingredient, UUID> {
        Optional<Ingredient> findByIdAndRestaurantId(UUID id, UUID restaurantId);
        List<Ingredient> findByRestaurantIdOrderByNameAsc(UUID restaurantId);
        boolean existsByRestaurantIdAndNameIgnoreCase(UUID restaurantId, String name);
    }

    public interface Categories extends JpaRepository<Category, UUID> {
        Optional<Category> findByIdAndRestaurantId(UUID id, UUID restaurantId);
        List<Category> findByRestaurantIdOrderBySortAscNameAsc(UUID restaurantId);
    }

    public interface Printers extends JpaRepository<Printer, UUID> {
        Optional<Printer> findByIdAndRestaurantId(UUID id, UUID restaurantId);
        List<Printer> findByRestaurantIdOrderByNameAsc(UUID restaurantId);
        List<Printer> findByRestaurantIdAndStationAndActiveTrue(UUID restaurantId, Printer.Station station);
    }

    public interface Items extends JpaRepository<MenuItem, UUID> {
        Optional<MenuItem> findByIdAndRestaurantId(UUID id, UUID restaurantId);
        List<MenuItem> findByRestaurantIdOrderByNameAsc(UUID restaurantId);
    }

    public interface Variants extends JpaRepository<ItemVariant, UUID> {
        Optional<ItemVariant> findByIdAndRestaurantId(UUID id, UUID restaurantId);
        List<ItemVariant> findByItemIdOrderBySortAscNameAsc(UUID itemId);
    }

    public interface Recipes extends JpaRepository<RecipeVersion, UUID> {
        /** Current recipe of a dish variant. */
        Optional<RecipeVersion> findFirstByVariantIdOrderByVersionDesc(UUID variantId);
        /** Current recipe of a sub-recipe. */
        Optional<RecipeVersion> findFirstByIngredientIdOrderByVersionDesc(UUID ingredientId);
    }

    public interface RecipeLines extends JpaRepository<RecipeLine, UUID> {
        List<RecipeLine> findByRecipeVersionId(UUID recipeVersionId);
        List<RecipeLine> findByRecipeVersionIdIn(Collection<UUID> ids);
    }

    public interface Options extends JpaRepository<ItemOption, UUID> {
        Optional<ItemOption> findByIdAndRestaurantId(UUID id, UUID restaurantId);
        List<ItemOption> findByItemId(UUID itemId);
    }
}
