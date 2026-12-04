package com.horeca.pos.ordering;

import com.horeca.pos.catalog.*;
import com.horeca.pos.common.ApiException;
import com.horeca.pos.common.Counters;
import com.horeca.pos.common.ErrorCode;
import com.horeca.pos.common.Money;
import com.horeca.pos.identity.Actor;
import com.horeca.pos.identity.Permission;
import com.horeca.pos.space.DiningTable;
import com.horeca.pos.space.TableRepository;
import com.horeca.pos.stock.Loss;
import com.horeca.pos.stock.LossRepository;
import com.horeca.pos.stock.StockService;
import java.math.BigDecimal;
import java.util.*;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Submitting, cancelling and moving orders (UC-02, UC-03, FR-CMD, FR-ANN, FR-EXT, FR-ESP-05).
 *
 * <p>A submission is one transaction: order, lines, stock deduction, history and print jobs
 * are saved together or not at all (NFR-TRV-03). It carries a client-generated request id, so
 * sending it twice (a retry after a network error) returns the first result and deducts stock
 * only once (FR-CMD-04).
 */
@Service
public class OrderService {

    /** A submission from the server app or the POS. */
    public record SubmitCommand(UUID requestId, UUID tableId, Channel channel, UUID billId, List<LineCommand> lines) {}

    /** One line of a submission. */
    public record LineCommand(UUID variantId, int quantity, List<UUID> optionIds, String note) {}

    private final OrderingRepositories.Sessions sessions;
    private final OrderingRepositories.Bills bills;
    private final OrderingRepositories.Orders orders;
    private final OrderingRepositories.Lines lines;
    private final OrderingRepositories.LineOptions lineOptions;
    private final OrderingRepositories.Events history;
    private final TableRepository tables;
    private final CatalogRepositories.Items items;
    private final CatalogRepositories.Variants variants;
    private final CatalogRepositories.Recipes recipes;
    private final CatalogRepositories.Options options;
    private final RecipeService recipeService;
    private final EffectiveRecipe effectiveRecipe;
    private final StockService stock;
    private final LossRepository losses;
    private final Counters counters;
    private final ApplicationEventPublisher events;
    private final TransactionTemplate tx;

    @SuppressWarnings("java:S107") // wiring of collaborators
    public OrderService(OrderingRepositories.Sessions sessions, OrderingRepositories.Bills bills,
                        OrderingRepositories.Orders orders, OrderingRepositories.Lines lines,
                        OrderingRepositories.LineOptions lineOptions, OrderingRepositories.Events history,
                        TableRepository tables, CatalogRepositories.Items items, CatalogRepositories.Variants variants,
                        CatalogRepositories.Recipes recipes, CatalogRepositories.Options options,
                        RecipeService recipeService, EffectiveRecipe effectiveRecipe, StockService stock,
                        LossRepository losses, Counters counters, ApplicationEventPublisher events,
                        PlatformTransactionManager transactionManager) {
        this.sessions = sessions;
        this.bills = bills;
        this.orders = orders;
        this.lines = lines;
        this.lineOptions = lineOptions;
        this.history = history;
        this.tables = tables;
        this.items = items;
        this.variants = variants;
        this.recipes = recipes;
        this.options = options;
        this.recipeService = recipeService;
        this.effectiveRecipe = effectiveRecipe;
        this.stock = stock;
        this.losses = losses;
        this.counters = counters;
        this.events = events;
        this.tx = new TransactionTemplate(transactionManager);
    }

    // ------------------------------------------------------------------ submit

    /** Whether a submission with this request id was already recorded (a client retry). */
    @Transactional(readOnly = true)
    public boolean isKnownRequest(Actor staff, UUID requestId) {
        return orders.findByRestaurantIdAndRequestId(staff.restaurantId(), requestId).isPresent();
    }

    /**
     * Submits an order. Replaying the same request id returns the order created the first
     * time, even when the two requests arrive at the same moment.
     */
    public CustomerOrder submit(Actor staff, SubmitCommand cmd) {
        Optional<CustomerOrder> existing = orders.findByRestaurantIdAndRequestId(staff.restaurantId(), cmd.requestId());
        if (existing.isPresent()) {
            return existing.get();
        }
        try {
            return tx.execute(status -> doSubmit(staff, cmd));
        } catch (DataIntegrityViolationException raceOnRequestId) {
            // A concurrent identical request committed first: answer with its result.
            return orders.findByRestaurantIdAndRequestId(staff.restaurantId(), cmd.requestId())
                .orElseThrow(() -> raceOnRequestId);
        }
    }

