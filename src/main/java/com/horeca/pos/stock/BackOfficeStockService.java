package com.horeca.pos.stock;

import com.horeca.pos.audit.AuditService;
import com.horeca.pos.catalog.CatalogRepositories;
import com.horeca.pos.catalog.Ingredient;
import com.horeca.pos.catalog.RecipeLine;
import com.horeca.pos.catalog.RecipeService;
import com.horeca.pos.catalog.RecipeVersion;
import com.horeca.pos.catalog.Unit;
import com.horeca.pos.common.ApiException;
import com.horeca.pos.common.Counters;
import com.horeca.pos.common.Money;
import com.horeca.pos.identity.Actor;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.*;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Stock work done in the back office: physical inventories (INV-01, INV-02), manual checks of
 * manually tracked ingredients (STK-05, STK-06), production of sub-recipes (STK-08) and returns
 * to suppliers (STK-07).
 */
@Service
public class BackOfficeStockService {

    /** States observed for manually tracked ingredients. */
    public enum State { AVAILABLE, LOW, OUT }

    /** One observation in an inventory: a quantity, a state, or both. */
    public record Observation(UUID ingredientId, BigDecimal quantity, Unit unit, State state, String reason) {}

    public record InventoryLine(UUID ingredientId, String ingredient, Unit unit, BigDecimal expected, BigDecimal counted,
                                BigDecimal difference, BigDecimal value, State state, String reason) {}

    public record InventoryResult(UUID id, long number, Instant takenAt, BigDecimal valueGap, List<InventoryLine> lines) {}

    public record DueCheck(UUID ingredientId, String ingredient, Ingredient.CheckFrequency frequency,
                           Ingredient.CheckMode mode, Instant lastCheckedAt, String lastState) {}

    private final CatalogRepositories.Ingredients ingredients;
    private final CatalogRepositories.Recipes recipes;
    private final CatalogRepositories.RecipeLines recipeLines;
    private final RecipeService recipeService;
    private final StockService stock;
    private final JdbcClient jdbc;
    private final Counters counters;
    private final AuditService audit;
    private final ApplicationEventPublisher events;

    @SuppressWarnings("java:S107") // wiring of collaborators
    public BackOfficeStockService(CatalogRepositories.Ingredients ingredients, CatalogRepositories.Recipes recipes,
                                  CatalogRepositories.RecipeLines recipeLines, RecipeService recipeService,
                                  StockService stock, JdbcClient jdbc, Counters counters, AuditService audit,
                                  ApplicationEventPublisher events) {
        this.ingredients = ingredients;
        this.recipes = recipes;
        this.recipeLines = recipeLines;
        this.recipeService = recipeService;
        this.stock = stock;
        this.jdbc = jdbc;
        this.counters = counters;
        this.audit = audit;
        this.events = events;
    }

    // ------------------------------------------------------------------ inventory

