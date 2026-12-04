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
    /** Units touched by a payment, even partly; they can no longer be cancelled. */
    private int paidQty;
    /** Gross amount of this line covered by payments, confirmed or in progress. */
    private BigDecimal paidAmount;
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
        l.paidAmount = BigDecimal.ZERO.setScale(2);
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

    /** Gross amount still to be covered by a payment. */
    public BigDecimal unpaidAmount() {
        return activeAmount().subtract(paidAmount);
    }

    /**
     * Covers {@code gross} more of this line with a payment. Every unit touched, even partly
     * by a free amount, counts as paid so it cannot be cancelled or selected again.
     */
    public void allocate(BigDecimal gross) {
        if (gross.compareTo(unpaidAmount()) > 0) {
            throw new IllegalStateException("Paying more than is due on line " + id);
        }
        this.paidAmount = paidAmount.add(gross);
        recomputePaidQty();
    }

    /** Gives back an allocation of a failed electronic payment. */
    public void release(BigDecimal gross) {
        this.paidAmount = paidAmount.subtract(gross).max(BigDecimal.ZERO);
        recomputePaidQty();
    }

    private void recomputePaidQty() {
        if (unitPrice.signum() == 0) {
            this.paidQty = 0;
            return;
        }
        int touched = paidAmount.divide(unitPrice, 0, java.math.RoundingMode.CEILING).intValueExact();
        this.paidQty = Math.min(touched, activeQty());
    }

    /** Moves the line with its order to another bill. */
    void moveTo(UUID billId) {
        this.billId = billId;
    }
}
