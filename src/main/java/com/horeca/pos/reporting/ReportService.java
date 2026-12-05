package com.horeca.pos.reporting;

import com.horeca.pos.common.ApiException;
import com.horeca.pos.common.Money;
import com.horeca.pos.identity.Actor;
import com.horeca.pos.ordering.Rate;
import com.horeca.pos.payment.PartnerAccounts;
import com.horeca.pos.platform.Restaurant;
import com.horeca.pos.platform.RestaurantRepository;
import com.horeca.pos.reporting.ReportDocument.Column;
import com.horeca.pos.reporting.ReportDocument.Table;
import com.horeca.pos.reporting.ReportDocument.Type;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDate;
import java.util.*;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Builds every report from the source transactions (RAP-01, FIN-02, FIN-03). */
@Service
@Transactional(readOnly = true)
public class ReportService {

    /** The reports available, in menu order. */
    public static final List<String> KINDS =
        List.of("finance", "sales", "items", "servers", "cash", "stock", "losses", "purchases", "expenses", "partners");

    private final JdbcClient jdbc;
    private final RestaurantRepository restaurants;
    private final PartnerAccounts partners;

    public ReportService(JdbcClient jdbc, RestaurantRepository restaurants, PartnerAccounts partners) {
        this.jdbc = jdbc;
        this.restaurants = restaurants;
        this.partners = partners;
    }

    public ReportDocument build(Actor manager, String kind, Period period, String language) {
        String lang = Labels.normalise(language);
        Ctx c = new Ctx(manager, period, lang);
        List<String> notes = new ArrayList<>();
        List<Table> tables = switch (kind) {
            case "finance" -> finance(c, notes);
            case "sales" -> sales(c);
            case "items" -> items(c, notes);
            case "servers" -> servers(c);
            case "cash" -> cash(c);
            case "stock" -> stock(c);
            case "losses" -> losses(c);
            case "purchases" -> purchases(c);
            case "expenses" -> expenses(c);
            case "partners" -> partnerStatements(c);
            default -> throw ApiException.notFound();
        };
        Restaurant r = restaurants.findById(manager.restaurantId()).orElseThrow();
        return new ReportDocument(kind, Labels.get(kind, lang), r.getName(), r.getCurrency(), period.label(), Instant.now(),
            lang, tables, notes.stream().map(n -> Labels.get(n, lang)).toList());
    }

    // ------------------------------------------------------------------ sales

    /** One bill of the period with what it is worth. */
    private record BillRow(UUID id, long number, String channel, LocalDate day, BigDecimal gross, BigDecimal discount,
                           BigDecimal cost, int unknownCostLines, BigDecimal commission, BigDecimal unpaidLoss) {
        BigDecimal net() {
            return gross.subtract(discount);
        }
    }

    private List<BillRow> bills(Ctx c) {
        return jdbc.sql("""
                select b.id, b.number, b.channel, b.opened_at, b.discount_kind, b.discount_value, b.commission_kind,
                       b.commission_value, b.unpaid_loss,
                       coalesce(sum((l.quantity - l.cancelled_qty) * l.unit_price), 0),
                       coalesce(sum((l.quantity - l.cancelled_qty) * l.unit_cost), 0),
                       count(*) filter (where l.unit_cost is null and l.quantity > l.cancelled_qty)
                from bill b left join order_line l on l.bill_id = b.id
                where b.restaurant_id = :rid and b.opened_at >= :s and b.opened_at < :e
                group by b.id order by b.number""")
            .param("rid", c.rid()).param("s", c.s()).param("e", c.e())
            .query((rs, n) -> {
                BigDecimal gross = rs.getBigDecimal(10);
                String dk = rs.getString(5), ck = rs.getString(7);
                BigDecimal discount = dk == null ? Money.ZERO : new Rate(Rate.Kind.valueOf(dk), rs.getBigDecimal(6)).on(gross);
                BigDecimal commission = ck == null ? Money.ZERO
                    : "PERCENT".equals(ck) ? Money.of(gross.multiply(rs.getBigDecimal(8)).divide(BigDecimal.valueOf(100), 2, RoundingMode.HALF_UP))
                    : Money.of(rs.getBigDecimal(8));
                return new BillRow(rs.getObject(1, UUID.class), rs.getLong(2), rs.getString(3),
                    rs.getTimestamp(4).toInstant().atZone(Period.ZONE).toLocalDate(), Money.of(gross), discount,
                    Money.of(rs.getBigDecimal(11)), rs.getInt(12), commission,
                    rs.getBigDecimal(9) == null ? Money.ZERO : rs.getBigDecimal(9));
            })
            .list().stream().filter(b -> b.gross().signum() > 0).toList();
    }