    /**
     * Records a physical inventory. For each quantity observed, the difference with the
     * expected stock is valued at cost and applied as an INVENTORY_ADJUST movement with its
     * reason and author (INV-02). States of manual ingredients are recorded as checks.
     */
    @Transactional
    public InventoryResult inventory(Actor manager, String note, List<Observation> observations) {
        if (observations == null || observations.isEmpty()) {
            throw ApiException.invalid("Enter at least one observation");
        }
        UUID id = UUID.randomUUID();
        long number = counters.next(manager.restaurantId(), "inventory");
        Instant now = Instant.now();
        RecipeService.Costs costs = recipeService.costs(manager.restaurantId());
        List<InventoryLine> result = new ArrayList<>();
        BigDecimal valueGap = BigDecimal.ZERO;
        boolean allValued = true;

        jdbc.sql("insert into inventory (id, restaurant_id, number, taken_at, taken_by, note) values (:id, :rid, :n, :at, :by, :note)")
            .param("id", id).param("rid", manager.restaurantId()).param("n", number).param("at", Timestamp.from(now))
            .param("by", manager.userId()).param("note", note).update();

        Set<UUID> seen = new HashSet<>();
        for (Observation o : observations) {
            Ingredient ing = ingredient(manager, o.ingredientId());
            if (!seen.add(ing.getId())) {
                throw ApiException.invalid(ing.getName() + " appears twice");
            }
            if (o.quantity() == null && o.state() == null) {
                throw ApiException.invalid(ing.getName() + ": enter a quantity or a state");
            }
            BigDecimal expected = null, counted = null, diff = null, value = null;
            if (o.quantity() != null) {
                if (o.quantity().signum() < 0) {
                    throw ApiException.invalid("Quantities cannot be negative");
                }
                expected = stock.level(ing.getId());
                counted = (o.unit() == null ? ing.getBaseUnit() : o.unit()).toBase(o.quantity(), ing.getBaseUnit());
                diff = counted.subtract(expected);
                BigDecimal unitCost = costs.unitCost(ing.getId());
                if (unitCost == null) {
                    allValued = false;
                } else {
                    value = Money.of(diff.multiply(unitCost));
                    valueGap = valueGap.add(value);
                }
                if (diff.signum() != 0) {
                    stock.move(manager.restaurantId(), ing.getId(), diff, MovementKind.INVENTORY_ADJUST,
                        new StockService.Ref("inventory", id.toString()), o.reason() == null ? note : o.reason(), manager.userId());
                }
            }
            if (o.state() != null) {
                saveCheck(manager, ing, o.state(), counted, o.reason());
            }
            jdbc.sql("""
                    insert into inventory_line (inventory_id, ingredient_id, expected, counted, difference, value, state, reason)
                    values (:id, :iid, :exp, :cnt, :diff, :val, :state, :reason)""")
                .param("id", id).param("iid", ing.getId()).param("exp", expected).param("cnt", counted).param("diff", diff)
                .param("val", value).param("state", o.state() == null ? null : o.state().name()).param("reason", o.reason())
                .update();
            result.add(new InventoryLine(ing.getId(), ing.getName(), ing.getBaseUnit(), expected, counted, diff, value,
                o.state(), o.reason()));
        }
        // The total gap is only meaningful when every difference could be valued.
        BigDecimal gap = allValued ? Money.of(valueGap) : null;
        jdbc.sql("update inventory set value_gap = :gap where id = :id").param("gap", gap).param("id", id).update();
        audit.okWithDetails(manager.restaurantId(), "INVENTORY", "inventory", id, note,
            "lines=" + result.size() + " valueGap=" + (gap == null ? "unknown" : gap.toPlainString()));
        return new InventoryResult(id, number, now, gap, result);
    }

    // ------------------------------------------------------------------ manual checks

    /** Sets how often a manually tracked ingredient is checked, and what is recorded (STK-05). */
    @Transactional
    public Ingredient schedule(Actor manager, UUID ingredientId, Ingredient.CheckFrequency frequency, Ingredient.CheckMode mode) {
        Ingredient ing = ingredient(manager, ingredientId);
        if (ing.getTracking() != Ingredient.Tracking.MANUAL) {
            throw ApiException.conflict("Only manually tracked ingredients have checks");
        }
        ing.setCheckFrequency(frequency);
        ing.setCheckMode(mode == null ? Ingredient.CheckMode.STATE : mode);
        return ing;
    }

    /** Records a check by the staff. A LOW or OUT state alerts the manager without blocking sales (STK-06). */
    @Transactional
    public void check(Actor staff, UUID ingredientId, State state, BigDecimal quantity, Unit unit, String note) {
        Ingredient ing = ingredient(staff, ingredientId);
        if (ing.getTracking() != Ingredient.Tracking.MANUAL) {
            throw ApiException.conflict("Automatically tracked ingredients are counted by inventory");
        }
        Ingredient.CheckMode mode = ing.getCheckMode() == null ? Ingredient.CheckMode.STATE : ing.getCheckMode();
        if ((mode != Ingredient.CheckMode.QUANTITY && state == null) || (mode != Ingredient.CheckMode.STATE && quantity == null)) {
            throw ApiException.invalid("This check needs " + switch (mode) {
                case QUANTITY -> "a quantity";
                case STATE -> "a state";
                case BOTH -> "a quantity and a state";
            });
        }
        BigDecimal qty = quantity == null ? null : (unit == null ? ing.getBaseUnit() : unit).toBase(quantity, ing.getBaseUnit());
        saveCheck(staff, ing, state, qty, note);
    }

    /** Manual ingredients whose scheduled check is due: never checked, or last check too old. */
    @Transactional(readOnly = true)
    public List<DueCheck> due(Actor staff) {
        List<DueCheck> out = new ArrayList<>();
        Instant now = Instant.now();
        for (Ingredient ing : ingredients.findByRestaurantIdOrderByNameAsc(staff.restaurantId())) {
            if (!ing.isActive() || ing.getTracking() != Ingredient.Tracking.MANUAL || ing.getCheckFrequency() == null) {
                continue;
            }
            var last = jdbc.sql("select checked_at, state from stock_check where ingredient_id = :id order by checked_at desc limit 1")
                .param("id", ing.getId())
                .query((rs, n) -> Map.entry(rs.getTimestamp(1).toInstant(), Optional.ofNullable(rs.getString(2))))
                .optional();
            Duration period = ing.getCheckFrequency() == Ingredient.CheckFrequency.DAILY ? Duration.ofDays(1) : Duration.ofDays(7);
            if (last.isEmpty() || last.get().getKey().plus(period).isBefore(now)) {
                out.add(new DueCheck(ing.getId(), ing.getName(), ing.getCheckFrequency(), ing.getCheckMode(),
                    last.map(Map.Entry::getKey).orElse(null), last.flatMap(Map.Entry::getValue).orElse(null)));
            }
        }
        return out;
    }

