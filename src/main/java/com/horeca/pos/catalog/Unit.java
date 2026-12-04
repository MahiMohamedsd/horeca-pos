package com.horeca.pos.catalog;

import com.horeca.pos.common.ApiException;
import com.horeca.pos.common.ErrorCode;
import java.math.BigDecimal;

/**
 * Units people type, and the three reference units stock is kept in: grams, millilitres, units.
 * Mass and volume never convert into each other without an explicit rule (SRS data invariants).
 */
public enum Unit {
    G("G", 1), KG("G", 1000),
    ML("ML", 1), CL("ML", 10), L("ML", 1000),
    UNIT("UNIT", 1);

    public final String base;
    public final BigDecimal factor;

    Unit(String base, long factor) {
        this.base = base;
        this.factor = BigDecimal.valueOf(factor);
    }

    public boolean isBase() {
        return name().equals(base);
    }

    /** Converts to the ingredient's base unit, or refuses incompatible units (STK-01). */
    public BigDecimal toBase(BigDecimal quantity, Unit ingredientBase) {
        if (!base.equals(ingredientBase.name())) {
            throw new ApiException(ErrorCode.VALIDATION_FAILED,
                "Incompatible units: " + name() + " for an ingredient counted in " + ingredientBase.name());
        }
        return quantity.multiply(factor);
    }
}
