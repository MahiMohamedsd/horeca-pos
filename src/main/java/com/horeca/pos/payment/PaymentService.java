package com.horeca.pos.payment;

import com.horeca.pos.audit.AuditService;
import com.horeca.pos.common.ApiException;
import com.horeca.pos.common.Counters;
import com.horeca.pos.common.ErrorCode;
import com.horeca.pos.common.Money;
import com.horeca.pos.identity.Actor;
import com.horeca.pos.identity.ManagerApproval;
import com.horeca.pos.identity.Permission;
import com.horeca.pos.ordering.*;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Duration;
import java.time.Instant;
import java.util.*;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Payments on bills (CDC section 10), cash refunds (REM-01..02) and freeing tables (ESP-07..08).
 *
 * <h2>What a payment covers</h2>
 * A payment covers selected units ({@link Payment.Mode#ITEMS}), a free amount allocated to the
 * oldest unpaid lines first ({@link Payment.Mode#AMOUNT}, DEC-06 default), or the whole balance.
 * Its coverage is recorded line by line in gross money, so a unit touched by a payment can be
 * neither selected again nor cancelled (PAY-06, ANN-02).
 *
 * <h2>Concurrency and idempotency</h2>
 * Each operation locks the bill row before reading anything, so two payments on the same
 * bill (two cashiers, or a cashier and a customer on the QR page) run one after the other and
 * the second sees what the first took (AT-07). Every request carries a client-generated id: a
 * retried request returns the first result instead of paying twice.
 */
@Service
public class PaymentService {

    private static final Logger log = LoggerFactory.getLogger(PaymentService.class);

    /** An online payment not confirmed within this delay is failed and its items released. */
    static final Duration ONLINE_TIMEOUT = Duration.ofMinutes(20);

    public record ItemSelection(UUID lineId, int units) {}

    /** A payment at the till. Fields not used by the chosen method or mode are ignored. */
    public record TillPayment(UUID requestId, Payment.Method method, Payment.Mode mode, List<ItemSelection> items,
                              BigDecimal amount, Map<String, Integer> received, String reference,
                              ManagerApproval.Credentials approval) {}

    /** The recorded payment and, for cash, the change to give. {@code replay} is true for a retried request. */
    public record Result(Payment payment, RegisterService.CashResult cash, boolean replay) {}

    private final OrderingRepositories.Bills bills;
    private final OrderingRepositories.Lines lines;
    private final OrderingRepositories.Orders orders;
    private final OrderingRepositories.Sessions sessions;
    private final PaymentRepositories.Payments payments;
    private final PaymentRepositories.Allocations allocations;
    private final PaymentRepositories.Refunds refunds;
    private final PaymentRepositories.Registers registers;
    private final RegisterService register;
    private final ManagerApproval approval;
    private final Counters counters;
    private final AuditService audit;
    private final ApplicationEventPublisher events;
    private final TransactionTemplate tx;

    @SuppressWarnings("java:S107") // wiring of collaborators
    public PaymentService(OrderingRepositories.Bills bills, OrderingRepositories.Lines lines,
                          OrderingRepositories.Orders orders, OrderingRepositories.Sessions sessions,
                          PaymentRepositories.Payments payments, PaymentRepositories.Allocations allocations,
                          PaymentRepositories.Refunds refunds, PaymentRepositories.Registers registers,
                          RegisterService register, ManagerApproval approval, Counters counters, AuditService audit,
                          ApplicationEventPublisher events, PlatformTransactionManager transactionManager) {
        this.bills = bills;
        this.lines = lines;
        this.orders = orders;
        this.sessions = sessions;
        this.payments = payments;
        this.allocations = allocations;
        this.refunds = refunds;
        this.registers = registers;
        this.register = register;
        this.approval = approval;
        this.counters = counters;
        this.audit = audit;
        this.events = events;
        this.tx = new TransactionTemplate(transactionManager);
    }

    // ------------------------------------------------------------------ till payments

    /** Records a cash, card or platform payment taken at the till. */
    public Result payAtTill(Actor cashier, UUID billId, TillPayment cmd) {
        Optional<Payment> known = payments.findByRestaurantIdAndRequestId(cashier.restaurantId(), cmd.requestId());
        if (known.isPresent()) {
            return new Result(known.get(), null, true);
        }
        try {
            return tx.execute(status -> doPayAtTill(cashier, billId, cmd));
        } catch (DataIntegrityViolationException raceOnRequestId) {
            return payments.findByRestaurantIdAndRequestId(cashier.restaurantId(), cmd.requestId())
                .map(p -> new Result(p, null, true)).orElseThrow(() -> raceOnRequestId);
        }
    }

    private Result doPayAtTill(Actor cashier, UUID billId, TillPayment cmd) {
        if (cmd.method() == null || cmd.method() == Payment.Method.ONLINE) {
            throw ApiException.invalid("Choose cash, card or platform; online payments start from the table QR page");
        }
        Bill bill = lockOpenBill(cashier.restaurantId(), billId);
        Payment.Mode mode = cmd.mode() == null ? Payment.Mode.BALANCE : cmd.mode();
        UUID partnerId = null;
        if (cmd.method() == Payment.Method.PLATFORM) {
            // EXT-07: the platform already collected the money; it is declared, not received.
            if (bill.getPartnerId() == null) {
                throw ApiException.conflict("Apply the platform code before declaring a platform payment");
            }
            if (mode != Payment.Mode.BALANCE) {
                throw ApiException.invalid("A platform payment covers the whole balance");
            }
            partnerId = bill.getPartnerId();
        }
        Plan plan = plan(bill, mode, cmd.items(), cmd.amount());
        if (cmd.method() == Payment.Method.CASH && plan.net().stripTrailingZeros().scale() > 0) {
            throw ApiException.invalid("Cash payments are whole dinars; pay this amount by card or choose another amount");
        }

        // Cash goes to the open session of this cashier; other methods are attached to the open
        // session if there is one, so the session report shows every flow of the shift (CAI-07).
        RegisterSession session = cmd.method() == Payment.Method.CASH
            ? register.requireOwnOpen(cashier)
            : registers.findByRestaurantIdAndStatus(cashier.restaurantId(), RegisterSession.Status.OPEN).orElse(null);

        Payment payment = payments.save(Payment.create(cashier.restaurantId(), bill.getId(),
            counters.next(cashier.restaurantId(), "payment"), cmd.method(), mode, plan.net(), cmd.requestId(),
            blankToNull(cmd.reference()), session == null ? null : session.getId(), cashier.userId(), partnerId));
        apply(payment, plan);

        RegisterService.CashResult cash = null;
        if (cmd.method() == Payment.Method.CASH) {
            cash = register.receive(session, cashier, plan.net(), cmd.received(), cmd.approval(), payment.getId());
        }
        confirm(bill, payment);
        return new Result(payment, cash, false);
    }

    // ------------------------------------------------------------------ online payments

    /**
     * Starts an online payment from the table QR page: the covered items are reserved at once,
     * so nobody else can pay them while the customer is on the provider's page (AT-07).
     */
    @Transactional
    public Payment startOnline(UUID restaurantId, UUID billId, UUID requestId, Payment.Mode mode,
                               List<ItemSelection> items, BigDecimal amount) {
        Optional<Payment> known = payments.findByRestaurantIdAndRequestId(restaurantId, requestId);
        if (known.isPresent()) {
            return known.get();
        }
        Bill bill = lockOpenBill(restaurantId, billId);
        Plan plan = plan(bill, mode == null ? Payment.Mode.BALANCE : mode, items, amount);
        UUID registerId = registers.findByRestaurantIdAndStatus(restaurantId, RegisterSession.Status.OPEN)
            .map(RegisterSession::getId).orElse(null);
        Payment payment = payments.save(Payment.create(restaurantId, bill.getId(), counters.next(restaurantId, "payment"),
            Payment.Method.ONLINE, plan.mode(), plan.net(), requestId, null, registerId, null, null));
        apply(payment, plan);
        bill.reservePending(plan.net());
        events.publishEvent(new OrderingEvents.BillChanged(restaurantId, bill.getId(), tableOf(bill)));
        return payment;
    }

    /** Fails an online payment the provider never accepted (provider unreachable at start). */
    @Transactional
    public void failStarted(UUID paymentId, String reason) {
        Payment found = payments.findById(paymentId).orElseThrow();
        Bill bill = bills.lock(found.getBillId(), found.getRestaurantId()).orElseThrow();
        Payment p = payments.findById(paymentId).orElseThrow();
        if (p.getStatus() == Payment.Status.PENDING) {
            failLocked(bill, p, reason);
        }
    }

    /** Stores the provider's reference of a started online payment. */
    @Transactional
    public void attachReference(UUID paymentId, String reference) {
        payments.findById(paymentId).orElseThrow().setReference(reference);
    }

    /**
     * Applies the provider's reliable confirmation (PAY-04). Idempotent: a repeated callback
     * changes nothing (PAY-06). A confirmation for a payment already failed (the customer took
     * longer than the timeout) is not applied automatically: it is logged for the staff.
     */
    @Transactional
    public Payment confirmOnline(String reference, BigDecimal providerAmount) {
        Payment found = payments.findByMethodAndReference(Payment.Method.ONLINE, reference)
            .orElseThrow(ApiException::notFound);
        Bill bill = bills.lock(found.getBillId(), found.getRestaurantId()).orElseThrow();
        Payment p = payments.findById(found.getId()).orElseThrow();
        if (p.getStatus() == Payment.Status.CONFIRMED) {
            return p;
        }
        if (p.getStatus() == Payment.Status.FAILED) {
            log.warn("Late confirmation of online payment {} after it failed; staff must handle it", p.getId());
            audit.refused(p.getRestaurantId(), "ONLINE_LATE_CONFIRMATION", "payment", p.getId(),
                "amount=" + providerAmount);
            return p;
        }
        if (providerAmount != null && providerAmount.compareTo(p.getAmount()) != 0) {
            // Never trust a confirmation for another amount: fail it and let the staff look.
            failLocked(bill, p, "Provider confirmed " + providerAmount.toPlainString() + " instead of " + p.getAmount().toPlainString());
            return p;
        }
        bill.releasePending(p.getAmount());
        confirm(bill, p);
        return p;
    }

    /** Applies the provider's failure or the customer's cancellation: the items are released. */
    @Transactional
    public Payment failOnline(String reference, String reason) {
        Payment found = payments.findByMethodAndReference(Payment.Method.ONLINE, reference)
            .orElseThrow(ApiException::notFound);
        Bill bill = bills.lock(found.getBillId(), found.getRestaurantId()).orElseThrow();
        Payment p = payments.findById(found.getId()).orElseThrow();
        if (p.getStatus() == Payment.Status.PENDING) {
            failLocked(bill, p, reason);
        }
        return p;
    }

    /** Fails online payments left pending too long, so their items can be paid otherwise. */
    @Scheduled(fixedDelay = 60_000)
    public void expireOnline() {
        for (Payment stale : payments.findByStatusAndCreatedAtBefore(Payment.Status.PENDING, Instant.now().minus(ONLINE_TIMEOUT))) {
            tx.executeWithoutResult(status -> {
                Bill bill = bills.lock(stale.getBillId(), stale.getRestaurantId()).orElseThrow();
                Payment p = payments.findById(stale.getId()).orElseThrow();
                if (p.getStatus() == Payment.Status.PENDING) {
                    failLocked(bill, p, "Not confirmed in time");
                }
            });
        }
    }

    private void failLocked(Bill bill, Payment p, String reason) {
        Map<UUID, OrderLine> byId = lines.findByBillId(bill.getId()).stream()
            .collect(Collectors.toMap(OrderLine::getId, Function.identity()));
        for (PaymentAllocation a : allocations.findByPaymentId(p.getId())) {
            OrderLine line = byId.get(a.getLineId());
            if (line != null) {
                line.release(a.getGrossAmount());
            }
        }
        bill.releasePending(p.getAmount());
        p.fail(reason);
        events.publishEvent(new OrderingEvents.BillChanged(bill.getRestaurantId(), bill.getId(), tableOf(bill)));
    }

    // ------------------------------------------------------------------ refunds

    /**
     * Refunds part of a confirmed payment in cash, without cancelling what was paid (REM-01).
     * Cannot exceed what remains refundable on that payment (REM-02). Refunding an online or
     * platform payment in cash is refused until validated with the provider (CDC open point).
     */
    public Refund refund(Actor cashier, UUID paymentId, UUID requestId, BigDecimal amount, String reason) {
        Optional<Refund> known = refunds.findByRestaurantIdAndRequestId(cashier.restaurantId(), requestId);
        if (known.isPresent()) {
            return known.get();
        }
        try {
            return tx.execute(status -> doRefund(cashier, paymentId, requestId, amount, reason));
        } catch (DataIntegrityViolationException raceOnRequestId) {
            return refunds.findByRestaurantIdAndRequestId(cashier.restaurantId(), requestId).orElseThrow(() -> raceOnRequestId);
        }
    }

    private Refund doRefund(Actor cashier, UUID paymentId, UUID requestId, BigDecimal amount, String reason) {
        Payment found = payments.findByIdAndRestaurantId(paymentId, cashier.restaurantId()).orElseThrow(ApiException::notFound);
        Bill bill = bills.lock(found.getBillId(), cashier.restaurantId()).orElseThrow();
        Payment p = payments.findById(found.getId()).orElseThrow();
        if (reason == null || reason.isBlank()) {
            throw ApiException.invalid("A reason is required");
        }
        if (p.getStatus() != Payment.Status.CONFIRMED) {
            throw ApiException.conflict("Only a confirmed payment can be refunded");
        }
        if (p.getMethod() == Payment.Method.ONLINE || p.getMethod() == Payment.Method.PLATFORM) {
            throw ApiException.conflict("Cash refunds of online and platform payments are not available yet");
        }
        BigDecimal refundable = refundable(p);
        if (amount == null || amount.signum() <= 0 || amount.compareTo(refundable) > 0) {
            throw new ApiException(ErrorCode.PAYMENT_CONFLICT, "At most " + refundable.toPlainString() + " can be refunded",
                Map.of("refundable", refundable));
        }
        RegisterSession session = register.requireOwnOpen(cashier);
        Refund refund = refunds.save(Refund.create(cashier.restaurantId(), p.getId(), bill.getId(), Money.of(amount),
            reason.strip(), requestId, session.getId(), cashier.userId()));
        register.payOut(session, cashier, refund.getAmount(), "REFUND", refund.getId(), refund.getReason());
        bill.addRefund(refund.getAmount());
        audit.okWithDetails(cashier.restaurantId(), "REFUND", "payment", p.getId(), refund.getReason(),
            "amount=" + refund.getAmount().toPlainString());
        events.publishEvent(new OrderingEvents.BillChanged(cashier.restaurantId(), bill.getId(), tableOf(bill)));
        return refund;
    }

    /** What can still be refunded on a payment. */
    @Transactional(readOnly = true)
    public BigDecimal refundable(Payment p) {
        BigDecimal done = refunds.findByPaymentId(p.getId()).stream().map(Refund::getAmount)
            .reduce(BigDecimal.ZERO, BigDecimal::add);
        return Money.of(p.getAmount().subtract(done));
    }

    // ------------------------------------------------------------------ freeing

    /**
     * Frees a table, or closes a bill without table (ESP-07). A fully paid bill can be closed by
     * the server or the cashier. With a balance left, only a manager can decide, on the spot or
     * through their approval on the cashier's screen; the balance is recorded as a financial
     * loss and the sale and earlier payments are kept (ESP-08, AT-11).
     */
    @Transactional
    public Bill free(Actor staff, UUID billId, String reason, ManagerApproval.Credentials managerApproval) {
        Bill bill = lockOpenBill(staff.restaurantId(), billId);
        if (bill.getPendingAmount().signum() > 0) {
            throw new ApiException(ErrorCode.PAYMENT_CONFLICT, "An online payment is in progress on this bill");
        }
        BigDecimal unpaid = BillMath.totals(bill, lines.findByBillId(bill.getId())).balance();
        if (unpaid.signum() > 0) {
            if (reason == null || reason.isBlank()) {
                throw ApiException.invalid("A reason is required to free a table with an unpaid balance");
            }
            UUID approvedBy = staff.can(Permission.BACK_OFFICE) ? staff.userId()
                : approval.verify(staff.restaurantId(), managerApproval, "UNPAID_RELEASE");
            bill.writeOff(unpaid);
            audit.okWithDetails(staff.restaurantId(), "UNPAID_RELEASE", "bill", bill.getId(), reason.strip(),
                "amount=" + unpaid.toPlainString() + " approvedBy=" + approvedBy);
        } else {
            bill.close();
        }
        UUID tableId = tableOf(bill);
        if (bill.getSessionId() != null) {
            sessions.findById(bill.getSessionId()).ifPresent(s -> s.close(staff.userId()));
        }
        events.publishEvent(new OrderingEvents.BillChanged(staff.restaurantId(), bill.getId(), tableId));
        return bill;
    }

    // ------------------------------------------------------------------ planning

    /** What a payment will cover: gross amount per line, units per line, and the net to pay. */
    record Plan(Payment.Mode mode, Map<OrderLine, BigDecimal> gross, Map<OrderLine, Integer> units, BigDecimal net) {}

    private Plan plan(Bill bill, Payment.Mode mode, List<ItemSelection> items, BigDecimal amount) {
        List<OrderLine> billLines = oldestFirst(bill);
        BillMath.Totals totals = BillMath.totals(bill, billLines);
        BigDecimal balance = totals.balance();
        if (balance.signum() == 0) {
            throw new ApiException(ErrorCode.PAYMENT_CONFLICT, "Nothing left to pay on this bill");
        }
        BigDecimal unpaidGross = billLines.stream().map(OrderLine::unpaidAmount).reduce(BigDecimal.ZERO, BigDecimal::add);
        return switch (mode) {
            case BALANCE -> wholeBalance(billLines, balance);
            case AMOUNT -> freeAmount(billLines, totals, unpaidGross, amount);
            case ITEMS -> selectedItems(billLines, totals, unpaidGross, items);
        };
    }

    private static Plan wholeBalance(List<OrderLine> billLines, BigDecimal balance) {
        Map<OrderLine, BigDecimal> gross = new LinkedHashMap<>();
        for (OrderLine l : billLines) {
            if (l.unpaidAmount().signum() > 0) {
                gross.put(l, l.unpaidAmount());
            }
        }
        return new Plan(Payment.Mode.BALANCE, gross, Map.of(), balance);
    }

    /**
     * A free amount pays the oldest unpaid lines first (DEC-06 default). It must be whole
     * dinars, except when it pays the exact balance.
     */
    private static Plan freeAmount(List<OrderLine> billLines, BillMath.Totals totals, BigDecimal unpaidGross, BigDecimal amount) {
        if (amount == null || amount.signum() <= 0) {
            throw ApiException.invalid("Enter the amount to pay");
        }
        BigDecimal net = Money.of(amount);
        int cmp = net.compareTo(totals.balance());
        if (cmp > 0) {
            throw new ApiException(ErrorCode.PAYMENT_CONFLICT, "The amount exceeds the balance of " + totals.balance().toPlainString(),
                Map.of("balance", totals.balance()));
        }
        if (cmp == 0) {
            return wholeBalance(billLines, totals.balance());
        }
        if (net.stripTrailingZeros().scale() > 0) {
            throw ApiException.invalid("Partial amounts are whole dinars");
        }
        // Convert the net amount to the gross amount it covers, then fill the oldest lines first.
        BigDecimal toCover = net.divide(totals.netRatio(), 2, RoundingMode.HALF_UP).min(unpaidGross);
        Map<OrderLine, BigDecimal> gross = new LinkedHashMap<>();
        for (OrderLine l : billLines) {
            if (toCover.signum() == 0) break;
            BigDecimal take = l.unpaidAmount().min(toCover);
            if (take.signum() > 0) {
                gross.put(l, take);
                toCover = toCover.subtract(take);
            }
        }
        return new Plan(Payment.Mode.AMOUNT, gross, Map.of(), net);
    }

    /** Selected units must be untouched by any other payment (PAY-06). */
    private static Plan selectedItems(List<OrderLine> billLines, BillMath.Totals totals, BigDecimal unpaidGross,
                                      List<ItemSelection> items) {
        if (items == null || items.isEmpty()) {
            throw ApiException.invalid("Select the items to pay");
        }
        Map<UUID, OrderLine> byId = billLines.stream().collect(Collectors.toMap(OrderLine::getId, Function.identity()));
        Map<UUID, Integer> wanted = new LinkedHashMap<>();
        for (ItemSelection s : items) {
            if (s.units() < 1) {
                throw ApiException.invalid("Select at least one unit");
            }
            wanted.merge(s.lineId(), s.units(), Integer::sum);
        }
        Map<OrderLine, BigDecimal> gross = new LinkedHashMap<>();
        Map<OrderLine, Integer> units = new LinkedHashMap<>();
        BigDecimal selectedGross = BigDecimal.ZERO;
        for (var e : wanted.entrySet()) {
            OrderLine l = byId.get(e.getKey());
            if (l == null) {
                throw ApiException.invalid("This item is not on the bill");
            }
            int free = l.activeQty() - l.getPaidQty();
            if (e.getValue() > free) {
                throw new ApiException(ErrorCode.PAYMENT_CONFLICT,
                    l.getItemName() + ": only " + free + " left to pay", Map.of("lineId", l.getId(), "available", free));
            }
            BigDecimal g = l.getUnitPrice().multiply(BigDecimal.valueOf(e.getValue()));
            if (g.signum() > 0) {
                gross.put(l, g);
                units.put(l, e.getValue());
                selectedGross = selectedGross.add(g);
            }
        }
        if (selectedGross.signum() == 0) {
            throw ApiException.invalid("These items are free of charge");
        }
        // Paying everything left gives the exact balance, so discount rounding never leaves cents behind.
        BigDecimal net = selectedGross.compareTo(unpaidGross) == 0 ? totals.balance()
            : Money.of(selectedGross.multiply(totals.netRatio())).min(totals.balance());
        return new Plan(Payment.Mode.ITEMS, gross, units, net);
    }

    // ------------------------------------------------------------------ helpers

    private void apply(Payment payment, Plan plan) {
        plan.gross().forEach((line, g) -> {
            line.allocate(g);
            allocations.save(new PaymentAllocation(payment.getId(), line.getId(), g, plan.units().getOrDefault(line, 0)));
        });
    }

    private void confirm(Bill bill, Payment payment) {
        payment.confirm();
        bill.addPaid(payment.getAmount());
        BillMath.Totals totals = BillMath.totals(bill, lines.findByBillId(bill.getId()));
        if (totals.balance().signum() == 0 && totals.pending().signum() == 0) {
            bill.settle(); // PAY-07: financially closed; the table is freed separately
        }
        events.publishEvent(new PaymentEvents.PaymentConfirmed(payment.getRestaurantId(), payment.getId(), bill.getId(),
            payment.getMethod()));
        events.publishEvent(new OrderingEvents.BillChanged(payment.getRestaurantId(), bill.getId(), tableOf(bill)));
    }

    private Bill lockOpenBill(UUID restaurantId, UUID billId) {
        Bill bill = bills.lock(billId, restaurantId).orElseThrow(ApiException::notFound);
        if (bill.getStatus() != Bill.Status.OPEN) {
            throw ApiException.conflict("This bill is closed");
        }
        return bill;
    }

    /** Lines of a bill, oldest order first, for free-amount allocation. */
    private List<OrderLine> oldestFirst(Bill bill) {
        Map<UUID, Long> orderNumber = orders.findByBillIdOrderByNumberAsc(bill.getId()).stream()
            .collect(Collectors.toMap(CustomerOrder::getId, CustomerOrder::getNumber));
        return lines.findByBillId(bill.getId()).stream()
            .sorted(Comparator.comparing((OrderLine l) -> orderNumber.getOrDefault(l.getOrderId(), Long.MAX_VALUE))
                .thenComparing(OrderLine::getItemName).thenComparing(OrderLine::getId))
            .toList();
    }

    private UUID tableOf(Bill bill) {
        return bill.getSessionId() == null ? null
            : sessions.findById(bill.getSessionId()).map(TableSession::getTableId).orElse(null);
    }

    private static String blankToNull(String s) {
        return s == null || s.isBlank() ? null : s.strip();
    }
}