    private List<Table> sales(Ctx c) {
        List<BillRow> bills = bills(c);
        Map<LocalDate, BigDecimal> refundsByDay = new TreeMap<>();
        jdbc.sql("select at, amount from refund where restaurant_id = :rid and at >= :s and at < :e")
            .param("rid", c.rid()).param("s", c.s()).param("e", c.e())
            .query((rs, n) -> Map.entry(rs.getTimestamp(1).toInstant().atZone(Period.ZONE).toLocalDate(), rs.getBigDecimal(2)))
            .list().forEach(e -> refundsByDay.merge(e.getKey(), e.getValue(), BigDecimal::add));

        Map<LocalDate, List<BillRow>> byDay = new TreeMap<>();
        bills.forEach(b -> byDay.computeIfAbsent(b.day(), d -> new ArrayList<>()).add(b));
        refundsByDay.keySet().forEach(d -> byDay.computeIfAbsent(d, x -> new ArrayList<>()));
        List<List<Object>> dayRows = new ArrayList<>();
        byDay.forEach((day, list) -> {
            BigDecimal net = sum(list.stream().map(BillRow::net).toList());
            dayRows.add(List.of(day.toString(), list.size(), sum(list.stream().map(BillRow::gross).toList()),
                sum(list.stream().map(BillRow::discount).toList()), net, refundsByDay.getOrDefault(day, Money.ZERO),
                list.isEmpty() ? Money.ZERO : Money.of(net.divide(BigDecimal.valueOf(list.size()), 2, RoundingMode.HALF_UP))));
        });
        BigDecimal net = sum(bills.stream().map(BillRow::net).toList());
        Table byDayTable = new Table(c.l("byDay"), cols(c, "day:TEXT", "bills:INTEGER", "gross:MONEY", "discounts:MONEY",
            "net:MONEY", "refunds:MONEY", "averageTicket:MONEY"), dayRows,
            List.of(c.l("total"), bills.size(), sum(bills.stream().map(BillRow::gross).toList()),
                sum(bills.stream().map(BillRow::discount).toList()), net, sum(refundsByDay.values()),
                bills.isEmpty() ? Money.ZERO : Money.of(net.divide(BigDecimal.valueOf(bills.size()), 2, RoundingMode.HALF_UP))));

        Map<String, List<BillRow>> byChannel = new TreeMap<>();
        bills.forEach(b -> byChannel.computeIfAbsent(b.channel(), k -> new ArrayList<>()).add(b));
        List<List<Object>> channelRows = new ArrayList<>();
        byChannel.forEach((ch, list) -> channelRows.add(List.of(c.v(ch), list.size(), sum(list.stream().map(BillRow::net).toList()))));
        Table byChannelTable = new Table(c.l("byChannel"), cols(c, "channel:TEXT", "bills:INTEGER", "net:MONEY"), channelRows,
            List.of(c.l("total"), bills.size(), net));

        List<List<Object>> methodRows = jdbc.sql("""
                select method, count(*), sum(amount) from payment
                where restaurant_id = :rid and status = 'CONFIRMED' and confirmed_at >= :s and confirmed_at < :e
                group by method order by method""")
            .param("rid", c.rid()).param("s", c.s()).param("e", c.e())
            .query((rs, n) -> List.<Object>of(c.v(rs.getString(1)), rs.getInt(2), Money.of(rs.getBigDecimal(3)))).list();
        Table byMethod = new Table(c.l("byMethod"), cols(c, "method:TEXT", "count:INTEGER", "amount:MONEY"), methodRows,
            List.of(c.l("total"), methodRows.stream().mapToInt(r -> (Integer) r.get(1)).sum(),
                sum(methodRows.stream().map(r -> (BigDecimal) r.get(2)).toList())));
        return List.of(byDayTable, byChannelTable, byMethod);
    }

