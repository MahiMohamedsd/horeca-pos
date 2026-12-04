package com.horeca.pos.payment;

import com.horeca.pos.common.ApiException;
import com.horeca.pos.identity.AccessGuard;
import com.horeca.pos.identity.Actor;
import com.horeca.pos.identity.ManagerApproval;
import com.horeca.pos.identity.Permission;
import com.horeca.pos.ordering.OrderQueries;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

/**
 * Till API: payments, refunds, codes and freeing tables. Taking money needs
 * {@link Permission#CASH_OPERATE}; servers may read a bill's payments and free a fully paid table.
 */
@RestController
@RequestMapping("/api")
public class PaymentController {

    /** Feature that enables partner platforms (EXT-04). */
    static final String PARTNERS = "PARTNERS";

    public record ItemRequest(@NotNull UUID lineId, @Min(1) int units) {}

    public record PaymentRequest(@NotNull UUID requestId, @NotNull Payment.Method method, Payment.Mode mode,
                                 List<@Valid ItemRequest> items, @DecimalMin(value = "0", inclusive = false) BigDecimal amount,
                                 Map<String, Integer> received, @Size(max = 80) String reference,
                                 ManagerApproval.Credentials managerApproval) {}

    public record CashView(BigDecimal received, BigDecimal change, Map<String, Integer> giveBack, BigDecimal changeShortfall) {}

    public record PaymentView(UUID id, long number, Payment.Method method, Payment.Status status, Payment.Mode mode,
                              BigDecimal amount, BigDecimal refundable, String reference, Instant createdAt,
                              Instant confirmedAt, String failedReason) {}

    public record PaymentResult(PaymentView payment, CashView cash, OrderQueries.BillView bill) {}

    public record RefundRequest(@NotNull UUID requestId, @NotNull @DecimalMin(value = "0", inclusive = false) BigDecimal amount,
                                @NotBlank @Size(max = 300) String reason) {}

    public record RefundView(UUID id, UUID paymentId, BigDecimal amount, String reason, Instant at) {}

    public record FreeRequest(@Size(max = 300) String reason, ManagerApproval.Credentials managerApproval) {}

    public record CodeRequest(@NotBlank @Size(max = 40) String code) {}

    private final AccessGuard guard;
    private final PaymentService service;
    private final CommercialService commercial;
    private final PaymentRepositories.Payments payments;
    private final Receipts receipts;
    private final OrderQueries bills;

    public PaymentController(AccessGuard guard, PaymentService service, CommercialService commercial,
                             PaymentRepositories.Payments payments, Receipts receipts, OrderQueries bills) {
        this.guard = guard;
        this.service = service;
        this.commercial = commercial;
        this.payments = payments;
        this.receipts = receipts;
        this.bills = bills;
    }

    /**
     * Records a payment. Answers 201 for a new payment and 200 when the request id was already
     * used, with the payment as first recorded.
     */
    @PostMapping("/bills/{billId}/payments")
    public ResponseEntity<PaymentResult> pay(@PathVariable UUID billId, @Valid @RequestBody PaymentRequest req) {
        Actor cashier = guard.restaurant(Permission.CASH_OPERATE);
        if (req.method() == Payment.Method.PLATFORM && !guard.isFeatureActive(cashier.restaurantId(), PARTNERS, java.time.LocalDate.now())) {
            throw new ApiException(com.horeca.pos.common.ErrorCode.FEATURE_UNAVAILABLE, "Feature not included: " + PARTNERS);
        }
        PaymentService.Result r = service.payAtTill(cashier, billId, new PaymentService.TillPayment(req.requestId(), req.method(),
            req.mode(), req.items() == null ? null
                : req.items().stream().map(i -> new PaymentService.ItemSelection(i.lineId(), i.units())).toList(),
            req.amount(), req.received(), req.reference(), req.managerApproval()));
        CashView cash = r.cash() == null ? null : new CashView(r.cash().received(), r.cash().change(),
            Denominations.format(r.cash().given()), r.cash().changeShortfall());
        PaymentResult body = new PaymentResult(view(r.payment()), cash, bills.bill(cashier, r.payment().getBillId()));
        return ResponseEntity.status(r.replay() ? HttpStatus.OK : HttpStatus.CREATED).body(body);
    }

    /** Transactions of a bill (PAY-01). */
    @GetMapping("/bills/{billId}/payments")
    public List<PaymentView> ofBill(@PathVariable UUID billId) {
        Actor staff = reader();
        bills.bill(staff, billId); // tenant check: 404 for another restaurant's bill
        return payments.findByBillIdOrderByNumberAsc(billId).stream().map(this::view).toList();
    }

    @GetMapping("/payments/{id}/receipt")
    public Receipts.Receipt receipt(@PathVariable UUID id) {
        return receipts.of(reader().restaurantId(), id);
    }

    @PostMapping("/payments/{id}/refunds")
    @ResponseStatus(HttpStatus.CREATED)
    public RefundView refund(@PathVariable UUID id, @Valid @RequestBody RefundRequest req) {
        Refund r = service.refund(guard.restaurant(Permission.CASH_OPERATE), id, req.requestId(), req.amount(), req.reason());
        return new RefundView(r.getId(), r.getPaymentId(), r.getAmount(), r.getReason(), r.getAt());
    }

    /** Frees a table (or closes a bill without table); see {@link PaymentService#free}. */
    @PostMapping("/bills/{billId}/free")
    public OrderQueries.BillView free(@PathVariable UUID billId, @Valid @RequestBody(required = false) FreeRequest req) {
        Actor staff = guard.restaurantAny(Permission.ORDER_TAKE, Permission.CASH_OPERATE, Permission.BACK_OFFICE);
        service.free(staff, billId, req == null ? null : req.reason(), req == null ? null : req.managerApproval());
        return bills.bill(staff, billId);
    }

    @PostMapping("/bills/{billId}/promo")
    public OrderQueries.BillView applyPromo(@PathVariable UUID billId, @Valid @RequestBody CodeRequest req) {
        Actor cashier = guard.restaurant(Permission.CASH_OPERATE);
        commercial.applyPromo(cashier.restaurantId(), billId, req.code());
        return bills.bill(cashier, billId);
    }

    @PostMapping("/bills/{billId}/partner")
    public OrderQueries.BillView applyPartner(@PathVariable UUID billId, @Valid @RequestBody CodeRequest req) {
        Actor cashier = guard.restaurant(Permission.CASH_OPERATE, PARTNERS);
        commercial.applyPartner(cashier, billId, req.code());
        return bills.bill(cashier, billId);
    }

    private Actor reader() {
        return guard.restaurantAny(Permission.ORDER_TAKE, Permission.CASH_OPERATE, Permission.REPORTS_VIEW);
    }

    private PaymentView view(Payment p) {
        BigDecimal refundable = p.getStatus() == Payment.Status.CONFIRMED ? service.refundable(p) : BigDecimal.ZERO;
        return new PaymentView(p.getId(), p.getNumber(), p.getMethod(), p.getStatus(), p.getMode(), p.getAmount(),
            refundable, p.getReference(), p.getCreatedAt(), p.getConfirmedAt(), p.getFailedReason());
    }
}