    private CustomerOrder doSubmit(Actor staff, SubmitCommand cmd) {
        if (cmd.lines() == null || cmd.lines().isEmpty()) {
            throw ApiException.invalid("An order needs at least one line");
        }
        Bill bill = billFor(staff, cmd);
        CustomerOrder order = orders.save(CustomerOrder.submit(staff.restaurantId(), bill.getId(),
            counters.next(staff.restaurantId(), "order"), staff.userId(), cmd.requestId()));

        RecipeService.Costs costs = recipeService.costs(staff.restaurantId());
        Map<UUID, BigDecimal> totalNeeds = new HashMap<>();
        List<String> summary = new ArrayList<>();
        for (LineCommand lc : cmd.lines()) {
            OrderLine line = createLine(staff, order, bill, lc, costs, totalNeeds);
            summary.add(line.getQuantity() + " x " + line.getItemName() + " (" + line.getVariantName() + ")");
        }
        // Deduct everything at once; a shortage aborts the whole submission (FR-CMD-04, STK-04).
        stock.consume(staff.restaurantId(), totalNeeds, new StockService.Ref("order", order.getId().toString()), staff.userId());

        bill.touch();
        history.save(new OrderEvent(staff.restaurantId(), order.getId(), staff.userId(), OrderEvent.Kind.SUBMITTED,
            String.join(", ", summary)));
        events.publishEvent(new OrderingEvents.OrderSubmitted(staff.restaurantId(), order.getId(), bill.getId()));
        events.publishEvent(new OrderingEvents.BillChanged(staff.restaurantId(), bill.getId(), tableOf(bill)));
        return order;
    }

    /**
     * The bill the order goes on: the table's current occupation (opened if needed), an
     * existing bill without a table, or a new bill without a table.
     */
    private Bill billFor(Actor staff, SubmitCommand cmd) {
        if (cmd.tableId() != null) {
            Bill bill = openTableBill(staff, cmd.tableId());
            refuseIfFullyPaid(bill);
            return bill;
        }
        if (cmd.billId() != null) {
            Bill bill = bills.lock(cmd.billId(), staff.restaurantId()).orElseThrow(ApiException::notFound);
            if (bill.getStatus() != Bill.Status.OPEN) {
                throw ApiException.conflict("This bill is closed");
            }
            refuseIfFullyPaid(bill);
            return bill;
        }
        Channel channel = cmd.channel() == null ? Channel.TAKEAWAY : cmd.channel();
        if (channel == Channel.DINE_IN) {
            throw ApiException.invalid("A dine-in order needs a table");
        }
        return bills.save(Bill.open(staff.restaurantId(), counters.next(staff.restaurantId(), "bill"), null, channel));
    }

    /**
     * Opens a table if it is free and returns its bill; returns the current bill if it is
     * already occupied. The table row is locked so two servers cannot open it twice.
     */
    @Transactional
    public Bill openTableBill(Actor staff, UUID tableId) {
        DiningTable table = tables.lock(tableId, staff.restaurantId()).orElseThrow(ApiException::notFound);
        if (!table.isActive()) {
            throw ApiException.conflict("This table is not in service");
        }
        Optional<TableSession> open = sessions.findByTableIdAndStatus(table.getId(), TableSession.Status.OPEN);
        if (open.isPresent()) {
            return bills.lock(bills.findBySessionId(open.get().getId()).orElseThrow().getId(), staff.restaurantId()).orElseThrow();
        }
        TableSession session = sessions.save(TableSession.open(staff.restaurantId(), table.getId(), staff.userId()));
        return bills.save(Bill.open(staff.restaurantId(), counters.next(staff.restaurantId(), "bill"), session.getId(), Channel.DINE_IN));
    }

    /** A fully paid table must be freed before it takes a new order (ESP-07). */
    private static void refuseIfFullyPaid(Bill bill) {
        if (bill.getSettledAt() != null) {
            throw ApiException.conflict("This bill is fully paid: free the table before a new order");
        }
    }

