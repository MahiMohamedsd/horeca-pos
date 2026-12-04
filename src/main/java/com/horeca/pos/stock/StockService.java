package com.horeca.pos.stock;

import com.horeca.pos.catalog.CatalogRepositories;
import com.horeca.pos.catalog.Ingredient;
import com.horeca.pos.common.ApiException;
import com.horeca.pos.common.ErrorCode;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.*;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/**
 * Moves stock and writes the journal. Every method joins the caller's transaction, so an
 * order and its stock deduction commit or roll back together (NFR-TRV-03).
 *
 * <p>Deductions use a conditional update ({@code ... where quantity >= :q}), so two orders for
 * the last portion cannot both succeed: the database serialises them on the row and the
 * second finds too little (AT-03). Rows are updated in ingredient-id order to avoid deadlocks.
 */
@Service
public class StockService {

    /** A missing quantity, reported to the person who submitted the order (STK-04). */
    public record Shortage(UUID ingredientId, String ingredient, BigDecimal needed, BigDecimal available) {}

    /** Reference to the business object that caused a movement (an order, a purchase...). */
    public record Ref(String type, String id) {}

    private final JdbcClient jdbc;
    private final CatalogRepositories.Ingredients ingredients;
    private final ApplicationEventPublisher events;

    public StockService(JdbcClient jdbc, CatalogRepositories.Ingredients ingredients, ApplicationEventPublisher events) {
        this.jdbc = jdbc;
        this.ingredients = ingredients;
        this.events = events;
    }

    /**
     * Deducts quantities for a sale. Only automatically tracked ingredients are deducted; the
     * others are followed by manual checks and never block a sale (STK-05, STK-06).
     *
     * @param needs quantities per ingredient, in reference units
     * @throws ApiException STOCK_INSUFFICIENT with the list of shortages; nothing is deducted
     */
    @Transactional(propagation = Propagation.MANDATORY)
    public void consume(UUID restaurantId, Map<UUID, BigDecimal> needs, Ref ref, UUID actorId) {
        consume(restaurantId, needs, MovementKind.CONSUMPTION, ref, actorId);
    }

    /**
     * Same as {@link #consume(UUID, Map, Ref, UUID)} with another movement kind, for
     * ingredients used up by a sub-recipe production (STK-08).
     */
    @Transactional(propagation = Propagation.MANDATORY)
    public void consume(UUID restaurantId, Map<UUID, BigDecimal> needs, MovementKind kind, Ref ref, UUID actorId) {
        Map<UUID, BigDecimal> tracked = automaticOnly(restaurantId, needs);
        List<Shortage> shortages = new ArrayList<>();
        for (var e : new TreeMap<>(tracked).entrySet()) {
            int updated = jdbc.sql("""
                    update stock_level set quantity = quantity - :q
                    where ingredient_id = :id and restaurant_id = :rid and quantity >= :q""")
                .param("q", e.getValue()).param("id", e.getKey()).param("rid", restaurantId)
                .update();
            if (updated == 0) {
                shortages.add(new Shortage(e.getKey(), name(e.getKey()), e.getValue(), level(e.getKey())));
            }
        }
        if (!shortages.isEmpty()) {
            // Warn the manager first (NOT-01): the notification is saved in its own transaction.
            shortages.forEach(sh -> events.publishEvent(new StockEvents.ShortageRefused(restaurantId, sh.ingredientId(),
                sh.ingredient(), sh.needed(), sh.available())));
            // The exception rolls back the deductions already made in this transaction.
            throw new ApiException(ErrorCode.STOCK_INSUFFICIENT,
                "Not enough stock: " + String.join(", ", shortages.stream().map(Shortage::ingredient).toList()),
                Map.of("shortages", shortages));
        }
        tracked.forEach((id, q) -> journal(restaurantId, id, q.negate(), kind, ref, null, actorId));
        tracked.keySet().forEach(id -> checkThreshold(restaurantId, id, tracked.get(id)));
    }

    /**
     * Announces an ingredient that this deduction brought to or below its alert threshold
     * (STK-06). Only the crossing is announced, not every later sale under the threshold.
     */
    private void checkThreshold(UUID restaurantId, UUID ingredientId, BigDecimal deducted) {
        Ingredient ing = ingredients.findById(ingredientId).orElse(null);
        if (ing == null || ing.getLowThreshold() == null) {
            return;
        }
        BigDecimal now = level(ingredientId);
        boolean wasAbove = now.add(deducted).compareTo(ing.getLowThreshold()) > 0;
        if (wasAbove && now.compareTo(ing.getLowThreshold()) <= 0) {
            events.publishEvent(new StockEvents.LowStock(restaurantId, ingredientId, ing.getName(), now,
                ing.getLowThreshold(), ing.getBaseUnit().name()));
        }
    }

