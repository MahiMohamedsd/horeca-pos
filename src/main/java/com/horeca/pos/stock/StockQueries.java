package com.horeca.pos.stock;

import com.horeca.pos.catalog.CatalogRepositories;
import com.horeca.pos.catalog.Ingredient;
import com.horeca.pos.catalog.Unit;
import com.horeca.pos.identity.Actor;
import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Current stock of each active ingredient, flagged when below its alert threshold (FR-STK-07). */
@Service
@Transactional(readOnly = true)
public class StockQueries {

    public record LevelView(UUID ingredientId, String name, Unit unit, Ingredient.Tracking tracking,
                            BigDecimal quantity, BigDecimal lowThreshold, boolean low) {}

    private final CatalogRepositories.Ingredients ingredients;
    private final StockService stock;

    public StockQueries(CatalogRepositories.Ingredients ingredients, StockService stock) {
        this.ingredients = ingredients;
        this.stock = stock;
    }

    public List<LevelView> levels(Actor manager) {
        Map<UUID, BigDecimal> levels = stock.levels(manager.restaurantId());
        return ingredients.findByRestaurantIdOrderByNameAsc(manager.restaurantId()).stream()
            .filter(Ingredient::isActive)
            .map(i -> {
                BigDecimal q = levels.getOrDefault(i.getId(), BigDecimal.ZERO);
                boolean low = i.getLowThreshold() != null && q.compareTo(i.getLowThreshold()) <= 0;
                return new LevelView(i.getId(), i.getName(), i.getBaseUnit(), i.getTracking(), q, i.getLowThreshold(), low);
            })
            .toList();
    }
}