    /** Validates one line against the menu, prices it, and adds its stock needs to {@code totalNeeds}. */
    private OrderLine createLine(Actor staff, CustomerOrder order, Bill bill, LineCommand lc,
                                 RecipeService.Costs costs, Map<UUID, BigDecimal> totalNeeds) {
        if (lc.quantity() < 1 || lc.quantity() > 999) {
            throw ApiException.invalid("Quantity must be between 1 and 999");
        }
        ItemVariant variant = variants.findByIdAndRestaurantId(lc.variantId(), staff.restaurantId())
            .orElseThrow(() -> ApiException.invalid("Unknown menu item"));
        MenuItem item = items.findByIdAndRestaurantId(variant.getItemId(), staff.restaurantId()).orElseThrow();
        if (!variant.isActive() || !item.isActive() || !item.isAvailable()) {
            throw ApiException.conflict(item.getName() + " is not available");
        }
        List<ItemOption> chosen = new ArrayList<>();
        BigDecimal unitPrice = variant.getPrice();
        for (UUID optionId : lc.optionIds() == null ? List.<UUID>of() : new LinkedHashSet<>(lc.optionIds())) {
            ItemOption o = options.findByIdAndRestaurantId(optionId, staff.restaurantId())
                .filter(x -> x.getItemId().equals(item.getId()) && x.isActive())
                .orElseThrow(() -> ApiException.invalid("Option not available for " + item.getName()));
            chosen.add(o);
            unitPrice = unitPrice.add(o.getPriceDelta());
        }
        UUID recipeVersionId = recipes.findFirstByVariantIdOrderByVersionDesc(variant.getId()).map(RecipeVersion::getId).orElse(null);
        Map<UUID, BigDecimal> perUnit = effectiveRecipe.perUnit(recipeVersionId, chosen);
        EffectiveRecipe.accumulate(totalNeeds, EffectiveRecipe.times(perUnit, lc.quantity()));

        String note = lc.note() == null || lc.note().isBlank() ? null : lc.note().trim();
        OrderLine line = lines.save(OrderLine.create(staff.restaurantId(), order.getId(), bill.getId(), item.getId(),
            variant.getId(), recipeVersionId, item.getCategoryId(), item.getName(), variant.getName(), lc.quantity(),
            Money.of(unitPrice), EffectiveRecipe.cost(perUnit, costs), note));
        for (ItemOption o : chosen) {
            lineOptions.save(new OrderLineOption(line.getId(), o.getId(), o.getName(), o.getKind().name(), o.getPriceDelta()));
        }
        return line;
    }

    // ------------------------------------------------------------------ cancel

    /**
     * Cancels part of a line (UC-03). Only the responsible server or a cashier may do it
     * (FR-CMD-05, FR-ANN-01), only on unpaid units (FR-ANN-02), and only on the version of the
     * order the person was looking at.
     *
     * @param prepared  false: the stock deducted for these units goes back (FR-ANN-04);
     *                  true: the stock stays out and a loss waits for the cashier (FR-ANN-05)
     * @param expectedVersion order version the client displayed; a mismatch gives ORDER_CONFLICT
     */
    @Transactional
    public CustomerOrder cancelLine(Actor staff, UUID orderId, UUID lineId, int quantity, boolean prepared,
                                    String reason, int expectedVersion) {
        CustomerOrder unlocked = orders.findByIdAndRestaurantId(orderId, staff.restaurantId()).orElseThrow(ApiException::notFound);
        Bill bill = bills.lock(unlocked.getBillId(), staff.restaurantId()).orElseThrow();
        CustomerOrder order = orders.lock(orderId, staff.restaurantId()).orElseThrow();
        requireCanModify(staff, order);
        if (order.getVersion() != expectedVersion) {
            throw new ApiException(ErrorCode.ORDER_CONFLICT, "The order changed meanwhile; reload it");
        }
        OrderLine line = lines.findById(lineId).filter(l -> l.getOrderId().equals(order.getId()))
            .orElseThrow(ApiException::notFound);
        if (quantity < 1) {
            throw ApiException.invalid("Quantity must be positive");
        }
        if (quantity > line.dueQty()) {
            throw ApiException.conflict(line.getPaidQty() > 0
                ? "Paid items cannot be cancelled; make a refund instead"
                : "Only " + line.dueQty() + " left to cancel");
        }
        line.cancel(quantity);

        String what = quantity + " x " + line.getItemName() + " (" + line.getVariantName() + ")";
        if (prepared) {
            BigDecimal value = line.getUnitCost() == null ? null : Money.of(line.getUnitCost().multiply(BigDecimal.valueOf(quantity)));
            losses.save(Loss.fromCancellation(staff.restaurantId(), line.getId(), what, quantity, value, reason, staff.userId()));
        } else {
            List<ItemOption> chosen = lineOptions.findByLineIdIn(List.of(line.getId())).stream()
                .map(lo -> options.findById(lo.getOptionId()).orElse(null)).filter(Objects::nonNull).toList();
            Map<UUID, BigDecimal> back = EffectiveRecipe.times(effectiveRecipe.perUnit(line.getRecipeVersionId(), chosen), quantity);
            stock.giveBack(staff.restaurantId(), back, new StockService.Ref("order", order.getId().toString()), staff.userId());
        }

        boolean nothingLeft = lines.findByOrderId(order.getId()).stream().allMatch(l -> l.activeQty() == 0);
        order.changed(nothingLeft);
        bill.touch();
        // Cancelling the last unpaid units of a partly paid bill leaves it fully paid (PAY-07).
        BillMath.Totals totals = BillMath.totals(bill, lines.findByBillId(bill.getId()));
        if (bill.getPaidAmount().signum() > 0 && totals.balance().signum() == 0 && totals.pending().signum() == 0) {
            bill.settle();
        }
        history.save(new OrderEvent(staff.restaurantId(), order.getId(), staff.userId(), OrderEvent.Kind.LINE_CANCELLED,
            "cancelled " + what + (prepared ? ", prepared" : ", not prepared") + (reason == null ? "" : ": " + reason)));
        events.publishEvent(new OrderingEvents.LineCancelled(staff.restaurantId(), order.getId(), bill.getId(), line.getId(),
            quantity, prepared, reason));
        events.publishEvent(new OrderingEvents.BillChanged(staff.restaurantId(), bill.getId(), tableOf(bill)));
        return order;
    }

