package com.horeca.pos.purchasing;

import com.horeca.pos.catalog.Unit;
import jakarta.persistence.*;
import java.math.BigDecimal;
import java.util.UUID;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;

/** One ingredient bought: quantity in the reference unit, and the price of one reference unit. */
@Entity
@Table(name = "purchase_line")
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class PurchaseLine {

    @Id
    private UUID id;
    private UUID purchaseId;
    private UUID ingredientId;
    private BigDecimal quantity;
    /** As typed: 5 KG. */
    private BigDecimal enteredQty;
    @Enumerated(EnumType.STRING)
    private Unit enteredUnit;
    private BigDecimal unitCost;
    private BigDecimal lineTotal;

    @SuppressWarnings("java:S107")
    PurchaseLine(UUID purchaseId, UUID ingredientId, BigDecimal quantity, BigDecimal enteredQty, Unit enteredUnit,
                 BigDecimal unitCost, BigDecimal lineTotal) {
        this.id = UUID.randomUUID();
        this.purchaseId = purchaseId;
        this.ingredientId = ingredientId;
        this.quantity = quantity;
        this.enteredQty = enteredQty;
        this.enteredUnit = enteredUnit;
        this.unitCost = unitCost;
        this.lineTotal = lineTotal;
    }
}
