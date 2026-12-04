package com.horeca.pos.payment;

import com.horeca.pos.audit.AuditService;
import com.horeca.pos.common.ApiException;
import com.horeca.pos.common.Money;
import com.horeca.pos.identity.Actor;
import com.horeca.pos.ordering.*;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Promotional codes (PRO-01, PRO-02) and partner platforms (EXT-04..06, PLT-01).
 *
 * <p>A bill carries at most one commercial code, applied before its first payment: either a
 * promotion, which lowers what the customer pays, or a platform code, which keeps menu prices
 * and freezes the partner's commission rule on the bill (DEC-08 default).
 */
@Service
public class CommercialService {

    /** V1 serves Algeria: validity dates are local dates. */
    static final ZoneId ZONE = ZoneId.of("Africa/Algiers");

    public record PromoData(String code, Rate.Kind kind, BigDecimal value, LocalDate startsOn, LocalDate endsOn,
                            BigDecimal minAmount, Integer maxUses, Boolean active) {}

    public record PartnerData(String name, String code, Rate.Kind commissionKind, BigDecimal commissionValue, Boolean active) {}

    private final PaymentRepositories.Promos promos;
    private final PaymentRepositories.Partners partners;
    private final OrderingRepositories.Bills bills;
    private final OrderingRepositories.Lines lines;
    private final AuditService audit;
    private final ApplicationEventPublisher events;

    public CommercialService(PaymentRepositories.Promos promos, PaymentRepositories.Partners partners,
                             OrderingRepositories.Bills bills, OrderingRepositories.Lines lines, AuditService audit,
                             ApplicationEventPublisher events) {
        this.promos = promos;
        this.partners = partners;
        this.bills = bills;
        this.lines = lines;
        this.audit = audit;
        this.events = events;
    }

    // ------------------------------------------------------------------ promotions (administration)

    @Transactional
    public PromoCode createPromo(Actor manager, PromoData d) {
        Rate rate = rate(d.kind(), d.value());
        if (rate.value().signum() == 0) {
            throw ApiException.invalid("A promotion must give something");
        }
        PromoCode p = PromoCode.create(manager.restaurantId(), normalise(d.code()), rate);
        applyPromoData(p, d);
        try {
            promos.saveAndFlush(p);
        } catch (DataIntegrityViolationException duplicate) {
            throw ApiException.conflict("This code already exists");
        }
        audit.ok(manager.restaurantId(), "PROMO_CREATE", "promo", p.getId(), null);
        return p;
    }

    @Transactional
    public PromoCode updatePromo(Actor manager, UUID id, PromoData d) {
        PromoCode p = promos.findByIdAndRestaurantId(id, manager.restaurantId()).orElseThrow(ApiException::notFound);
        if (d.kind() != null || d.value() != null) {
            Rate rate = rate(d.kind() == null ? p.getKind() : d.kind(), d.value() == null ? p.getValue() : d.value());
            p.setKind(rate.kind());
            p.setValue(rate.value());
        }
        applyPromoData(p, d);
        audit.ok(manager.restaurantId(), "PROMO_UPDATE", "promo", p.getId(), null);
        return p;
    }

    @Transactional(readOnly = true)
    public List<PromoCode> promos(Actor manager) {
        return promos.findByRestaurantIdOrderByCreatedAtDesc(manager.restaurantId());
    }

    private static void applyPromoData(PromoCode p, PromoData d) {
        if (d.startsOn() != null) p.setStartsOn(d.startsOn());
        if (d.endsOn() != null) p.setEndsOn(d.endsOn());
        if (p.getStartsOn() != null && p.getEndsOn() != null && p.getEndsOn().isBefore(p.getStartsOn())) {
            throw ApiException.invalid("The end date is before the start date");
        }
        if (d.minAmount() != null) p.setMinAmount(Money.of(d.minAmount()));
        if (d.maxUses() != null) {
            if (d.maxUses() < Math.max(1, p.getUses())) {
                throw ApiException.invalid("The usage limit cannot be below the uses already made");
            }
            p.setMaxUses(d.maxUses());
        }
        if (d.active() != null) p.setActive(d.active());
    }

    // ------------------------------------------------------------------ partners (administration)

    @Transactional
    public Partner createPartner(Actor manager, PartnerData d) {
        if (d.name() == null || d.name().isBlank()) {
            throw ApiException.invalid("Name is required");
        }
        Partner p = Partner.create(manager.restaurantId(), d.name().strip(), normalise(d.code()),
            rate(d.commissionKind(), d.commissionValue()));
        try {
            partners.saveAndFlush(p);
        } catch (DataIntegrityViolationException duplicate) {
            throw ApiException.conflict("This code already exists");
        }
        audit.ok(manager.restaurantId(), "PARTNER_CREATE", "partner", p.getId(), null);
        return p;
    }

