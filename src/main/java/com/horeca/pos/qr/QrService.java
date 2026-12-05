package com.horeca.pos.qr;

import com.horeca.pos.common.ApiException;
import com.horeca.pos.common.ErrorCode;
import com.horeca.pos.common.Money;
import com.horeca.pos.identity.AccessGuard;
import com.horeca.pos.identity.PosProperties;
import com.horeca.pos.ordering.*;
import com.horeca.pos.payment.*;
import com.horeca.pos.payment.online.OnlinePaymentProvider;
import com.horeca.pos.platform.Restaurant;
import com.horeca.pos.platform.RestaurantRepository;
import com.horeca.pos.space.DiningTable;
import com.horeca.pos.space.TableRepository;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.*;
import java.util.stream.Collectors;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * What the table QR page can see and do. Every call starts from a secret that only works while
 * the occupation it was issued for is open (QRP-01, QRP-04).
 */
@Service
public class QrService {

    /** Optional feature that enables paying from the QR page. */
    static final String FEATURE = "QR_PAYMENT";

    public record Branding(String name, String logoUrl, String primaryColor, String language, String currency) {}

    /** Result of scanning the permanent QR: the table, and the current occupation if any. */
    public record TableAccess(Branding restaurant, String table, String session) {}

    public record CustomerLine(UUID id, String item, String variant, List<String> options, int quantity, int paid,
                               int payable, BigDecimal unitPrice, BigDecimal amount) {}

    public record CustomerPayment(long number, Payment.Method method, BigDecimal amount, Instant at) {}

    /** The bill as the customer sees it: no staff names, no costs, no internal ids beyond lines. */
    public record CustomerBill(Branding restaurant, String table, long number, List<CustomerLine> lines,
                               BigDecimal total, BigDecimal discount, BigDecimal net, BigDecimal paid,
                               BigDecimal pending, BigDecimal balance, boolean settled, boolean canPayOnline,
                               boolean canApplyCode, List<CustomerPayment> payments) {}

    public record Started(UUID paymentId, String redirectUrl) {}

    public record PaymentStatus(UUID paymentId, Payment.Status status, String failedReason, Receipts.Receipt receipt) {}

    private final TableRepository tables;
    private final OrderingRepositories.Sessions sessions;
    private final OrderingRepositories.Bills bills;
    private final OrderingRepositories.Lines lines;
    private final OrderingRepositories.LineOptions lineOptions;
    private final PaymentRepositories.Payments payments;
    private final RestaurantRepository restaurants;
    private final AccessGuard guard;
    private final PaymentService paymentService;
    private final CommercialService commercial;
    private final Receipts receipts;
    private final OnlinePaymentProvider provider;
    private final String publicUrl;

    @SuppressWarnings("java:S107") // wiring of collaborators
    public QrService(TableRepository tables, OrderingRepositories.Sessions sessions, OrderingRepositories.Bills bills,
                     OrderingRepositories.Lines lines, OrderingRepositories.LineOptions lineOptions,
                     PaymentRepositories.Payments payments, RestaurantRepository restaurants, AccessGuard guard,
                     PaymentService paymentService, CommercialService commercial, Receipts receipts,
                     OnlinePaymentProvider provider, PosProperties props) {
        this.tables = tables;
        this.sessions = sessions;
        this.bills = bills;
        this.lines = lines;
        this.lineOptions = lineOptions;
        this.payments = payments;
        this.restaurants = restaurants;
        this.guard = guard;
        this.paymentService = paymentService;
        this.commercial = commercial;
        this.receipts = receipts;
        this.provider = provider;
        String url = props.publicUrl() == null ? "http://localhost:5173" : props.publicUrl();
        this.publicUrl = url.replaceAll("/+$", "");
    }

    /** Scanning the permanent QR code (QRP-01). A free table has no session to show. */
    @Transactional(readOnly = true)
    public TableAccess scan(String qrToken) {
        DiningTable table = tables.findByQrToken(qrToken).filter(DiningTable::isActive).orElseThrow(ApiException::notFound);
        Restaurant r = operating(table.getRestaurantId());
        String session = sessions.findByTableIdAndStatus(table.getId(), TableSession.Status.OPEN)
            .map(TableSession::getQrSession).orElse(null);
        return new TableAccess(branding(r), table.getNumber(), session);
    }

    @Transactional(readOnly = true)
    public CustomerBill bill(String qrSession) {
        Access a = access(qrSession);
        List<OrderLine> all = lines.findByBillId(a.bill().getId());
        Map<UUID, List<String>> options = all.isEmpty() ? Map.of()
            : lineOptions.findByLineIdIn(all.stream().map(OrderLine::getId).toList()).stream()
                .collect(Collectors.groupingBy(OrderLineOption::getLineId,
                    Collectors.mapping(o -> ("REMOVE".equals(o.getKind()) ? "- " : "+ ") + o.getName(), Collectors.toList())));
        List<CustomerLine> view = all.stream().filter(l -> l.activeQty() > 0)
            .sorted(Comparator.comparing(OrderLine::getItemName))
            .map(l -> new CustomerLine(l.getId(), l.getItemName(), l.getVariantName(), options.getOrDefault(l.getId(), List.of()),
                l.activeQty(), l.getPaidQty(), l.getUnitPrice().signum() == 0 ? 0 : l.activeQty() - l.getPaidQty(),
                Money.of(l.getUnitPrice()), Money.of(l.activeAmount())))
            .toList();
        BillMath.Totals t = BillMath.totals(a.bill(), all);
        List<CustomerPayment> confirmed = payments.findByBillIdOrderByNumberAsc(a.bill().getId()).stream()
            .filter(p -> p.getStatus() == Payment.Status.CONFIRMED)
            .map(p -> new CustomerPayment(p.getNumber(), p.getMethod(), p.getAmount(), p.getConfirmedAt()))
            .toList();
        boolean canPay = guard.isFeatureActive(a.restaurant().getId(), FEATURE, LocalDate.now()) && t.balance().signum() > 0;
        boolean canCode = !a.bill().hasPayments() && a.bill().getPromoCodeId() == null && a.bill().getPartnerId() == null;
        return new CustomerBill(branding(a.restaurant()), a.table().getNumber(), a.bill().getNumber(), view, t.gross(),
            t.discount(), t.net(), t.paid(), t.pending(), t.balance(), a.bill().getSettledAt() != null, canPay, canCode,
            confirmed);
    }

