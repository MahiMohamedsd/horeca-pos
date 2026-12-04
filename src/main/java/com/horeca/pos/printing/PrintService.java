package com.horeca.pos.printing;

import com.horeca.pos.catalog.CatalogRepositories;
import com.horeca.pos.catalog.Category;
import com.horeca.pos.catalog.Printer;
import com.horeca.pos.common.ApiException;
import com.horeca.pos.identity.Actor;
import com.horeca.pos.identity.AppUser;
import com.horeca.pos.identity.AppUserRepository;
import com.horeca.pos.ordering.*;
import com.horeca.pos.payment.Payment;
import com.horeca.pos.payment.PaymentEvents;
import com.horeca.pos.payment.Receipts;
import com.horeca.pos.platform.Restaurant;
import com.horeca.pos.platform.RestaurantRepository;
import com.horeca.pos.space.DiningTable;
import com.horeca.pos.space.TableRepository;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.*;
import java.util.stream.Collectors;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/**
 * Creates print jobs: kitchen and bar tickets when an order is sent (FR-IMP-01, FR-IMP-02),
 * cancellation tickets (FR-ANN-03), bills on request with DUPLICATA on reprints (FR-IMP-05),
 * and manual retries (FR-IMP-04).
 *
 * <p>Order tickets are created by listening to ordering events <em>inside</em> the order's
 * transaction, so an order is never saved without its tickets, and tickets are never created
 * for an order that was rolled back.
 */
@Service
public class PrintService {

    /** V1 serves Algeria; tickets show local time. */
    static final ZoneId ZONE = ZoneId.of("Africa/Algiers");
    private static final DateTimeFormatter TIME = DateTimeFormatter.ofPattern("dd/MM/yyyy HH:mm").withZone(ZONE);

    private final PrintJobRepository jobs;
    private final CatalogRepositories.Printers printers;
    private final CatalogRepositories.Categories categories;
    private final OrderingRepositories.Orders orders;
    private final OrderingRepositories.Bills bills;
    private final OrderingRepositories.Lines lines;
    private final OrderingRepositories.LineOptions lineOptions;
    private final OrderingRepositories.Sessions sessions;
    private final TableRepository tables;
    private final AppUserRepository users;
    private final RestaurantRepository restaurants;
    private final ApplicationEventPublisher events;
    private final Receipts receipts;

    @SuppressWarnings("java:S107") // wiring of collaborators
    public PrintService(PrintJobRepository jobs, CatalogRepositories.Printers printers,
                        CatalogRepositories.Categories categories, OrderingRepositories.Orders orders,
                        OrderingRepositories.Bills bills, OrderingRepositories.Lines lines,
                        OrderingRepositories.LineOptions lineOptions, OrderingRepositories.Sessions sessions,
                        TableRepository tables, AppUserRepository users, RestaurantRepository restaurants,
                        ApplicationEventPublisher events, Receipts receipts) {
        this.jobs = jobs;
        this.printers = printers;
        this.categories = categories;
        this.orders = orders;
        this.bills = bills;
        this.lines = lines;
        this.lineOptions = lineOptions;
        this.sessions = sessions;
        this.tables = tables;
        this.users = users;
        this.restaurants = restaurants;
        this.events = events;
        this.receipts = receipts;
    }

    // ------------------------------------------------------------------ automatic tickets

    /** One ticket per destination printer, listing only the lines that station prepares. */
    @EventListener
    @Transactional(propagation = Propagation.MANDATORY)
    public void onOrderSubmitted(OrderingEvents.OrderSubmitted e) {
        CustomerOrder order = orders.findById(e.orderId()).orElseThrow();
        Bill bill = bills.findById(order.getBillId()).orElseThrow();
        List<OrderLine> orderLines = lines.findByOrderId(order.getId());
        Map<UUID, List<String>> optionsByLine = optionTexts(orderLines);

        Map<Optional<UUID>, List<OrderLine>> byPrinter = orderLines.stream()
            .collect(Collectors.groupingBy(l -> Optional.ofNullable(printerFor(e.restaurantId(), l.getCategoryId())),
                LinkedHashMap::new, Collectors.toList()));
        byPrinter.forEach((printerId, group) -> {
            Ticket t = header(stationTitle(printerId.orElse(null)), bill, order, order.getSubmittedAt());
            for (OrderLine l : group) {
                t.text(l.getQuantity() + " x " + l.getItemName() + " (" + l.getVariantName() + ")");
                optionsByLine.getOrDefault(l.getId(), List.of()).forEach(o -> t.indented(3, o));
                if (l.getNote() != null) {
                    t.indented(3, "! " + l.getNote());
                }
            }
            t.rule();
            save(PrintJob.create(e.restaurantId(), printerId.orElse(null), PrintJob.Kind.ORDER, "order",
                order.getId(), 0, t.render(), order.getServerId()));
        });
    }

