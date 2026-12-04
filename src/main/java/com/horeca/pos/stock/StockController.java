package com.horeca.pos.stock;

import com.horeca.pos.catalog.CatalogRepositories;
import com.horeca.pos.catalog.Ingredient;
import com.horeca.pos.catalog.Unit;
import com.horeca.pos.common.ApiException;
import com.horeca.pos.identity.AccessGuard;
import com.horeca.pos.identity.Actor;
import com.horeca.pos.identity.Permission;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.web.bind.annotation.*;

/**
 * Stock and loss API.
 *
 * <p>Stock screens belong to the optional STOCK feature and to the manager. Losses created by
 * cancelling prepared dishes are confirmed or rejected at the till (FR-ANN-05), so that part
 * is available to whoever runs it, whatever the subscription.
 */
@RestController
@RequestMapping("/api")
public class StockController {

    /** Feature code of the stock module in the feature catalogue. */
    static final String FEATURE = "STOCK";

    /** A counted quantity: the stock is set to it and the difference is journalled (FR-STK-05). */
    public record CountRequest(@NotNull UUID ingredientId, @NotNull @DecimalMin("0") BigDecimal quantity, Unit unit,
                               @Size(max = 300) String note) {}

    public record ManualLossRequest(@NotNull UUID ingredientId, @NotNull @DecimalMin(value = "0", inclusive = false) BigDecimal quantity,
                                    Unit unit, @NotBlank @Size(max = 300) String reason) {}

    public record RejectRequest(@Size(max = 300) String reason) {}

    public record LossView(UUID id, Loss.Origin origin, Loss.Status status, String description, BigDecimal quantity,
                           BigDecimal value, String reason, Instant declaredAt) {}

    private final AccessGuard guard;
    private final InventoryService inventory;
    private final StockQueries queries;
    private final LossService losses;
    private final CatalogRepositories.Ingredients ingredients;

    public StockController(AccessGuard guard, InventoryService inventory, StockQueries queries, LossService losses,
                           CatalogRepositories.Ingredients ingredients) {
        this.guard = guard;
        this.inventory = inventory;
        this.queries = queries;
        this.losses = losses;
        this.ingredients = ingredients;
    }

    @GetMapping("/stock")
    public List<StockQueries.LevelView> levels() {
        return queries.levels(guard.restaurant(Permission.BACK_OFFICE, FEATURE));
    }

    /** Records a physical count of one ingredient and returns its new level. */
    @PostMapping("/stock/counts")
    public StockQueries.LevelView count(@Valid @RequestBody CountRequest req) {
        Actor manager = guard.restaurant(Permission.BACK_OFFICE, FEATURE);
        inventory.count(manager, req.ingredientId(), req.quantity(), req.unit(), req.note());
        return queries.levels(manager).stream().filter(l -> l.ingredientId().equals(req.ingredientId()))
            .findFirst().orElseThrow(ApiException::notFound);
    }

    /** Declares a loss of an ingredient (spoiled, broken); it waits for confirmation. */
    @PostMapping("/losses")
    public LossView declare(@Valid @RequestBody ManualLossRequest req) {
        Actor manager = guard.restaurant(Permission.BACK_OFFICE, FEATURE);
        Ingredient i = ingredient(manager, req.ingredientId());
        BigDecimal qty = (req.unit() == null ? i.getBaseUnit() : req.unit()).toBase(req.quantity(), i.getBaseUnit());
        BigDecimal value = i.getUnitCost() == null ? null : i.getUnitCost().multiply(qty);
        return view(losses.declareManual(manager, i.getId(), i.getName(), qty, value, req.reason()));
    }

    @GetMapping("/losses/pending")
    public List<LossView> pending() {
        return losses.pending(guard.restaurant(Permission.CASH_OPERATE)).stream().map(StockController::view).toList();
    }

    @PostMapping("/losses/{id}/confirm")
    public LossView confirm(@PathVariable UUID id) {
        return view(losses.confirm(guard.restaurant(Permission.CASH_OPERATE), id));
    }

    @PostMapping("/losses/{id}/reject")
    public LossView reject(@PathVariable UUID id, @Valid @RequestBody RejectRequest req) {
        return view(losses.reject(guard.restaurant(Permission.CASH_OPERATE), id, req.reason()));
    }

    private Ingredient ingredient(Actor manager, UUID id) {
        return ingredients.findByIdAndRestaurantId(id, manager.restaurantId()).orElseThrow(ApiException::notFound);
    }

    private static LossView view(Loss l) {
        return new LossView(l.getId(), l.getOrigin(), l.getStatus(), l.getDescription(), l.getQuantity(), l.getValue(),
            l.getReason(), l.getDeclaredAt());
    }
}