    private void saveCheck(Actor staff, Ingredient ing, State state, BigDecimal quantity, String note) {
        jdbc.sql("""
                insert into stock_check (id, restaurant_id, ingredient_id, state, quantity, note, checked_at, checked_by)
                values (:id, :rid, :iid, :state, :q, :note, :at, :by)""")
            .param("id", UUID.randomUUID()).param("rid", staff.restaurantId()).param("iid", ing.getId())
            .param("state", state == null ? null : state.name()).param("q", quantity).param("note", note)
            .param("at", Timestamp.from(Instant.now())).param("by", staff.userId())
            .update();
        if (state == State.LOW || state == State.OUT) {
            events.publishEvent(new StockEvents.ManualCheckAlert(staff.restaurantId(), ing.getId(), ing.getName(), state.name()));
        }
    }

    // ------------------------------------------------------------------ production and returns

    /**
     * Produces a quantity of a sub-recipe (STK-08): its ingredients leave the stock as
     * PRODUCTION_OUT, in proportion to the recipe's yield, and the sub-recipe enters as
     * PRODUCTION_IN. Sales then consume the sub-recipe, never its ingredients again.
     *
     * @return the new stock level of the sub-recipe
     */
    @Transactional
    public BigDecimal produce(Actor staff, UUID subRecipeId, BigDecimal quantity, Unit unit, String note) {
        Ingredient sub = ingredient(staff, subRecipeId);
        if (!sub.isSubRecipe()) {
            throw ApiException.conflict(sub.getName() + " is not a sub-recipe");
        }
        if (quantity == null || quantity.signum() <= 0) {
            throw ApiException.invalid("Quantity must be positive");
        }
        RecipeVersion recipe = recipes.findFirstByIngredientIdOrderByVersionDesc(sub.getId())
            .filter(r -> r.getYieldQty() != null && r.getYieldQty().signum() > 0)
            .orElseThrow(() -> ApiException.conflict(sub.getName() + " has no recipe yet"));
        BigDecimal produced = (unit == null ? sub.getBaseUnit() : unit).toBase(quantity, sub.getBaseUnit());
        BigDecimal factor = produced.divide(recipe.getYieldQty(), 10, RoundingMode.HALF_UP);
        Map<UUID, BigDecimal> needs = new HashMap<>();
        for (RecipeLine l : recipeLines.findByRecipeVersionId(recipe.getId())) {
            needs.merge(l.getIngredientId(), l.getQuantity().multiply(factor).setScale(3, RoundingMode.HALF_UP), BigDecimal::add);
        }
        StockService.Ref ref = new StockService.Ref("production", UUID.randomUUID().toString());
        stock.consume(staff.restaurantId(), needs, MovementKind.PRODUCTION_OUT, ref, staff.userId());
        stock.move(staff.restaurantId(), sub.getId(), produced, MovementKind.PRODUCTION_IN, ref, note, staff.userId());
        audit.okWithDetails(staff.restaurantId(), "PRODUCTION", "ingredient", sub.getId(), note,
            "quantity=" + produced.toPlainString());
        return stock.level(sub.getId());
    }

    /** Sends goods back to a supplier: stock leaves as SUPPLIER_RETURN, with the reason (STK-07). */
    @Transactional
    public BigDecimal returnToSupplier(Actor manager, UUID ingredientId, BigDecimal quantity, Unit unit, String reason) {
        Ingredient ing = ingredient(manager, ingredientId);
        if (quantity == null || quantity.signum() <= 0 || reason == null || reason.isBlank()) {
            throw ApiException.invalid("Quantity and reason are required");
        }
        BigDecimal qty = (unit == null ? ing.getBaseUnit() : unit).toBase(quantity, ing.getBaseUnit());
        stock.move(manager.restaurantId(), ing.getId(), qty.negate(), MovementKind.SUPPLIER_RETURN,
            new StockService.Ref("return", null), reason.strip(), manager.userId());
        audit.okWithDetails(manager.restaurantId(), "SUPPLIER_RETURN", "ingredient", ing.getId(), reason.strip(),
            "quantity=" + qty.toPlainString());
        return stock.level(ing.getId());
    }

    private Ingredient ingredient(Actor actor, UUID id) {
        return ingredients.findByIdAndRestaurantId(id, actor.restaurantId()).orElseThrow(ApiException::notFound);
    }
}