    /** A cancellation ticket goes to the station that received the line. */
    @EventListener
    @Transactional(propagation = Propagation.MANDATORY)
    public void onLineCancelled(OrderingEvents.LineCancelled e) {
        CustomerOrder order = orders.findById(e.orderId()).orElseThrow();
        Bill bill = bills.findById(e.billId()).orElseThrow();
        OrderLine line = lines.findById(e.lineId()).orElseThrow();
        UUID printerId = printerFor(e.restaurantId(), line.getCategoryId());
        Ticket t = header("*** ANNULATION ***", bill, order, Instant.now());
        t.text("ANNULER " + e.quantity() + " x " + line.getItemName() + " (" + line.getVariantName() + ")");
        if (e.reason() != null && !e.reason().isBlank()) {
            t.indented(3, "Motif : " + e.reason());
        }
        t.rule();
        save(PrintJob.create(e.restaurantId(), printerId, PrintJob.Kind.CANCELLATION, "order", order.getId(), 0,
            t.render(), null));
    }

    /**
     * Prints a receipt for each payment confirmed at the till (PAY-05). Online payments get a
     * digital receipt on the customer's phone instead.
     */
    @EventListener
    @Transactional(propagation = Propagation.MANDATORY)
    public void onPaymentConfirmed(PaymentEvents.PaymentConfirmed e) {
        if (e.method() == Payment.Method.ONLINE) {
            return;
        }
        Receipts.Receipt rc = receipts.of(e.restaurantId(), e.paymentId());
        Ticket t = new Ticket().center(rc.restaurant());
        if (rc.address() != null) t.center(rc.address());
        if (rc.phone() != null) t.center("Tel : " + rc.phone());
        t.blank()
            .leftRight("Reçu n° " + rc.number(), TIME.format(rc.at()))
            .text("Addition n° " + rc.billNumber() + (rc.table() == null ? "" : " - Table " + rc.table()))
            .rule()
            .leftRight("Mode : " + methodLabel(rc.method()), rc.reference() == null ? "" : "Réf. " + rc.reference())
            .leftRight("MONTANT " + rc.currency(), Ticket.amount(rc.amount()));
        if (rc.received() != null) {
            t.leftRight("Reçu", Ticket.amount(rc.received()));
            t.leftRight("Rendu", Ticket.amount(rc.change()));
        }
        t.leftRight("Reste à payer", Ticket.amount(rc.balanceAfter())).rule();
        if (rc.footer() != null && !rc.footer().isBlank()) {
            t.center(rc.footer());
        }
        save(PrintJob.create(e.restaurantId(), cashPrinter(e.restaurantId()), PrintJob.Kind.RECEIPT, "payment",
            e.paymentId(), 0, t.render(), null));
    }

    private static String methodLabel(Payment.Method m) {
        return switch (m) {
            case CASH -> "Espèces";
            case CARD -> "Carte (TPE)";
            case ONLINE -> "En ligne";
            case PLATFORM -> "Plateforme";
        };
    }

    // ------------------------------------------------------------------ on request

