package com.horeca.pos.ordering;

import com.horeca.pos.common.ApiException;
import com.horeca.pos.common.Money;
import com.horeca.pos.identity.Actor;
import com.horeca.pos.identity.AppUser;
import com.horeca.pos.identity.AppUserRepository;
import com.horeca.pos.space.DiningTable;
import com.horeca.pos.space.RoomRepository;
import com.horeca.pos.space.TableRepository;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.*;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Read models of the ordering screens: the floor plan with table states (FR-ESP-03), a bill
 * with its orders and lines (FR-CMD-07), and the list of open bills at the till.
 *
 * <p>Every view is built from the lines, so totals and balances can never disagree with what
 * was ordered. Each order says whether the caller may change it, so a server sees other
 * servers' orders read-only (FR-CMD-05, AT-02).
 */
@Service
@Transactional(readOnly = true)
public class OrderQueries {

    /** State of a table on the floor plan. */
    public enum TableState {
        /** No open occupation. */
        FREE,
        /** Occupied with something left to pay. */
        OCCUPIED,
        /** Everything paid, waiting to be freed (FR-ESP-07). */
        PAID
    }

    public record TableStatus(UUID tableId, UUID roomId, String room, String number, int capacity, TableState state,
                              UUID billId, Long billNumber, BigDecimal total, BigDecimal balance,
                              String server, Instant openedAt) {}

    public record OptionView(String name, String kind, BigDecimal priceDelta) {}

    public record LineView(UUID id, String item, String variant, int quantity, int cancelled, int paid, int due,
                           BigDecimal unitPrice, BigDecimal amount, String note, List<OptionView> options) {}

    public record OrderView(UUID id, long number, String status, int version, UUID serverId, String server,
                            Instant submittedAt, boolean canModify, List<LineView> lines) {}

    /**
     * A bill as shown at the till (PAY-01). {@code total} is the gross amount at menu price;
     * {@code net} is what is owed after discount; {@code balance} is what can still be paid.
     */
    public record BillView(UUID id, long number, Channel channel, String status, UUID tableId, String table,
                           BigDecimal total, BigDecimal discount, BigDecimal net, BigDecimal paid, BigDecimal pending,
                           BigDecimal refunded, BigDecimal balance, boolean settled, int version,
                           Instant openedAt, List<OrderView> orders) {}

    public record BillSummary(UUID id, long number, Channel channel, UUID tableId, String table,
                              BigDecimal total, BigDecimal balance, Instant openedAt) {}

    private final OrderingRepositories.Sessions sessions;
    private final OrderingRepositories.Bills bills;
    private final OrderingRepositories.Orders orders;
    private final OrderingRepositories.Lines lines;
    private final OrderingRepositories.LineOptions lineOptions;
    private final TableRepository tables;
    private final RoomRepository rooms;
    private final AppUserRepository users;

    public OrderQueries(OrderingRepositories.Sessions sessions, OrderingRepositories.Bills bills,
                        OrderingRepositories.Orders orders, OrderingRepositories.Lines lines,
                        OrderingRepositories.LineOptions lineOptions, TableRepository tables, RoomRepository rooms,
                        AppUserRepository users) {
        this.sessions = sessions;
        this.bills = bills;
        this.orders = orders;
        this.lines = lines;
        this.lineOptions = lineOptions;
        this.tables = tables;
        this.rooms = rooms;
        this.users = users;
    }

    /** Every table of the restaurant with its live state (one query per kind, not per table). */
    public List<TableStatus> floor(Actor staff) {
        UUID rid = staff.restaurantId();
        Map<UUID, TableSession> openByTable = sessions.findByRestaurantIdAndStatus(rid, TableSession.Status.OPEN).stream()
            .collect(Collectors.toMap(TableSession::getTableId, Function.identity()));
        Map<UUID, Bill> billBySession = new HashMap<>();
        for (Bill b : bills.findByRestaurantIdAndStatusOrderByNumberAsc(rid, Bill.Status.OPEN)) {
            if (b.getSessionId() != null) {
                billBySession.put(b.getSessionId(), b);
            }
        }
        Map<UUID, List<OrderLine>> linesByBill = lines.findByBillIdIn(
                billBySession.values().stream().map(Bill::getId).toList()).stream()
            .collect(Collectors.groupingBy(OrderLine::getBillId));
        Map<UUID, String> names = userNames(rid);
        // Room names let the server app group tables the way the room is laid out.
        Map<UUID, String> roomNames = new HashMap<>();
        rooms.findByRestaurantIdOrderBySortAscNameAsc(rid).forEach(r -> roomNames.put(r.getId(), r.getName()));

        List<TableStatus> result = new ArrayList<>();
        for (DiningTable t : tables.findByRestaurantIdOrderByNumberAsc(rid)) {
            if (!t.isActive()) {
                continue;
            }
            TableSession s = openByTable.get(t.getId());
            Bill b = s == null ? null : billBySession.get(s.getId());
            if (b == null) {
                result.add(new TableStatus(t.getId(), t.getRoomId(), roomNames.get(t.getRoomId()), t.getNumber(), t.getCapacity(), TableState.FREE,
                    null, null, null, null, null, null));
                continue;
            }
            BillMath.Totals totals = BillMath.totals(b, linesByBill.getOrDefault(b.getId(), List.of()));
            TableState state = b.getSettledAt() != null ? TableState.PAID : TableState.OCCUPIED;
            result.add(new TableStatus(t.getId(), t.getRoomId(), roomNames.get(t.getRoomId()), t.getNumber(), t.getCapacity(), state,
                b.getId(), b.getNumber(), totals.net(), totals.balance(), names.get(s.getOpenedBy()), s.getOpenedAt()));
        }
        return result;
    }