    /**
     * Starts paying selected items or the whole balance (QRP-02). The items are reserved before
     * the customer leaves for the provider's page, so two phones cannot pay the same item (AT-07).
     */
    public Started pay(String qrSession, UUID requestId, Payment.Mode mode, List<PaymentService.ItemSelection> items) {
        Access a = access(qrSession);
        if (!guard.isFeatureActive(a.restaurant().getId(), FEATURE, LocalDate.now())) {
            throw new ApiException(ErrorCode.FEATURE_UNAVAILABLE, "Online payment is not available here; please pay at the counter");
        }
        if (mode == Payment.Mode.AMOUNT) {
            throw ApiException.invalid("Choose items or the whole balance");
        }
        Payment payment = paymentService.startOnline(a.restaurant().getId(), a.bill().getId(), requestId, mode, items, null);
        if (payment.getReference() != null || payment.getStatus() != Payment.Status.PENDING) {
            throw ApiException.conflict("This payment was already started");
        }
        OnlinePaymentProvider.Checkout checkout;
        try {
            checkout = provider.start(payment.getId().toString(), payment.getAmount(), a.restaurant().getCurrency(),
                a.restaurant().getName() + " - addition " + a.bill().getNumber(), returnUrl(a, payment));
        } catch (RuntimeException providerDown) {
            paymentService.failStarted(payment.getId(), "Provider unavailable");
            throw ApiException.conflict("Online payment is unavailable right now; please try again or pay at the counter");
        }
        paymentService.attachReference(payment.getId(), checkout.reference());
        return new Started(payment.getId(), checkout.redirectUrl());
    }

    /**
     * Where the provider sends the customer back: this table's page, told which payment to follow
     * so it can show the confirmation and the digital receipt. Built here from the configured
     * public address, never taken from the browser, so the provider can't be made to redirect
     * the customer to another site.
     */
    private String returnUrl(Access a, Payment payment) {
        return publicUrl + "/t/" + a.table().getQrToken() + "?payment=" + payment.getId();
    }

    /** Status of a payment started from this page, with its digital receipt once confirmed (QRP-03). */
    @Transactional(readOnly = true)
    public PaymentStatus payment(String qrSession, UUID paymentId) {
        Access a = access(qrSession);
        Payment p = payments.findByIdAndRestaurantId(paymentId, a.restaurant().getId())
            .filter(x -> x.getBillId().equals(a.bill().getId()))
            .orElseThrow(ApiException::notFound);
        Receipts.Receipt receipt = p.getStatus() == Payment.Status.CONFIRMED ? receipts.of(a.restaurant().getId(), p.getId()) : null;
        return new PaymentStatus(p.getId(), p.getStatus(), p.getFailedReason(), receipt);
    }

    /** The customer applies a promotional code before the first payment (PRO-02). */
    public void applyPromo(String qrSession, String code) {
        Access a = access(qrSession);
        commercial.applyPromo(a.restaurant().getId(), a.bill().getId(), code);
    }

    /** The bill behind a session, for the live stream. */
    @Transactional(readOnly = true)
    public UUID billOf(String qrSession) {
        return access(qrSession).bill().getId();
    }

    // ------------------------------------------------------------------ helpers

    private record Access(Restaurant restaurant, DiningTable table, TableSession session, Bill bill) {}

    /** Resolves a session secret; an ended occupation answers as if it never existed (QRP-04). */
    private Access access(String qrSession) {
        TableSession s = sessions.findByQrSession(qrSession)
            .filter(x -> x.getStatus() == TableSession.Status.OPEN)
            .orElseThrow(() -> new ApiException(ErrorCode.NOT_FOUND, "This table session has ended; scan the QR code again"));
        Restaurant r = operating(s.getRestaurantId());
        DiningTable t = tables.findById(s.getTableId()).orElseThrow();
        Bill b = bills.findBySessionId(s.getId()).orElseThrow(ApiException::notFound);
        return new Access(r, t, s, b);
    }

    private Restaurant operating(UUID restaurantId) {
        if (!guard.isOperating(restaurantId)) {
            throw ApiException.notFound();
        }
        return restaurants.findById(restaurantId).orElseThrow();
    }

    private static Branding branding(Restaurant r) {
        return new Branding(r.getName(), r.getLogoUrl(), r.getPrimaryColor(), r.getDefaultLanguage(), r.getCurrency());
    }
}