    /**
     * Prints the bill ("l'addition") on the cash printer. The first print is the original;
     * every later one is numbered and marked DUPLICATA so it cannot pass for a second sale.
     */
    @Transactional
    public PrintJob printBill(Actor staff, UUID billId) {
        Bill bill = bills.findByIdAndRestaurantId(billId, staff.restaurantId()).orElseThrow(ApiException::notFound);
        int copy = jobs.findFirstByRestaurantIdAndKindAndRefIdOrderByCopyNumberDesc(staff.restaurantId(), PrintJob.Kind.BILL, billId)
            .map(j -> j.getCopyNumber() + 1).orElse(0);
        Restaurant r = restaurants.findById(staff.restaurantId()).orElseThrow();
        List<OrderLine> all = lines.findByBillId(bill.getId());

        Ticket t = new Ticket().center(r.getName());
        if (r.getAddress() != null) t.center(r.getAddress());
        if (r.getPhone() != null) t.center("Tel : " + r.getPhone());
        t.blank();
        if (copy > 0) {
            t.center("*** DUPLICATA " + copy + " ***");
        }
        t.leftRight("Addition n° " + bill.getNumber(), TIME.format(Instant.now()));
        t.text(where(bill));
        t.rule();
        // Same item, variant, options and price are printed as one line.
        Map<UUID, List<String>> optionsByLine = optionTexts(all);
        Map<String, int[]> qty = new LinkedHashMap<>();
        Map<String, BigDecimal> price = new HashMap<>();
        for (OrderLine l : all) {
            if (l.activeQty() == 0) continue;
            String label = l.getItemName() + " (" + l.getVariantName() + ")"
                + optionsByLine.getOrDefault(l.getId(), List.of()).stream().map(o -> " " + o).collect(Collectors.joining());
            String key = label + "|" + l.getUnitPrice().toPlainString();
            qty.computeIfAbsent(key, k -> new int[1])[0] += l.activeQty();
            price.put(key, l.getUnitPrice());
        }
        qty.forEach((key, q) -> t.leftRight(q[0] + " x " + key.substring(0, key.lastIndexOf('|')),
            Ticket.amount(price.get(key).multiply(BigDecimal.valueOf(q[0])))));
        t.rule();
        BillMath.Totals totals = BillMath.totals(bill, all);
        if (totals.discount().signum() > 0) {
            t.leftRight("Sous-total", Ticket.amount(totals.gross()));
            t.leftRight("Remise", "-" + Ticket.amount(totals.discount()));
        }
        t.leftRight("TOTAL " + r.getCurrency(), Ticket.amount(totals.net()));
        if (totals.paid().signum() > 0) {
            t.leftRight("Déjà payé", Ticket.amount(totals.paid()));
            t.leftRight("Reste à payer", Ticket.amount(totals.net().subtract(totals.paid()).max(BigDecimal.ZERO)));
        }
        if (r.getReceiptFooter() != null && !r.getReceiptFooter().isBlank()) {
            t.blank().center(r.getReceiptFooter());
        }
        return save(PrintJob.create(staff.restaurantId(), cashPrinter(staff.restaurantId()), PrintJob.Kind.BILL, "bill",
            bill.getId(), copy, t.render(), staff.userId()));
    }

    /**
     * Sends a failed or uncertain job again, optionally to another printer (FR-IMP-04). A job
     * whose outcome is unknown is marked as a reprint, so the kitchen does not cook it twice
     * if the first ticket did come out.
     */
    @Transactional
    public PrintJob retry(Actor staff, UUID jobId, UUID otherPrinterId) {
        PrintJob job = jobs.findByIdAndRestaurantId(jobId, staff.restaurantId()).orElseThrow(ApiException::notFound);
        if (!job.isRetryable()) {
            throw ApiException.conflict("Only a failed or uncertain job can be sent again");
        }
        UUID printerId = otherPrinterId != null ? activePrinter(staff.restaurantId(), otherPrinterId) : job.getPrinterId();
        if (printerId == null) {
            throw ApiException.invalid("Choose a printer");
        }
        boolean mayHavePrinted = job.getStatus() == PrintJob.Status.UNKNOWN;
        job.retry(printerId, mayHavePrinted && !job.getContent().startsWith(REPRINT) ? REPRINT + "\n" + job.getContent() : null);
        return job;
    }

    /** First line added to a ticket that may already have come out once. */
    static final String REPRINT = "*** REIMPRESSION ***";

