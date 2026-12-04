package com.horeca.pos.ordering;

import jakarta.persistence.*;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.UUID;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

/**
 * The bill ("addition"): one per table occupation, or one per order without a table.
 *
 * <p>Its gross total is computed from its lines and never stored. The money fields below are
 * maintained by the payment module while holding a lock on this row, so two payments on the
 * same bill are always applied one after the other (PAY-06). See {@link BillMath} for how the
 * amounts combine.
 */
@Entity
@Table(name = "bill")
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class Bill {

    public enum Status { OPEN, CLOSED }

    @Id
    private UUID id;
    private UUID restaurantId;

    /** Human-friendly number, unique per restaurant. */
    private long number;

    /** The table occupation; null for an order without a table. */
    private UUID sessionId;

    @Enumerated(EnumType.STRING)
    private Channel channel;

    @Setter(AccessLevel.PACKAGE)
    @Enumerated(EnumType.STRING)
    private Status status;

    /** Sum of confirmed payments (net, after discount). */
    private BigDecimal paidAmount;

    /** Sum of electronic payments started but not yet confirmed or failed. */
    private BigDecimal pendingAmount;

    /** Sum of cash refunds; refunds never reopen the balance (REM-01). */
    private BigDecimal refundedAmount;

    /** Promotion applied (PRO-02); its discount rule is copied below. */
    private UUID promoCodeId;

    @Enumerated(EnumType.STRING)
    private Rate.Kind discountKind;
    private BigDecimal discountValue;

    /** Partner platform applied (EXT-05); its commission rule is copied below (PLT-01). */
    private UUID partnerId;

    @Enumerated(EnumType.STRING)
    private Rate.Kind commissionKind;
    private BigDecimal commissionValue;

    /** When everything was paid (PAY-07). The table stays occupied until someone frees it. */
    private Instant settledAt;

    /** Balance written off with the manager's authorisation when the table was freed unpaid. */
    private BigDecimal unpaidLoss;

    private Instant openedAt;

    @Setter(AccessLevel.PACKAGE)
    private Instant closedAt;

    /** Incremented on every change; clients send it back to detect concurrent edits. */
    private int version;

    public static Bill open(UUID restaurantId, long number, UUID sessionId, Channel channel) {
        Bill b = new Bill();
        b.id = UUID.randomUUID();
        b.restaurantId = restaurantId;
        b.number = number;
        b.sessionId = sessionId;
        b.channel = channel;
        b.status = Status.OPEN;
        b.paidAmount = BigDecimal.ZERO.setScale(2);
        b.pendingAmount = BigDecimal.ZERO.setScale(2);
        b.refundedAmount = BigDecimal.ZERO.setScale(2);
        b.openedAt = Instant.now();
        return b;
    }

    /**
     * Moves the bill to another occupation (table transfer). The bill keeps its id, number,
     * orders and history; only the table it is attached to changes.
     */
    void moveToSession(UUID newSessionId) {
        this.sessionId = newSessionId;
        touch();
    }

    /** Whether any money was received or is being received on this bill. */
    public boolean hasPayments() {
        return paidAmount.signum() > 0 || pendingAmount.signum() > 0;
    }

    /** Applies a promotion. The caller checked that no code is set and nothing is paid yet. */
    public void applyPromotion(UUID promoCodeId, Rate discount) {
        this.promoCodeId = promoCodeId;
        this.discountKind = discount.kind();
        this.discountValue = discount.value();
        touch();
    }

    /** Applies a partner platform code and freezes its commission rule on this bill. */
    public void applyPartner(UUID partnerId, Rate commission) {
        this.partnerId = partnerId;
        this.commissionKind = commission.kind();
        this.commissionValue = commission.value();
        touch();
    }

    /** The discount rule, or null without promotion. */
    public Rate discount() {
        return discountKind == null ? null : new Rate(discountKind, discountValue);
    }

    /** The frozen commission rule, or null without partner. */
    public Rate commission() {
        return commissionKind == null ? null : new Rate(commissionKind, commissionValue);
    }

    /** An electronic payment was started: its amount is reserved until it ends. */
    public void reservePending(BigDecimal amount) {
        this.pendingAmount = pendingAmount.add(amount);
        touch();
    }

    /** An electronic payment ended (confirmed or failed): its reservation is lifted. */
    public void releasePending(BigDecimal amount) {
        this.pendingAmount = pendingAmount.subtract(amount);
        touch();
    }

    /** Adds a confirmed payment. */
    public void addPaid(BigDecimal amount) {
        this.paidAmount = paidAmount.add(amount);
        touch();
    }

    public void addRefund(BigDecimal amount) {
        this.refundedAmount = refundedAmount.add(amount);
        touch();
    }

    /** Records that the balance reached zero (PAY-07); a bill without table is closed at once. */
    public void settle() {
        if (settledAt == null) {
            settledAt = Instant.now();
        }
        if (sessionId == null) {
            close();
        }
    }

    /** Closes the bill: the table was freed, or the order without table is finished. */
    public void close() {
        this.status = Status.CLOSED;
        this.closedAt = Instant.now();
        touch();
    }

    /** Frees the table with an unpaid balance, recorded as a financial loss (ESP-08). */
    public void writeOff(BigDecimal balance) {
        this.unpaidLoss = balance;
        close();
    }

    /** Marks a change for optimistic concurrency checks by the apps. */
    public void touch() {
        this.version++;
    }
}