    /** Open bills, oldest first: what the cashier still has to settle. */
    public List<BillSummary> openBills(Actor staff) {
        List<Bill> open = bills.findByRestaurantIdAndStatusOrderByNumberAsc(staff.restaurantId(), Bill.Status.OPEN);
        Map<UUID, List<OrderLine>> linesByBill = lines.findByBillIdIn(open.stream().map(Bill::getId).toList()).stream()
            .collect(Collectors.groupingBy(OrderLine::getBillId));
        List<BillSummary> result = new ArrayList<>();
        for (Bill b : open) {
            BillMath.Totals totals = BillMath.totals(b, linesByBill.getOrDefault(b.getId(), List.of()));
            DiningTable table = tableOf(b);
            result.add(new BillSummary(b.getId(), b.getNumber(), b.getChannel(),
                table == null ? null : table.getId(), table == null ? null : table.getNumber(),
                totals.net(), totals.balance(), b.getOpenedAt()));
        }
        return result;
    }

    /** A bill with all its orders and lines. */
    public BillView bill(Actor staff, UUID billId) {
        Bill b = bills.findByIdAndRestaurantId(billId, staff.restaurantId()).orElseThrow(ApiException::notFound);
        List<OrderLine> all = lines.findByBillId(b.getId());
        Map<UUID, List<OptionView>> opts = optionsOf(all);
        Map<UUID, List<OrderLine>> byOrder = all.stream().collect(Collectors.groupingBy(OrderLine::getOrderId));
        Map<UUID, String> names = userNames(staff.restaurantId());

        List<OrderView> orderViews = orders.findByBillIdOrderByNumberAsc(b.getId()).stream()
            .map(o -> orderView(staff, o, byOrder.getOrDefault(o.getId(), List.of()), opts, names))
            .toList();
        BillMath.Totals t = BillMath.totals(b, all);
        DiningTable table = tableOf(b);
        return new BillView(b.getId(), b.getNumber(), b.getChannel(), b.getStatus().name(),
            table == null ? null : table.getId(), table == null ? null : table.getNumber(),
            t.gross(), t.discount(), t.net(), t.paid(), t.pending(), t.refunded(), t.balance(), b.getSettledAt() != null,
            b.getVersion(), b.getOpenedAt(), orderViews);
    }

    /** One order with its lines. */
    public OrderView order(Actor staff, UUID orderId) {
        CustomerOrder o = orders.findByIdAndRestaurantId(orderId, staff.restaurantId()).orElseThrow(ApiException::notFound);
        List<OrderLine> ls = lines.findByOrderId(o.getId());
        return orderView(staff, o, ls, optionsOf(ls), userNames(staff.restaurantId()));
    }

    private OrderView orderView(Actor staff, CustomerOrder o, List<OrderLine> ls, Map<UUID, List<OptionView>> opts,
                                Map<UUID, String> names) {
        List<LineView> lineViews = ls.stream()
            .sorted(Comparator.comparing(OrderLine::getItemName))
            .map(l -> new LineView(l.getId(), l.getItemName(), l.getVariantName(), l.getQuantity(), l.getCancelledQty(),
                l.getPaidQty(), l.dueQty(), Money.of(l.getUnitPrice()), Money.of(l.activeAmount()), l.getNote(),
                opts.getOrDefault(l.getId(), List.of())))
            .toList();
        return new OrderView(o.getId(), o.getNumber(), o.getStatus().name(), o.getVersion(), o.getServerId(),
            names.get(o.getServerId()), o.getSubmittedAt(), OrderService.canModify(staff, o), lineViews);
    }

    private Map<UUID, List<OptionView>> optionsOf(List<OrderLine> ls) {
        if (ls.isEmpty()) {
            return Map.of();
        }
        return lineOptions.findByLineIdIn(ls.stream().map(OrderLine::getId).toList()).stream()
            .collect(Collectors.groupingBy(OrderLineOption::getLineId,
                Collectors.mapping(o -> new OptionView(o.getName(), o.getKind(), Money.of(o.getPriceDelta())), Collectors.toList())));
    }

    private DiningTable tableOf(Bill b) {
        if (b.getSessionId() == null) {
            return null;
        }
        return sessions.findById(b.getSessionId()).flatMap(s -> tables.findById(s.getTableId())).orElse(null);
    }

    private Map<UUID, String> userNames(UUID restaurantId) {
        return users.findByRestaurantIdOrderByCreatedAt(restaurantId).stream()
            .collect(Collectors.toMap(AppUser::getId, AppUser::getUsername));
    }
}