    /** Jobs that need a person: failed, or of unknown outcome (FR-IMP-06). */
    @Transactional(readOnly = true)
    public List<PrintJob> attention(Actor staff) {
        return jobs.findByRestaurantIdAndStatusInOrderByCreatedAtAsc(staff.restaurantId(),
            List.of(PrintJob.Status.ERROR, PrintJob.Status.UNKNOWN));
    }

    /** All jobs about one order or bill, oldest first. */
    @Transactional(readOnly = true)
    public List<PrintJob> forReference(Actor staff, UUID refId) {
        return jobs.findByRestaurantIdAndRefIdOrderByCreatedAtAsc(staff.restaurantId(), refId);
    }

    // ------------------------------------------------------------------ helpers

    private PrintJob save(PrintJob job) {
        PrintJob saved = jobs.save(job);
        if (saved.getStatus() == PrintJob.Status.ERROR) {
            events.publishEvent(new PrintingEvents.JobNeedsAttention(saved.getRestaurantId(), saved.getId(), saved.getStatus()));
        }
        return saved;
    }

    /**
     * Printer of a category if it has an active one; otherwise the first active kitchen
     * printer, so a new category without routing still reaches the kitchen.
     */
    private UUID printerFor(UUID restaurantId, UUID categoryId) {
        UUID configured = categoryId == null ? null
            : categories.findById(categoryId).map(Category::getPrinterId).orElse(null);
        if (configured != null && printers.findById(configured).filter(Printer::isActive).isPresent()) {
            return configured;
        }
        return firstOf(restaurantId, Printer.Station.KITCHEN);
    }

    private UUID cashPrinter(UUID restaurantId) {
        return firstOf(restaurantId, Printer.Station.CASH);
    }

    private UUID firstOf(UUID restaurantId, Printer.Station station) {
        return printers.findByRestaurantIdAndStationAndActiveTrue(restaurantId, station).stream()
            .min(Comparator.comparing(Printer::getName)).map(Printer::getId).orElse(null);
    }

    private UUID activePrinter(UUID restaurantId, UUID printerId) {
        return printers.findByIdAndRestaurantId(printerId, restaurantId).filter(Printer::isActive)
            .map(Printer::getId).orElseThrow(() -> ApiException.invalid("Unknown or inactive printer"));
    }

    private String stationTitle(UUID printerId) {
        return printerId == null ? "CUISINE"
            : printers.findById(printerId).map(p -> switch (p.getStation()) {
                case KITCHEN -> "CUISINE";
                case BAR -> "BAR";
                case CASH -> "CAISSE";
                case OTHER -> p.getName().toUpperCase(Locale.ROOT);
            }).orElse("CUISINE");
    }

    private Ticket header(String title, Bill bill, CustomerOrder order, Instant at) {
        String server = users.findById(order.getServerId()).map(AppUser::getUsername).orElse("");
        return new Ticket()
            .center(title)
            .leftRight(where(bill), "Cmd " + order.getNumber())
            .leftRight("Serveur : " + server, TIME.format(at))
            .rule();
    }

    /** "Table 4" for dine-in, the channel and bill number otherwise. */
    private String where(Bill bill) {
        if (bill.getSessionId() != null) {
            return sessions.findById(bill.getSessionId()).flatMap(s -> tables.findById(s.getTableId()))
                .map(DiningTable::getNumber).map(n -> "Table " + n).orElse("Table ?");
        }
        String channel = switch (bill.getChannel()) {
            case TAKEAWAY -> "A emporter";
            case PHONE -> "Telephone";
            case SOCIAL -> "Reseaux sociaux";
            case PLATFORM -> "Plateforme";
            case DINE_IN -> "Sur place";
        };
        return channel + " #" + bill.getNumber();
    }

    /** "+ Supplément fromage", "- Sans oignon" per line. */
    private Map<UUID, List<String>> optionTexts(List<OrderLine> ls) {
        if (ls.isEmpty()) return Map.of();
        return lineOptions.findByLineIdIn(ls.stream().map(OrderLine::getId).toList()).stream()
            .collect(Collectors.groupingBy(OrderLineOption::getLineId,
                Collectors.mapping(o -> ("REMOVE".equals(o.getKind()) ? "- " : "+ ") + o.getName(), Collectors.toList())));
    }
}
