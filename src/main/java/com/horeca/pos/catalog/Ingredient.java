package com.horeca.pos.catalog;

import jakarta.persistence.*;
import java.math.BigDecimal;
import java.util.UUID;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

/**
 * Something the restaurant buys or prepares and keeps in stock: a raw material (flour), a
 * resold product (a bottle of water) or a sub-recipe (pizza dough) produced in advance.
 */
@Entity
@Table(name = "ingredient")
@Getter
@Setter
@NoArgsConstructor
public class Ingredient {

    /** How stock is followed (CDC section on hybrid stock). */
    public enum Tracking {
        /** Deducted by recipe at each submitted order; a sale is refused when it runs out. */
        AUTOMATIC,
        /** Checked by hand on a schedule (sugar, spices); never blocks a sale. */
        MANUAL
    }

    @Id
    private UUID id = UUID.randomUUID();
    private UUID restaurantId;
    private String name;

    /** G, ML or UNIT: every quantity of this ingredient is stored in this unit. */
    @Enumerated(EnumType.STRING)
    private Unit baseUnit;

    @Enumerated(EnumType.STRING)
    private Tracking tracking;

    /**
     * Current cost of one reference unit (1 g, 1 ml or 1 unit), updated from purchases.
     * Null for a sub-recipe, whose cost comes from its recipe and yield.
     */
    private BigDecimal unitCost;

    /** Produced in house from its own recipe; see {@link RecipeVersion#getYieldQty()}. */
    private boolean subRecipe;

    /** Stock level under which the manager is alerted (STK-06); null for no alert. */
    private BigDecimal lowThreshold;

    private boolean active = true;

    /** For manually tracked ingredients: how often they should be checked (STK-05). */
    public enum CheckFrequency { DAILY, WEEKLY }

    /** What a manual check records: a quantity, a state, or both (STK-05). */
    public enum CheckMode { QUANTITY, STATE, BOTH }

    @Enumerated(EnumType.STRING)
    private CheckFrequency checkFrequency;

    @Enumerated(EnumType.STRING)
    private CheckMode checkMode;
}
