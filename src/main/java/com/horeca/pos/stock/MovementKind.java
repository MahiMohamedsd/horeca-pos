package com.horeca.pos.stock;

/** Kinds of stock movement (STK-07). Sign conventions are given per kind. */
public enum MovementKind {
    /** Goods received from a supplier (positive). */
    RECEIPT,
    /** Deducted by a submitted order (negative). */
    CONSUMPTION,
    /** Sub-recipe produced into stock (positive). */
    PRODUCTION_IN,
    /** Raw ingredients used by a production (negative). */
    PRODUCTION_OUT,
    /** Order quantity cancelled before preparation, put back (positive). */
    RETURN,
    /** Physical loss declared outside an order: breakage, spoilage (negative). */
    LOSS,
    /** Correction after a physical count (either sign). */
    INVENTORY_ADJUST,
    /** Goods sent back to a supplier (negative). */
    SUPPLIER_RETURN
}