    /**
     * Puts back quantities of an order line cancelled before preparation (FR-ANN-04).
     * Mirrors {@link #consume}: only automatically tracked ingredients.
     */
    @Transactional(propagation = Propagation.MANDATORY)
    public void giveBack(UUID restaurantId, Map<UUID, BigDecimal> quantities, Ref ref, UUID actorId) {
        automaticOnly(restaurantId, quantities).forEach((id, q) -> {
            add(restaurantId, id, q);
            journal(restaurantId, id, q, MovementKind.RETURN, ref, null, actorId);
        });
    }

    /**
     * Records any other movement (receipt, adjustment, loss, production...). The resulting
     * level may not be negative.
     *
     * @param signedQuantity positive to add, negative to remove, in the reference unit
     */
    @Transactional(propagation = Propagation.MANDATORY)
    public void move(UUID restaurantId, UUID ingredientId, BigDecimal signedQuantity, MovementKind kind,
                     Ref ref, String note, UUID actorId) {
        if (signedQuantity.signum() >= 0) {
            add(restaurantId, ingredientId, signedQuantity);
        } else {
            int updated = jdbc.sql("""
                    update stock_level set quantity = quantity + :q
                    where ingredient_id = :id and restaurant_id = :rid and quantity + :q >= 0""")
                .param("q", signedQuantity).param("id", ingredientId).param("rid", restaurantId)
                .update();
            if (updated == 0) {
                throw new ApiException(ErrorCode.STOCK_INSUFFICIENT, "Not enough stock of " + name(ingredientId),
                    Map.of("shortages", List.of(new Shortage(ingredientId, name(ingredientId), signedQuantity.negate(), level(ingredientId)))));
            }
        }
        journal(restaurantId, ingredientId, signedQuantity, kind, ref, note, actorId);
    }

    /** Current quantity of one ingredient (zero when it has never been stocked). */
    @Transactional(readOnly = true)
    public BigDecimal level(UUID ingredientId) {
        return jdbc.sql("select quantity from stock_level where ingredient_id = :id")
            .param("id", ingredientId).query(BigDecimal.class).optional().orElse(BigDecimal.ZERO);
    }

    /** Current quantities of all stocked ingredients of a restaurant. */
    @Transactional(readOnly = true)
    public Map<UUID, BigDecimal> levels(UUID restaurantId) {
        Map<UUID, BigDecimal> result = new HashMap<>();
        jdbc.sql("select ingredient_id, quantity from stock_level where restaurant_id = :rid")
            .param("rid", restaurantId)
            .query((rs, n) -> Map.entry(rs.getObject(1, UUID.class), rs.getBigDecimal(2)))
            .list().forEach(e -> result.put(e.getKey(), e.getValue()));
        return result;
    }

    private Map<UUID, BigDecimal> automaticOnly(UUID restaurantId, Map<UUID, BigDecimal> quantities) {
        Map<UUID, BigDecimal> result = new HashMap<>();
        quantities.forEach((id, q) -> {
            Ingredient ing = ingredients.findByIdAndRestaurantId(id, restaurantId).orElseThrow(ApiException::notFound);
            if (ing.getTracking() == Ingredient.Tracking.AUTOMATIC && q.signum() > 0) {
                result.merge(id, q, BigDecimal::add);
            }
        });
        return result;
    }

    /** Adds to a level, creating the row the first time an ingredient is stocked. */
    private void add(UUID restaurantId, UUID ingredientId, BigDecimal quantity) {
        jdbc.sql("""
                insert into stock_level (ingredient_id, restaurant_id, quantity) values (:id, :rid, :q)
                on conflict (ingredient_id) do update set quantity = stock_level.quantity + excluded.quantity""")
            .param("id", ingredientId).param("rid", restaurantId).param("q", quantity)
            .update();
    }

    /** Journal entry, valued at the ingredient's current cost (null for sub-recipes until costed). */
    private void journal(UUID restaurantId, UUID ingredientId, BigDecimal quantity, MovementKind kind,
                         Ref ref, String note, UUID actorId) {
        BigDecimal unitCost = ingredients.findById(ingredientId).map(Ingredient::getUnitCost).orElse(null);
        jdbc.sql("""
                insert into stock_movement (restaurant_id, ingredient_id, quantity, kind, unit_cost, ref_type, ref_id, note, at, actor_id)
                values (:rid, :iid, :q, :kind, :cost, :rtype, :rref, :note, :at, :actor)""")
            .param("rid", restaurantId).param("iid", ingredientId).param("q", quantity).param("kind", kind.name())
            .param("cost", unitCost).param("rtype", ref == null ? null : ref.type()).param("rref", ref == null ? null : ref.id())
            .param("note", note).param("at", java.sql.Timestamp.from(Instant.now())).param("actor", actorId)
            .update();
    }

    private String name(UUID ingredientId) {
        return ingredients.findById(ingredientId).map(Ingredient::getName).orElse(ingredientId.toString());
    }
}
