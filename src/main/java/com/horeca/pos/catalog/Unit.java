package com.horeca.pos.catalog;

import com.horeca.pos.common.ApiException;
import java.math.BigDecimal;

/**
 * Units people type, and the three reference units stock is kept in: grams ({@link #G}),
 * millilitres ({@link #ML}) and units ({@link #UNIT}). Mass and volume never convert into each
 * other without an explicit rule (SRS data invariants, STK-01).
 */
public enum Unit {
    G("G", 1), KG("G", 1000),
    ML("ML", 1), CL("ML", 10), L("ML", 1000),
    UNIT("UNIT", 1);

    /** Name of the reference unit of this unit's family. */
    public final String base;

    /** How many reference units one of this unit is worth (1 KG = 1000 G). */
    public final BigDecimal factor;

    Unit(String base, long factor) {
        this.base = base;
        this.factor = BigDecimal.valueOf(factor);
    }

    /** True for G, ML and UNIT, the only units an ingredient can be counted in. */
    public boolean isBase() {
        return name().equals(base);
    }

    /**
     * Converts a quantity in this unit to the ingredient's reference unit.
     *
     * @throws ApiException VALIDATION_FAILED when the families differ (kilograms of milk)
     */
    public BigDecimal toBase(BigDecimal quantity, Unit ingredientBase) {
        if (!base.equals(ingredientBase.name())) {
            throw ApiException.invalid("Incompatible units: " + name() + " for an ingredient counted in " + ingredientBase.name());
        }
        return quantity.multiply(factor);
    }
}