    // ------------------------------------------------------------------ items and servers

    private List<Table> items(Ctx c, List<String> notes) {
        record Row(String item, String variant, int qty, BigDecimal revenue, BigDecimal cost, int unknown) {}
        List<Row> rows = jdbc.sql("""
                select l.item_name, l.variant_name, sum(l.quantity - l.cancelled_qty),
                       sum((l.quantity - l.cancelled_qty) * l.unit_price),
                       sum((l.quantity - l.cancelled_qty) * l.unit_cost),
                       count(*) filter (where l.unit_cost is null)
                from order_line l join bill b on b.id = l.bill_id
                where b.restaurant_id = :rid and b.opened_at >= :s and b.opened_at < :e and l.quantity > l.cancelled_qty
                group by l.item_name, l.variant_name order by 4 desc""")
            .param("rid", c.rid()).param("s", c.s()).param("e", c.e())
            .query((rs, n) -> new Row(rs.getString(1), rs.getString(2), rs.getInt(3), Money.of(rs.getBigDecimal(4)),
                rs.getBigDecimal(5) == null ? null : Money.of(rs.getBigDecimal(5)), rs.getInt(6)))
            .list();
        List<List<Object>> out = new ArrayList<>();
        for (Row r : rows) {
            // A line group with an unknown cost shows no cost and no margin rather than a wrong one.
            BigDecimal cost = r.unknown() > 0 ? null : r.cost();
            BigDecimal margin = cost == null ? null : r.revenue().subtract(cost);
            out.add(Arrays.asList(r.item(), r.variant(), r.qty(), r.revenue(), cost, margin, rate(margin, r.revenue())));
        }
        if (rows.stream().anyMatch(r -> r.unknown() > 0)) {
            notes.add("noteUnknownCost");
        }
        BigDecimal revenue = sum(rows.stream().map(Row::revenue).toList());
        BigDecimal knownCost = sum(rows.stream().filter(r -> r.unknown() == 0 && r.cost() != null).map(Row::cost).toList());
        return List.of(new Table(c.l("items"), cols(c, "item:TEXT", "variant:TEXT", "quantity:INTEGER", "revenue:MONEY",
            "materialCost:MONEY", "margin:MONEY", "marginRate:PERCENT"), out,
            Arrays.asList(c.l("total"), "", rows.stream().mapToInt(Row::qty).sum(), revenue, knownCost, null, null)));
    }

    private List<Table> servers(Ctx c) {
        List<List<Object>> rows = jdbc.sql("""
                select u.username, count(distinct o.id), coalesce(sum(l.quantity - l.cancelled_qty), 0),
                       coalesce(sum((l.quantity - l.cancelled_qty) * l.unit_price), 0)
                from customer_order o join app_user u on u.id = o.server_id
                left join order_line l on l.order_id = o.id
                where o.restaurant_id = :rid and o.submitted_at >= :s and o.submitted_at < :e
                group by u.username order by 4 desc""")
            .param("rid", c.rid()).param("s", c.s()).param("e", c.e())
            .query((rs, n) -> List.<Object>of(rs.getString(1), rs.getInt(2), rs.getInt(3), Money.of(rs.getBigDecimal(4)))).list();
        return List.of(new Table(c.l("servers"), cols(c, "server:TEXT", "orders:INTEGER", "units:INTEGER", "gross:MONEY"), rows,
            List.of(c.l("total"), rows.stream().mapToInt(r -> (Integer) r.get(1)).sum(),
                rows.stream().mapToInt(r -> (Integer) r.get(2)).sum(), sum(rows.stream().map(r -> (BigDecimal) r.get(3)).toList()))));
    }

