package com.horeca.pos.catalog;

import com.horeca.pos.common.ApiException;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.*;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/**
 * Versioned recipes, the sub-recipe cycle check, and material cost (FR-CAT-02, 03, 06, 07).
 */
@Service
public class RecipeService {

    /** One recipe line as typed by the manager: a quantity in any compatible unit. */
    public record LineInput(UUID ingredientId, BigDecimal quantity, Unit unit, boolean removable) {}

    private final CatalogRepositories.Ingredients ingredients;
    private final CatalogRepositories.Recipes recipes;
    private final CatalogRepositories.RecipeLines lines;

    public RecipeService(CatalogRepositories.Ingredients ingredients, CatalogRepositories.Recipes recipes,
                         CatalogRepositories.RecipeLines lines) {
        this.ingredients = ingredients;
        this.recipes = recipes;
        this.lines = lines;
    }

    /** Writes the next version of a dish variant's recipe. Earlier versions are untouched. */
    @Transactional(propagation = Propagation.MANDATORY)
    public RecipeVersion saveForVariant(UUID restaurantId, UUID variantId, List<LineInput> input, UUID by) {
        RecipeVersion v = new RecipeVersion();
        v.setRestaurantId(restaurantId);
        v.setVariantId(variantId);
        v.setVersion(recipes.findFirstByVariantIdOrderByVersionDesc(variantId).map(r -> r.getVersion() + 1).orElse(1));
        v.setCreatedBy(by);
        return write(v, restaurantId, input, null);
    }

    /**
     * Writes the next version of a sub-recipe (dough, sauce...) with the quantity one
     * production yields. A sub-recipe may not use itself, directly or through others.
     */
    @Transactional(propagation = Propagation.MANDATORY)
    public RecipeVersion saveForSubRecipe(UUID restaurantId, Ingredient sub, BigDecimal yieldQty, Unit yieldUnit,
                                          List<LineInput> input, UUID by) {
        if (!sub.isSubRecipe()) {
            throw ApiException.invalid("This ingredient is not a sub-recipe");
        }
        if (yieldQty == null || yieldQty.signum() <= 0) {
            throw ApiException.invalid("Yield must be positive");
        }
        RecipeVersion v = new RecipeVersion();
        v.setRestaurantId(restaurantId);
        v.setIngredientId(sub.getId());
        v.setVersion(recipes.findFirstByIngredientIdOrderByVersionDesc(sub.getId()).map(r -> r.getVersion() + 1).orElse(1));
        v.setYieldQty(yieldUnit.toBase(yieldQty, sub.getBaseUnit()));
        v.setCreatedBy(by);
        return write(v, restaurantId, input, sub.getId());
    }

    /** Validates every line, converts quantities to reference units, then saves version and lines. */
    private RecipeVersion write(RecipeVersion v, UUID restaurantId, List<LineInput> input, UUID subRecipeId) {
        if (input == null || input.isEmpty()) {
            throw ApiException.invalid("A recipe needs at least one ingredient");
        }
        Set<UUID> seen = new HashSet<>();
        List<RecipeLine> toSave = new ArrayList<>();
        for (LineInput in : input) {
            Ingredient ing = ingredients.findByIdAndRestaurantId(in.ingredientId(), restaurantId)
                .orElseThrow(() -> ApiException.invalid("Unknown ingredient " + in.ingredientId()));
            if (!seen.add(ing.getId())) {
                throw ApiException.invalid("Ingredient listed twice: " + ing.getName());
            }
            if (in.quantity() == null || in.quantity().signum() <= 0) {
                throw ApiException.invalid("Quantity must be positive for " + ing.getName());
            }
            if (subRecipeId != null && reaches(ing.getId(), subRecipeId, new HashSet<>())) {
                throw ApiException.invalid("Sub-recipe cycle through " + ing.getName());
            }
            RecipeLine l = new RecipeLine();
            l.setRecipeVersionId(v.getId());
            l.setIngredientId(ing.getId());
            l.setQuantity((in.unit() == null ? ing.getBaseUnit() : in.unit()).toBase(in.quantity(), ing.getBaseUnit()));
            l.setRemovable(in.removable());
            toSave.add(l);
        }
        recipes.saveAndFlush(v);
        lines.saveAll(toSave);
        return v;
    }

    /** True when {@code from} is {@code target} or uses it, directly or through other sub-recipes. */
    private boolean reaches(UUID from, UUID target, Set<UUID> visited) {
        if (from.equals(target)) {
            return true;
        }
        if (!visited.add(from)) {
            return false;
        }
        return recipes.findFirstByIngredientIdOrderByVersionDesc(from)
            .map(r -> lines.findByRecipeVersionId(r.getId()).stream().anyMatch(l -> reaches(l.getIngredientId(), target, visited)))
            .orElse(false);
    }

    /** A cost calculator over the restaurant's current purchase prices. */
    @Transactional(readOnly = true)
    public Costs costs(UUID restaurantId) {
        Map<UUID, Ingredient> byId = new HashMap<>();
        ingredients.findByRestaurantIdOrderByNameAsc(restaurantId).forEach(i -> byId.put(i.getId(), i));
        return new Costs(byId);
    }

    /**
     * Material cost from current prices, memoised for one request. Returns null wherever a
     * cost is unknown: the SRS prefers no figure to an invented one.
     */
    public final class Costs {
        private final Map<UUID, Ingredient> byId;
        private final Map<UUID, Optional<BigDecimal>> unitCosts = new HashMap<>();

        Costs(Map<UUID, Ingredient> byId) {
            this.byId = byId;
        }

        /** Cost of one reference unit; for a sub-recipe, its recipe cost divided by its yield. */
        public BigDecimal unitCost(UUID ingredientId) {
            Optional<BigDecimal> known = unitCosts.get(ingredientId);
            if (known != null) {
                return known.orElse(null);
            }
            unitCosts.put(ingredientId, Optional.empty()); // guards against a cycle in bad data
            Ingredient ing = byId.get(ingredientId);
            BigDecimal cost = null;
            if (ing != null && !ing.isSubRecipe()) {
                cost = ing.getUnitCost();
            } else if (ing != null) {
                cost = recipes.findFirstByIngredientIdOrderByVersionDesc(ingredientId)
                    .filter(r -> r.getYieldQty() != null && r.getYieldQty().signum() > 0)
                    .map(r -> {
                        BigDecimal total = recipeCost(r.getId());
                        return total == null ? null : total.divide(r.getYieldQty(), 6, RoundingMode.HALF_UP);
                    })
                    .orElse(null);
            }
            unitCosts.put(ingredientId, Optional.ofNullable(cost));
            return cost;
        }

        /** Cost of one recipe version at current prices, rounded to the centime. */
        public BigDecimal recipeCost(UUID recipeVersionId) {
            BigDecimal total = BigDecimal.ZERO;
            for (RecipeLine l : lines.findByRecipeVersionId(recipeVersionId)) {
                BigDecimal unit = unitCost(l.getIngredientId());
                if (unit == null) {
                    return null;
                }
                total = total.add(unit.multiply(l.getQuantity()));
            }
            return total.setScale(2, RoundingMode.HALF_UP);
        }
    }
}
