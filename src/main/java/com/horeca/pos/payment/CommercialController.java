package com.horeca.pos.payment;

import com.horeca.pos.identity.AccessGuard;
import com.horeca.pos.identity.Permission;
import com.horeca.pos.ordering.Rate;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

/** Administration of promotional codes (PRO-01) and partner platforms (EXT-04, EXT-05). */
@RestController
@RequestMapping("/api")
public class CommercialController {

    public record PromoRequest(@Size(min = 1, max = 40) String code, Rate.Kind kind, @DecimalMin("0") BigDecimal value,
                               LocalDate startsOn, LocalDate endsOn, @DecimalMin("0") BigDecimal minAmount,
                               @Min(1) Integer maxUses, Boolean active) {}

    public record PromoView(UUID id, String code, Rate.Kind kind, BigDecimal value, LocalDate startsOn, LocalDate endsOn,
                            BigDecimal minAmount, Integer maxUses, int uses, boolean active) {}

    public record PartnerRequest(@Size(min = 1, max = 80) String name, @Size(min = 1, max = 40) String code,
                                 Rate.Kind commissionKind, @DecimalMin("0") BigDecimal commissionValue, Boolean active) {}

    public record PartnerView(UUID id, String name, String code, Rate.Kind commissionKind, BigDecimal commissionValue,
                              boolean active) {}

    public record PayoutRequest(@jakarta.validation.constraints.NotNull UUID partnerId, LocalDate receivedOn,
                                @jakarta.validation.constraints.NotNull @DecimalMin(value = "0", inclusive = false) BigDecimal amount,
                                @Size(max = 80) String reference, LocalDate periodFrom, LocalDate periodTo,
                                @Size(max = 300) String note) {}

    private final AccessGuard guard;
    private final CommercialService service;
    private final PartnerAccounts accounts;

    public CommercialController(AccessGuard guard, CommercialService service, PartnerAccounts accounts) {
        this.guard = guard;
        this.service = service;
        this.accounts = accounts;
    }

    // ---- partner payouts and statements (PLT-03..05), manager only

    @PostMapping("/partner-payouts")
    @ResponseStatus(HttpStatus.CREATED)
    public PartnerAccounts.Payout recordPayout(@Valid @RequestBody PayoutRequest r) {
        return accounts.recordPayout(guard.restaurant(Permission.BACK_OFFICE, PaymentController.PARTNERS),
            new PartnerAccounts.PayoutData(r.partnerId(), r.receivedOn(), r.amount(), r.reference(), r.periodFrom(),
                r.periodTo(), r.note()));
    }

    @GetMapping("/partner-payouts")
    public List<PartnerAccounts.Payout> payouts(@RequestParam(required = false) UUID partnerId) {
        return accounts.payouts(guard.restaurant(Permission.BACK_OFFICE, PaymentController.PARTNERS), partnerId);
    }

    @GetMapping("/partner-statements")
    public List<PartnerAccounts.Statement> statements(@RequestParam LocalDate from, @RequestParam LocalDate to) {
        return accounts.statements(guard.restaurantAny(Permission.BACK_OFFICE, Permission.REPORTS_VIEW), from, to);
    }

    @GetMapping("/promo-codes")
    public List<PromoView> promos() {
        return service.promos(guard.restaurant(Permission.SETUP_MANAGE)).stream().map(CommercialController::view).toList();
    }

    @PostMapping("/promo-codes")
    @ResponseStatus(HttpStatus.CREATED)
    public PromoView createPromo(@Valid @RequestBody PromoRequest r) {
        return view(service.createPromo(guard.restaurant(Permission.SETUP_MANAGE), data(r)));
    }

    @PatchMapping("/promo-codes/{id}")
    public PromoView updatePromo(@PathVariable UUID id, @Valid @RequestBody PromoRequest r) {
        return view(service.updatePromo(guard.restaurant(Permission.SETUP_MANAGE), id, data(r)));
    }

    @GetMapping("/partners")
    public List<PartnerView> partners() {
        return service.partners(guard.restaurant(Permission.SETUP_MANAGE, PaymentController.PARTNERS)).stream()
            .map(CommercialController::view).toList();
    }

    @PostMapping("/partners")
    @ResponseStatus(HttpStatus.CREATED)
    public PartnerView createPartner(@Valid @RequestBody PartnerRequest r) {
        return view(service.createPartner(guard.restaurant(Permission.SETUP_MANAGE, PaymentController.PARTNERS), data(r)));
    }

    @PatchMapping("/partners/{id}")
    public PartnerView updatePartner(@PathVariable UUID id, @Valid @RequestBody PartnerRequest r) {
        return view(service.updatePartner(guard.restaurant(Permission.SETUP_MANAGE, PaymentController.PARTNERS), id, data(r)));
    }

    private static CommercialService.PromoData data(PromoRequest r) {
        return new CommercialService.PromoData(r.code(), r.kind(), r.value(), r.startsOn(), r.endsOn(), r.minAmount(),
            r.maxUses(), r.active());
    }

    private static CommercialService.PartnerData data(PartnerRequest r) {
        return new CommercialService.PartnerData(r.name(), r.code(), r.commissionKind(), r.commissionValue(), r.active());
    }

    private static PromoView view(PromoCode p) {
        return new PromoView(p.getId(), p.getCode(), p.getKind(), p.getValue(), p.getStartsOn(), p.getEndsOn(),
            p.getMinAmount(), p.getMaxUses(), p.getUses(), p.isActive());
    }

    private static PartnerView view(Partner p) {
        return new PartnerView(p.getId(), p.getName(), p.getCode(), p.getCommissionKind(), p.getCommissionValue(), p.isActive());
    }
}