    // ------------------------------------------------------------------ cash, stock, losses

    private List<Table> cash(Ctx c) {
        List<List<Object>> sessions = jdbc.sql("""
                select u.username, s.opened_at, s.closed_at, s.opening_total, s.expected_total, s.counted_total, s.difference
                from register_session s join app_user u on u.id = s.cashier_id
                where s.restaurant_id = :rid and s.opened_at >= :s and s.opened_at < :e order by s.opened_at""")
            .param("rid", c.rid()).param("s", c.s()).param("e", c.e())
            .query((rs, n) -> Arrays.<Object>asList(rs.getString(1), local(rs.getTimestamp(2)), local(rs.getTimestamp(3)),
                rs.getBigDecimal(4), rs.getBigDecimal(5), rs.getBigDecimal(6), rs.getBigDecimal(7)))
            .list();
        Table sessionTable = new Table(c.l("sessions"), cols(c, "cashier:TEXT", "opened:TEXT", "closed:TEXT", "openingTotal:MONEY",
            "expected:MONEY", "counted:MONEY", "difference:MONEY"), sessions,
            Arrays.asList(c.l("total"), "", "", null, null, null,
                sum(sessions.stream().map(r -> (BigDecimal) r.get(6)).filter(Objects::nonNull).toList())));
        return List.of(sessionTable, sales(c).get(2));
    }

    private List<Table> stock(Ctx c) {
        List<List<Object>> levels = jdbc.sql("""
                select i.name, i.base_unit, coalesce(s.quantity, 0), i.low_threshold
                from ingredient i left join stock_level s on s.ingredient_id = i.id
                where i.restaurant_id = :rid and i.active and i.tracking = 'AUTOMATIC' order by i.name""")
            .param("rid", c.rid())
            .query((rs, n) -> {
                BigDecimal q = rs.getBigDecimal(3), t = rs.getBigDecimal(4);
                return Arrays.<Object>asList(rs.getString(1), rs.getString(2), q, t, t != null && q.compareTo(t) <= 0 ? "!" : "");
            }).list();
        List<List<Object>> moves = jdbc.sql("""
                select i.name, m.kind, sum(m.quantity), sum(m.quantity * m.unit_cost)
                from stock_movement m join ingredient i on i.id = m.ingredient_id
                where m.restaurant_id = :rid and m.at >= :s and m.at < :e group by i.name, m.kind order by i.name, m.kind""")
            .param("rid", c.rid()).param("s", c.s()).param("e", c.e())
            .query((rs, n) -> Arrays.<Object>asList(rs.getString(1), c.v(rs.getString(2)), rs.getBigDecimal(3),
                rs.getBigDecimal(4) == null ? null : Money.of(rs.getBigDecimal(4))))
            .list();
        return List.of(
            new Table(c.l("levels"), cols(c, "ingredient:TEXT", "unit:TEXT", "quantity:QUANTITY", "threshold:QUANTITY", "low:TEXT"),
                levels, null),
            new Table(c.l("movements"), cols(c, "ingredient:TEXT", "kind:TEXT", "quantity:QUANTITY", "value:MONEY"), moves, null));
    }