    /**
     * Changes a partner. A new commission applies to bills coded from now on; bills already
     * coded keep the rule they were given (PLT-01).
     */
    @Transactional
    public Partner updatePartner(Actor manager, UUID id, PartnerData d) {
        Partner p = partners.findByIdAndRestaurantId(id, manager.restaurantId()).orElseThrow(ApiException::notFound);
        if (d.name() != null && !d.name().isBlank()) p.setName(d.name().strip());
        if (d.commissionKind() != null || d.commissionValue() != null) {
            Rate r = rate(d.commissionKind() == null ? p.getCommissionKind() : d.commissionKind(),
                d.commissionValue() == null ? p.getCommissionValue() : d.commissionValue());
            p.setCommissionKind(r.kind());
            p.setCommissionValue(r.value());
        }
        if (d.active() != null) p.setActive(d.active());
        audit.ok(manager.restaurantId(), "PARTNER_UPDATE", "partner", p.getId(), null);
        return p;
    }

    @Transactional(readOnly = true)
    public List<Partner> partners(Actor manager) {
        return partners.findByRestaurantIdOrderByNameAsc(manager.restaurantId());
    }

    // ------------------------------------------------------------------ applying codes to bills

    /**
     * Applies a promotion to a bill (PRO-02), by the cashier or the customer on the QR page.
     * Only one code per bill, before the first payment, and never with a platform code.
     */
    @Transactional
    public Bill applyPromo(UUID restaurantId, UUID billId, String rawCode) {
        Bill bill = lockCodable(restaurantId, billId);
        PromoCode promo = promos.findByRestaurantIdAndCode(restaurantId, normalise(rawCode))
            .orElseThrow(() -> ApiException.invalid("Unknown code"));
        BigDecimal gross = BillMath.total(lines.findByBillId(bill.getId()));
        String refusal = promo.refusal(LocalDate.now(ZONE), gross);
        if (refusal != null) {
            throw ApiException.conflict(refusal);
        }
        promo.use();
        bill.applyPromotion(promo.getId(), promo.rate());
        changed(bill);
        return bill;
    }

    /** Applies a partner platform's code; done by the cashier only (EXT-05). */
    @Transactional
    public Bill applyPartner(Actor cashier, UUID billId, String rawCode) {
        Bill bill = lockCodable(cashier.restaurantId(), billId);
        if (bill.getSessionId() != null) {
            throw ApiException.conflict("Platform codes apply to orders without a table");
        }
        Partner partner = partners.findByRestaurantIdAndCode(cashier.restaurantId(), normalise(rawCode))
            .filter(Partner::isActive)
            .orElseThrow(() -> ApiException.invalid("Unknown platform code"));
        bill.applyPartner(partner.getId(), partner.commission());
        audit.ok(cashier.restaurantId(), "PARTNER_APPLY", "bill", bill.getId(), partner.getName());
        changed(bill);
        return bill;
    }

    private Bill lockCodable(UUID restaurantId, UUID billId) {
        Bill bill = bills.lock(billId, restaurantId).orElseThrow(ApiException::notFound);
        if (bill.getStatus() != Bill.Status.OPEN) {
            throw ApiException.conflict("This bill is closed");
        }
        if (bill.hasPayments()) {
            throw ApiException.conflict("Codes must be applied before the first payment");
        }
        if (bill.getPromoCodeId() != null || bill.getPartnerId() != null) {
            throw ApiException.conflict("This bill already has a code");
        }
        return bill;
    }

    private void changed(Bill bill) {
        events.publishEvent(new OrderingEvents.BillChanged(bill.getRestaurantId(), bill.getId(), null));
    }

    private static Rate rate(Rate.Kind kind, BigDecimal value) {
        if (kind == null || value == null) {
            throw ApiException.invalid("Kind and value are required");
        }
        if (value.signum() < 0 || (kind == Rate.Kind.PERCENT && value.compareTo(BigDecimal.valueOf(100)) > 0)) {
            throw ApiException.invalid("A percentage is between 0 and 100");
        }
        return new Rate(kind, Money.of(value));
    }

    /** Codes are compared without case or surrounding spaces. */
    private static String normalise(String code) {
        if (code == null || code.isBlank()) {
            throw ApiException.invalid("Code is required");
        }
        String c = code.strip().toUpperCase(Locale.ROOT);
        if (c.length() > 40) {
            throw ApiException.invalid("Code too long");
        }
        return c;
    }
}