    /** The responsible server, or anyone holding till rights, may change an order. */
    public static boolean canModify(Actor staff, CustomerOrder order) {
        return order.getServerId().equals(staff.userId()) || staff.can(Permission.CASH_OPERATE);
    }

    private static void requireCanModify(Actor staff, CustomerOrder order) {
        if (!canModify(staff, order)) {
            throw new ApiException(ErrorCode.ACCESS_DENIED, "Only the responsible server or a cashier can change this order");
        }
    }

    // ------------------------------------------------------------------ transfer and merge

    /**
     * Moves a table's whole bill to another, free table (FR-ESP-05). Default rule while DEC-07
     * is open: allowed only before any payment, so no payment ever changes table.
     */
    @Transactional
    public Bill transfer(Actor staff, UUID billId, UUID toTableId) {
        Bill bill = bills.lock(billId, staff.restaurantId()).orElseThrow(ApiException::notFound);
        TableSession from = requireMovable(bill);
        DiningTable target = tables.lock(toTableId, staff.restaurantId()).orElseThrow(ApiException::notFound);
        if (!target.isActive() || sessions.findByTableIdAndStatus(target.getId(), TableSession.Status.OPEN).isPresent()) {
            throw ApiException.conflict("The target table is not free");
        }
        from.close(staff.userId());
        // Flush the closure first: the "one open occupation per table" index is checked per row.
        sessions.flush();
        TableSession to = sessions.save(TableSession.open(staff.restaurantId(), target.getId(), staff.userId()));
        bill.moveToSession(to.getId());
        events.publishEvent(new OrderingEvents.BillChanged(staff.restaurantId(), bill.getId(), target.getId()));
        events.publishEvent(new OrderingEvents.BillChanged(staff.restaurantId(), bill.getId(), from.getTableId()));
        return bill;
    }

    /**
     * Merges the orders of {@code sourceBillId} into {@code targetBillId}, so several tables pay
     * one common bill without duplicating anything (FR-ESP-05). The source table is freed.
     * Same default rule as {@link #transfer}: no payment on either bill yet.
     */
    @Transactional
    public Bill merge(Actor staff, UUID targetBillId, UUID sourceBillId) {
        if (targetBillId.equals(sourceBillId)) {
            throw ApiException.invalid("A bill cannot be merged into itself");
        }
        // Lock both bills in a fixed order to avoid deadlocks between two opposite merges.
        List<UUID> ids = new ArrayList<>(List.of(targetBillId, sourceBillId));
        Collections.sort(ids);
        Map<UUID, Bill> locked = new HashMap<>();
        for (UUID id : ids) {
            locked.put(id, bills.lock(id, staff.restaurantId()).orElseThrow(ApiException::notFound));
        }
        Bill target = locked.get(targetBillId);
        Bill source = locked.get(sourceBillId);
        requireMovable(target);
        TableSession sourceSession = requireMovable(source);
        moveOrders(source.getId(), target.getId());
        sourceSession.close(staff.userId());
        source.close();
        target.touch();
        events.publishEvent(new OrderingEvents.BillChanged(staff.restaurantId(), target.getId(), tableOf(target)));
        events.publishEvent(new OrderingEvents.BillChanged(staff.restaurantId(), source.getId(), sourceSession.getTableId()));
        return target;
    }

    private TableSession requireMovable(Bill bill) {
        if (bill.getSessionId() == null || bill.getStatus() != Bill.Status.OPEN) {
            throw ApiException.conflict("Only an open table bill can be moved");
        }
        if (bill.hasPayments() || bill.getPromoCodeId() != null || bill.getPartnerId() != null) {
            throw ApiException.conflict("A bill with payments or a code cannot be moved (DEC-07)");
        }
        return sessions.findById(bill.getSessionId()).orElseThrow();
    }

    private void moveOrders(UUID fromBill, UUID toBill) {
        for (CustomerOrder o : orders.findByBillIdOrderByNumberAsc(fromBill)) {
            o.moveTo(toBill);
        }
        for (OrderLine l : lines.findByBillId(fromBill)) {
            l.moveTo(toBill);
        }
    }

    /** The table of a bill, or null without a table. */
    public UUID tableOf(Bill bill) {
        return bill.getSessionId() == null ? null
            : sessions.findById(bill.getSessionId()).map(TableSession::getTableId).orElse(null);
    }
}