    private List<Table> losses(Ctx c) {
        List<List<Object>> physical = jdbc.sql("""
                select decided_at, origin, description, quantity, value, reason from loss
                where restaurant_id = :rid and status = 'CONFIRMED' and decided_at >= :s and decided_at < :e order by decided_at""")
            .param("rid", c.rid()).param("s", c.s()).param("e", c.e())
            .query((rs, n) -> Arrays.<Object>asList(local(rs.getTimestamp(1)), c.v(rs.getString(2)), rs.getString(3), rs.getBigDecimal(4),
                rs.getBigDecimal(5), rs.getString(6)))
            .list();
        List<List<Object>> financial = jdbc.sql("""
                select b.closed_at, b.number, t.number, b.unpaid_loss from bill b
                left join table_session s on s.id = b.session_id left join dining_table t on t.id = s.table_id
                where b.restaurant_id = :rid and b.unpaid_loss > 0 and b.closed_at >= :s and b.closed_at < :e order by b.closed_at""")
            .param("rid", c.rid()).param("s", c.s()).param("e", c.e())
            .query((rs, n) -> Arrays.<Object>asList(local(rs.getTimestamp(1)), rs.getLong(2), rs.getString(3), rs.getBigDecimal(4)))
            .list();
        return List.of(
            new Table(c.l("physicalLosses"), cols(c, "date:TEXT", "kind:TEXT", "description:TEXT", "quantity:QUANTITY", "value:MONEY",
                "reason:TEXT"), physical, Arrays.asList(c.l("total"), "", "", null,
                    sum(physical.stream().map(r -> (BigDecimal) r.get(4)).filter(Objects::nonNull).toList()), "")),
            new Table(c.l("financialLosses"), cols(c, "date:TEXT", "number:INTEGER", "table:TEXT", "amount:MONEY"), financial,
                Arrays.asList(c.l("total"), null, "", sum(financial.stream().map(r -> (BigDecimal) r.get(3)).toList()))));
    }

    // ------------------------------------------------------------------ purchases, expenses, partners

    private List<Table> purchases(Ctx c) {
        List<List<Object>> list = jdbc.sql("""
                select p.purchased_on, p.number, s.name, p.reference, p.total from purchase p join supplier s on s.id = p.supplier_id
                where p.restaurant_id = :rid and p.purchased_on between :f and :t order by p.purchased_on, p.number""")
            .param("rid", c.rid()).param("f", c.period().from()).param("t", c.period().to())
            .query((rs, n) -> Arrays.<Object>asList(rs.getDate(1).toString(), rs.getLong(2), rs.getString(3), rs.getString(4),
                rs.getBigDecimal(5)))
            .list();
        Map<String, BigDecimal> bySupplier = new TreeMap<>();
        list.forEach(r -> bySupplier.merge((String) r.get(2), (BigDecimal) r.get(4), BigDecimal::add));
        BigDecimal total = sum(bySupplier.values());
        return List.of(
            new Table(c.l("bySupplier"), cols(c, "supplier:TEXT", "total:MONEY"),
                bySupplier.entrySet().stream().map(e -> List.<Object>of(e.getKey(), e.getValue())).toList(), List.of(c.l("total"), total)),
            new Table(c.l("list"), cols(c, "date:TEXT", "number:INTEGER", "supplier:TEXT", "reference:TEXT", "total:MONEY"), list,
                Arrays.asList(c.l("total"), null, "", "", total)));
    }

    private List<Table> expenses(Ctx c) {
        List<List<Object>> list = jdbc.sql("""
                select spent_on, category, kind, description, amount from expense
                where restaurant_id = :rid and voided_at is null and spent_on between :f and :t order by spent_on""")
            .param("rid", c.rid()).param("f", c.period().from()).param("t", c.period().to())
            .query((rs, n) -> Arrays.<Object>asList(rs.getDate(1).toString(), c.v(rs.getString(2)), c.v(rs.getString(3)), rs.getString(4),
                rs.getBigDecimal(5)))
            .list();
        Map<String, BigDecimal> byCategory = new TreeMap<>();
        list.forEach(r -> byCategory.merge((String) r.get(1), (BigDecimal) r.get(4), BigDecimal::add));
        BigDecimal total = sum(byCategory.values());
        return List.of(
            new Table(c.l("byCategory"), cols(c, "category:TEXT", "total:MONEY"),
                byCategory.entrySet().stream().map(e -> List.<Object>of(e.getKey(), e.getValue())).toList(), List.of(c.l("total"), total)),
            new Table(c.l("list"), cols(c, "date:TEXT", "category:TEXT", "kind:TEXT", "description:TEXT", "amount:MONEY"), list,
                Arrays.asList(c.l("total"), "", "", "", total)));
    }

