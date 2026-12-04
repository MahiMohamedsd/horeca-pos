package com.horeca.pos.catalog;

import com.horeca.pos.common.ApiException;
import com.horeca.pos.common.ErrorCode;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.*;
import org.springframework.stereotype.Service;

/** Versioned recipes, sub-recipe cycle check and material cost (FR-CAT-02, 03, 06, 07). */
@Service
public class RecipeService {

    /** One recipe line as typed: quantity in any compatible unit. */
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

    /** Writes a new version of a dish variant's recipe. Earlier versions are untouched. */
    public RecipeVersion saveForVariant(UUID restaurantId, UUID variantId, List<LineInput> input, UUID by) {
        int next = recipes.findFirstByVariantIdOrderByVersionDesc(variantId).map(r -> r.version + 1).orElse(1);
        RecipeVersion v = new RecipeVersion();
        v.restaurantId = restaurantId;
        v.variantId = variantId;
        v.version = next;
        v.createdBy = by;
        return write(v, restaurantId, input, null);
    }

    /** Writes a new version of a sub-recipe (dough, sauce...) with what one production yields. */
    public RecipeVersion saveForSubRecipe(UUID restaurantId, Ingredient sub, BigDecimal yieldQty, Unit yieldUnit,
                                          List<LineInput> input, UUID by) {
        if (!sub.subRecipe) {
            throw new ApiException(ErrorCode.VALIDATION_FAILED, "This ingredient is not a sub-recipe");
        }
        if (yieldQty == null || yieldQty.signum() <= 0) {
            throw new ApiException(ErrorCode.VALIDATION_FAILED, "Yield must be positive");
        }
        int next = recipes.findFirstByIngredientIdOrderByVersionDesc(sub.id).map(r -> r.version + 1).orElse(1);
        RecipeVersion v = new RecipeVersion();
        v.restaurantId = restaurantId;
        v.ingredientId = sub.id;
        v.version = next;
        v.yieldQty = yieldUnit.toBase(yieldQty, sub.baseUnit);
        v.createdBy = by;
        return write(v, restaurantId, input, sub.id);
    }

    private RecipeVersion write(RecipeVersion v, UUID restaurantId, List<LineInput> input, UUID subRecipeId) {
        if (input == null || input.isEmpty()) {
            throw new ApiException(ErrorCode.VALIDATION_FAILED, "A recipe needs at least one ingredient");
        }
        Set<UUID> seen = new HashSet<>();
        List<RecipeLine> toSave = new ArrayList<>();
        for (LineInput in : input) {
            Ingredient ing = ingredients.findByIdAndRestaurantId(in.ingredientId(), restaurantId)
                .orElseThrow(() -> new ApiException(ErrorCode.VALIDATION_FAILED, "Unknown ingredient " + in.ingredientId()));
            if (!seen.add(ing.id)) {
                throw new ApiException(ErrorCode.VALIDATION_FAILED, "Ingredient listed twice: " + ing.name);
            }
            if (in.quantity() == null || in.quantity().signum() <= 0) {
                throw new ApiException(ErrorCode.VALIDATION_FAILED, "Quantity must be positive for " + ing.name);
            }
            if (subRecipeId != null && reaches(ing.id, subRecipeId, new HashSet<>())) {
                throw new ApiException(ErrorCode.VALIDATION_FAILED, "Sub-recipe cycle through " + ing.name);
            }
            RecipeLine l = new RecipeLine();
            l.recipeVersionId = v.id;
            l.ingredientId = ing.id;
            l.quantity = (in.unit() == null ? ing.baseUnit : in.unit()).toBase(in.quantity(), ing.baseUnit);
            l.removable = in.removable();
            toSave.add(l);
        }
        recipes.saveAndFlush(v);
        lines.saveAll(toSave);
        return v;
    }

    /** True when `from` is `target` or uses it, directly or through other sub-recipes. */
    private boolean reaches(UUID from, UUID target, Set<UUID> visited) {
        if (from.equals(target)) return true;
        if (!visited.add(from)) return false;
        return recipes.findFirstByIngredientIdOrderByVersionDesc(from)
            .map(r -> lines.findByRecipeVersionId(r.id).stream().anyMatch(l -> reaches(l.ingredientId, target, visited)))
            .orElse(false);
    }

    /** Current material cost calculator. Returns null wherever a cost is unknown, never a guess. */
    public Costs costs(UUID restaurantId) {
        Map<UUID, Ingredient> byId = new HashMap<>();
        ingredients.findByRestaurantIdOrderByNameAsc(restaurantId).forEach(i -> byId.put(i.id, i));
        return new Costs(byId);
    }

    public final class Costs {
        private final Map<UUID, Ingredient> byId;
        private final Map<UUID, Optional<BigDecimal>> unitCosts = new HashMap<>();

        Costs(Map<UUID, Ingredient> byId) {
            this.byId = byId;
        }

        /** Cost of one base unit of an ingredient; sub-recipes = recipe cost / yield. */
        public BigDecimal unitCost(UUID ingredientId) {
            Optional<BigDecimal> known = unitCosts.get(ingredientId);
            if (known != null) return known.orElse(null);
            unitCosts.put(ingredientId, Optional.empty());   // guards against a cycle in bad data
            Ingredient ing = byId.get(ingredientId);
            BigDecimal cost = null;
            if (ing != null && !ing.subRecipe) {
                cost = ing.unitCost;
            } else if (ing != null) {
                cost = recipes.findFirstByIngredientIdOrderByVersionDesc(ingredientId)
                    .filter(r -> r.yieldQty != null && r.yieldQty.signum() > 0)
                    .map(r -> {
                        BigDecimal total = recipeCost(r.id);
                        return total == null ? null : total.divide(r.yieldQty, 6, RoundingMode.HALF_UP);
                    }).orElse(null);
            }
            unitCosts.put(ingredientId, Optional.ofNullable(cost));
            return cost;
        }

        public BigDecimal recipeCost(UUID recipeVersionId) {
            BigDecimal total = BigDecimal.ZERO;
            for (RecipeLine l : lines.findByRecipeVersionId(recipeVersionId)) {
                BigDecimal u = unitCost(l.ingredientId);
                if (u == null) return null;
                total = total.add(u.multiply(l.quantity));
            }
            return total.setScale(2, RoundingMode.HALF_UP);
        }
    }
}
