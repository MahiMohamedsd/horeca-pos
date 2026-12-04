package com.horeca.pos.ordering;

import jakarta.persistence.*;
import java.math.BigDecimal;
import java.util.UUID;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;

/**
 * A line of an order. Price, recipe version and unit cost are copied at the time of sale and
 * never change afterwards (FR-CMD-03, FR-CAT-07). Two identical items with different notes
 * stay on two lines.
 *
 * <p>Quantities: {@code quantity = cancelled + paid + still due}. Paid quantities cannot be
 * cancelled (FR-ANN-02).
 */
@Entity
@Table(name = "order_line")
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class OrderLine {

    @Id
    private UUID id;
    private UUID restaurantId;
    private UUID orderId;
    private UUID billId;
    private UUID itemId;
    private UUID variantId;
    private UUID recipeVersionId;
    /** Category at the time of sale, used for printer routing. */
    private UUID categoryId;
    private String itemName;
    private String variantName;
    private int quantity;
    private int cancelledQty;
    private int paidQty;
    /** Variant price plus option supplements, per unit. */
    private BigDecimal unitPrice;
    /** Material cost per unit at the time of sale; null when unknown. */
    private BigDecimal unitCost;
    private String note;

    @SuppressWarnings("java:S107") // a line is created once, with all its sale-time facts
    public static OrderLine create(UUID restaurantId, UUID orderId, UUID billId, UUID itemId, UUID variantId,
                                   UUID recipeVersionId, UUID categoryId, String itemName, String variantName,
                                   int quantity, BigDecimal unitPrice, BigDecimal unitCost, String note) {
        OrderLine l = new OrderLine();
        l.id = UUID.randomUUID();
        l.restaurantId = restaurantId;
        l.orderId = orderId;
        l.billId = billId;
        l.itemId = itemId;
        l.variantId = variantId;
        l.recipeVersionId = recipeVersionId;
        l.categoryId = categoryId;
        l.itemName = itemName;
        l.variantName = variantName;
        l.quantity = quantity;
        l.unitPrice = unitPrice;
        l.unitCost = unitCost;
        l.note = note;
        return l;
    }

    /** Quantity neither cancelled nor paid. */
    public int dueQty() {
        return quantity - cancelledQty - paidQty;
    }

    /** Quantity still counted on the bill (paid or not). */
    public int activeQty() {
        return quantity - cancelledQty;
    }

    /** Amount of the active quantity. */
    public BigDecimal activeAmount() {
        return unitPrice.multiply(BigDecimal.valueOf(activeQty()));
    }

    /** Cancels part of the due quantity; the caller has checked {@code qty <= dueQty()}. */
    void cancel(int qty) {
        this.cancelledQty += qty;
    }

    /** Marks units as paid (payment by items, or free-amount allocation). */
    public void markPaid(int qty) {
        if (qty > dueQty()) {
            throw new IllegalStateException("Paying more than is due on line " + id);
        }
        this.paidQty += qty;
    }

    /** Moves the line with its order to another bill. */
    void moveTo(UUID billId) {
        this.billId = billId;
    }
}