    private List<Table> partnerStatements(Ctx c) {
        List<PartnerAccounts.Statement> st = partners.statements(c.manager(), c.period().from(), c.period().to());
        List<List<Object>> rows = st.stream().map(s -> List.<Object>of(s.partner(), s.orders(), s.grossSales(), s.commission(),
            s.netExpected(), s.received(), s.balance())).toList();
        return List.of(new Table(c.l("partners"), cols(c, "partner:TEXT", "orders:INTEGER", "gross:MONEY", "commission:MONEY",
            "netExpected:MONEY", "received:MONEY", "balance:MONEY"), rows,
            List.of(c.l("total"), st.stream().mapToInt(PartnerAccounts.Statement::orders).sum(),
                sum(st.stream().map(PartnerAccounts.Statement::grossSales).toList()),
                sum(st.stream().map(PartnerAccounts.Statement::commission).toList()),
                sum(st.stream().map(PartnerAccounts.Statement::netExpected).toList()),
                sum(st.stream().map(PartnerAccounts.Statement::received).toList()),
                sum(st.stream().map(PartnerAccounts.Statement::balance).toList()))));
    }

    // ------------------------------------------------------------------ finance (FIN-02, FIN-03)

    /**
     * The financial dashboard. Revenue, cash flow and platform receivables are kept apart
     * (FIN-03): payouts are not sales, and stock enters the result through what was consumed,
     * never through purchases.
     */
    private List<Table> finance(Ctx c, List<String> notes) {
        List<BillRow> bills = bills(c);
        BigDecimal gross = sum(bills.stream().map(BillRow::gross).toList());
        BigDecimal discounts = sum(bills.stream().map(BillRow::discount).toList());
        BigDecimal net = gross.subtract(discounts);
        BigDecimal cost = sum(bills.stream().map(BillRow::cost).toList());
        int unknown = bills.stream().mapToInt(BillRow::unknownCostLines).sum();
        BigDecimal commissions = sum(bills.stream().map(BillRow::commission).toList());
        BigDecimal refunds = scalar("select coalesce(sum(amount), 0) from refund where restaurant_id = :rid and at >= :s and at < :e", c);
        BigDecimal physical = scalar("""
                select coalesce(sum(value), 0) from loss where restaurant_id = :rid and status = 'CONFIRMED'
                and decided_at >= :s and decided_at < :e""", c);
        BigDecimal financial = scalar("""
                select coalesce(sum(unpaid_loss), 0) from bill where restaurant_id = :rid and closed_at >= :s and closed_at < :e""", c);
        BigDecimal expenses = scalarDates("""
                select coalesce(sum(amount), 0) from expense where restaurant_id = :rid and voided_at is null
                and spent_on between :f and :t""", c);
        BigDecimal margin = net.subtract(cost);
        BigDecimal result = margin.subtract(refunds).subtract(commissions).subtract(physical).subtract(financial).subtract(expenses);

        List<List<Object>> indicators = new ArrayList<>(List.of(
            List.of(c.l("gross"), gross), List.of(c.l("discounts"), discounts), List.of(c.l("net"), net),
            List.of(c.l("refunds"), refunds), List.of(c.l("materialCost"), cost), List.of(c.l("margin"), margin),
            List.of(c.l("commissions"), commissions), List.of(c.l("physicalLossValue"), physical),
            List.of(c.l("financialLossValue"), financial), List.of(c.l("expensesTotal"), expenses),
            List.of(c.l("result"), Money.of(result))));
        notes.add("noteResult");
        if (unknown > 0) {
            notes.add("noteUnknownCost");
        }

        BigDecimal cashIn = scalar("""
                select coalesce(sum(amount), 0) from payment where restaurant_id = :rid and status = 'CONFIRMED'
                and method <> 'PLATFORM' and confirmed_at >= :s and confirmed_at < :e""", c);
        BigDecimal payouts = scalarDates("""
                select coalesce(sum(amount), 0) from partner_payout where restaurant_id = :rid and received_on between :f and :t""", c);
        BigDecimal purchases = scalarDates("""
                select coalesce(sum(total), 0) from purchase where restaurant_id = :rid and purchased_on between :f and :t""", c);
        BigDecimal receivable = sum(partners.statements(c.manager(), LocalDate.of(2000, 1, 1), c.period().to()).stream()
            .map(PartnerAccounts.Statement::outstandingToDate).toList());
        List<List<Object>> flow = List.of(
            List.of(c.l("cashIn"), cashIn), List.of(c.l("payoutsReceived"), payouts), List.of(c.l("refunds"), refunds.negate()),
            List.of(c.l("purchasesPaid"), purchases.negate()), List.of(c.l("expensesTotal"), expenses.negate()),
            List.of(c.l("netCashFlow"), Money.of(cashIn.add(payouts).subtract(refunds).subtract(purchases).subtract(expenses))),
            List.of(c.l("platformReceivable"), receivable));

        List<Table> tables = new ArrayList<>(List.of(
            new Table(c.l("indicators"), cols(c, "indicator:TEXT", "amount:MONEY"), indicators, null),
            new Table(c.l("cashFlow"), cols(c, "indicator:TEXT", "amount:MONEY"), flow, null)));
        if (unknown > 0) {
            // A count, not an amount: its own table keeps every column of one type.
            tables.add(new Table(c.l("unknownCostLines"), cols(c, "indicator:TEXT", "count:INTEGER"),
                List.of(List.of(c.l("unknownCostLines"), unknown)), null));
        }
        return tables;
    }

