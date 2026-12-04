package com.horeca.pos.ordering;

import com.horeca.pos.catalog.CatalogRepositories;
import com.horeca.pos.catalog.ItemOption;
import com.horeca.pos.catalog.RecipeLine;
import com.horeca.pos.catalog.RecipeService;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.*;
import org.springframework.stereotype.Component;

/**
 * The ingredients one unit of a line really uses: its recipe version, minus removed
 * ingredients, plus extras (FR-CAT-03, STK-02). Used to deduct stock at submission and to put
 * back the same quantities when a line is cancelled before preparation.
 */
@Component
public class EffectiveRecipe {

    private final CatalogRepositories.RecipeLines recipeLines;

    public EffectiveRecipe(CatalogRepositories.RecipeLines recipeLines) {
        this.recipeLines = recipeLines;
    }

    /** Quantities per ingredient for ONE unit, in reference units. */
    public Map<UUID, BigDecimal> perUnit(UUID recipeVersionId, List<ItemOption> options) {
        Map<UUID, BigDecimal> needs = new HashMap<>();
        if (recipeVersionId != null) {
            for (RecipeLine l : recipeLines.findByRecipeVersionId(recipeVersionId)) {
                needs.merge(l.getIngredientId(), l.getQuantity(), BigDecimal::add);
            }
        }
        for (ItemOption o : options) {
            if (o.getIngredientId() == null) {
                continue;
            }
            if (o.getKind() == ItemOption.Kind.REMOVE) {
                needs.remove(o.getIngredientId());
            } else if (o.getQuantity() != null) {
                needs.merge(o.getIngredientId(), o.getQuantity(), BigDecimal::add);
            }
        }
        return needs;
    }

    /** {@link #perUnit} multiplied by a quantity. */
    public static Map<UUID, BigDecimal> times(Map<UUID, BigDecimal> perUnit, int quantity) {
        Map<UUID, BigDecimal> result = new HashMap<>();
        BigDecimal q = BigDecimal.valueOf(quantity);
        perUnit.forEach((id, v) -> result.put(id, v.multiply(q)));
        return result;
    }

    /** Adds {@code more} into {@code total}. */
    public static void accumulate(Map<UUID, BigDecimal> total, Map<UUID, BigDecimal> more) {
        more.forEach((id, v) -> total.merge(id, v, BigDecimal::add));
    }

    /** Material cost of one unit at current prices; null when any cost is unknown. */
    public static BigDecimal cost(Map<UUID, BigDecimal> perUnit, RecipeService.Costs costs) {
        BigDecimal total = BigDecimal.ZERO;
        for (var e : perUnit.entrySet()) {
            BigDecimal unit = costs.unitCost(e.getKey());
            if (unit == null) {
                return null;
            }
            total = total.add(unit.multiply(e.getValue()));
        }
        return total.setScale(2, RoundingMode.HALF_UP);
    }
}
