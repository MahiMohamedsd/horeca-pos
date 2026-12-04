package com.horeca.pos.stock;

import com.horeca.pos.audit.AuditService;
import com.horeca.pos.catalog.CatalogRepositories;
import com.horeca.pos.catalog.Ingredient;
import com.horeca.pos.catalog.Unit;
import com.horeca.pos.common.ApiException;
import com.horeca.pos.identity.Actor;
import java.math.BigDecimal;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Physical counts (FR-STK-05): the stock is set to what was counted and the difference is
 * journalled as an inventory adjustment, so the gap stays visible in reports.
 */
@Service
public class InventoryService {

    private final CatalogRepositories.Ingredients ingredients;
    private final StockService stock;
    private final AuditService audit;

    public InventoryService(CatalogRepositories.Ingredients ingredients, StockService stock, AuditService audit) {
        this.ingredients = ingredients;
        this.stock = stock;
        this.audit = audit;
    }

    /**
     * Records a count of one ingredient.
     *
     * @param unit unit of {@code quantity}; null means the ingredient's reference unit
     * @return the difference applied (counted minus expected), in the reference unit
     */
    @Transactional
    public BigDecimal count(Actor manager, UUID ingredientId, BigDecimal quantity, Unit unit, String note) {
        Ingredient i = ingredients.findByIdAndRestaurantId(ingredientId, manager.restaurantId())
            .orElseThrow(ApiException::notFound);
        BigDecimal counted = (unit == null ? i.getBaseUnit() : unit).toBase(quantity, i.getBaseUnit());
        BigDecimal delta = counted.subtract(stock.level(i.getId()));
        if (delta.signum() != 0) {
            stock.move(manager.restaurantId(), i.getId(), delta, MovementKind.INVENTORY_ADJUST,
                new StockService.Ref("count", null), note, manager.userId());
        }
        audit.okWithDetails(manager.restaurantId(), "STOCK_COUNT", "ingredient", i.getId(), note,
            "counted=" + counted.toPlainString() + " difference=" + delta.toPlainString());
        return delta;
    }
}