    // ------------------------------------------------------------------ helpers

    /** Request context: who, which period, which language. */
    private record Ctx(Actor manager, Period period, String lang) {
        UUID rid() { return manager.restaurantId(); }
        Timestamp s() { return Timestamp.from(period.start()); }
        Timestamp e() { return Timestamp.from(period.end()); }
        String l(String key) { return Labels.get(key, lang); }
        String v(String code) { return Labels.value(code, lang); }
    }

    /** Columns from "key:TYPE" specs, labelled in the report's language. */
    private static List<Column> cols(Ctx c, String... specs) {
        return Arrays.stream(specs).map(s -> {
            String[] p = s.split(":");
            return new Column(p[0], c.l(p[0]), Type.valueOf(p[1]));
        }).toList();
    }

    private BigDecimal scalar(String sql, Ctx c) {
        return Money.of(jdbc.sql(sql).param("rid", c.rid()).param("s", c.s()).param("e", c.e()).query(BigDecimal.class).single());
    }

    private BigDecimal scalarDates(String sql, Ctx c) {
        return Money.of(jdbc.sql(sql).param("rid", c.rid()).param("f", c.period().from()).param("t", c.period().to())
            .query(BigDecimal.class).single());
    }

    private static BigDecimal sum(Collection<BigDecimal> values) {
        return Money.of(values.stream().filter(Objects::nonNull).reduce(BigDecimal.ZERO, BigDecimal::add));
    }

    private static BigDecimal rate(BigDecimal part, BigDecimal whole) {
        if (part == null || whole == null || whole.signum() == 0) {
            return null;
        }
        return part.multiply(BigDecimal.valueOf(100)).divide(whole, 1, RoundingMode.HALF_UP);
    }

    /** "2026-12-04 14:30" in local time, or empty. */
    private static String local(Timestamp t) {
        return t == null ? "" : t.toInstant().atZone(Period.ZONE).toLocalDateTime().toString().replace('T', ' ').substring(0, 16);
    }
}
