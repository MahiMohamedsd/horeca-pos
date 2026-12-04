package com.horeca.pos.payment;

import com.horeca.pos.audit.AuditService;
import com.horeca.pos.common.ApiException;
import com.horeca.pos.common.Money;
import com.horeca.pos.identity.Actor;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.sql.Date;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * What each partner platform owes the restaurant (CDC section 15, PLT-02..05).
 *
 * <pre>
 *   gross sales     menu value of the bills coded with the partner
 *   commission      per bill, with the rule frozen on it (% of gross, or fixed per order)
 *   net expected    platform payments - commissions        (the partner collected the money)
 *   received        payouts recorded by the manager
 *   balance         net expected - received                 (still to receive)
 * </pre>
 * Payouts are reconciliations, never sales (FIN-03). Contract details (fees, refunds, sales
 * cashed at the restaurant) remain to confirm per partner (CDC point of vigilance).
 */
@Service
public class PartnerAccounts {

    static final ZoneId ZONE = ZoneId.of("Africa/Algiers");

    public record PayoutData(UUID partnerId, LocalDate receivedOn, BigDecimal amount, String reference,
                             LocalDate periodFrom, LocalDate periodTo, String note) {}

    public record Payout(UUID id, UUID partnerId, LocalDate receivedOn, BigDecimal amount, String reference,
                         LocalDate periodFrom, LocalDate periodTo, String note) {}

    public record Statement(UUID partnerId, String partner, String code, LocalDate from, LocalDate to, int orders,
                            BigDecimal grossSales, BigDecimal commission, BigDecimal platformPaid, BigDecimal netExpected,
                            BigDecimal received, BigDecimal balance, BigDecimal outstandingToDate) {}

    private final PaymentRepositories.Partners partners;
    private final JdbcClient jdbc;
    private final AuditService audit;

    public PartnerAccounts(PaymentRepositories.Partners partners, JdbcClient jdbc, AuditService audit) {
        this.partners = partners;
        this.jdbc = jdbc;
        this.audit = audit;
    }

    /** Records money received from a platform, possibly partial (PLT-03, PLT-04). */
    @Transactional
    public Payout recordPayout(Actor manager, PayoutData d) {
        Partner p = partners.findByIdAndRestaurantId(d.partnerId(), manager.restaurantId()).orElseThrow(ApiException::notFound);
        if (d.amount() == null || d.amount().signum() <= 0) {
            throw ApiException.invalid("The amount must be positive");
        }
        if (d.periodFrom() != null && d.periodTo() != null && d.periodTo().isBefore(d.periodFrom())) {
            throw ApiException.invalid("The period ends before it starts");
        }
        UUID id = UUID.randomUUID();
        LocalDate on = d.receivedOn() == null ? LocalDate.now(ZONE) : d.receivedOn();
        jdbc.sql("""
                insert into partner_payout (id, restaurant_id, partner_id, received_on, amount, reference, period_from,
                                            period_to, note, created_at, created_by)
                values (:id, :rid, :pid, :on, :amount, :ref, :pf, :pt, :note, :at, :by)""")
            .param("id", id).param("rid", manager.restaurantId()).param("pid", p.getId()).param("on", Date.valueOf(on))
            .param("amount", Money.of(d.amount())).param("ref", d.reference())
            .param("pf", d.periodFrom() == null ? null : Date.valueOf(d.periodFrom()))
            .param("pt", d.periodTo() == null ? null : Date.valueOf(d.periodTo()))
            .param("note", d.note()).param("at", Timestamp.from(Instant.now())).param("by", manager.userId())
            .update();
        audit.okWithDetails(manager.restaurantId(), "PARTNER_PAYOUT", "partner", p.getId(), d.note(),
            "amount=" + Money.of(d.amount()).toPlainString());
        return new Payout(id, p.getId(), on, Money.of(d.amount()), d.reference(), d.periodFrom(), d.periodTo(), d.note());
    }

    @Transactional(readOnly = true)
    public List<Payout> payouts(Actor manager, UUID partnerId) {
        return jdbc.sql("""
                select id, partner_id, received_on, amount, reference, period_from, period_to, note
                from partner_payout where restaurant_id = :rid and (cast(:pid as uuid) is null or partner_id = :pid)
                order by received_on desc, created_at desc""")
            .param("rid", manager.restaurantId()).param("pid", partnerId)
            .query((rs, n) -> new Payout(rs.getObject(1, UUID.class), rs.getObject(2, UUID.class), rs.getDate(3).toLocalDate(),
                rs.getBigDecimal(4), rs.getString(5), rs.getDate(6) == null ? null : rs.getDate(6).toLocalDate(),
                rs.getDate(7) == null ? null : rs.getDate(7).toLocalDate(), rs.getString(8)))
            .list();
    }

    /** Statement of every partner for a period (PLT-05); sales are dated by the bill's opening. */
    @Transactional(readOnly = true)
    public List<Statement> statements(Actor manager, LocalDate from, LocalDate to) {
        return partners.findByRestaurantIdOrderByNameAsc(manager.restaurantId()).stream()
            .map(p -> statement(p, from, to))
            .toList();
    }

    private Statement statement(Partner p, LocalDate from, LocalDate to) {
        Figures period = figures(p.getId(), from.atStartOfDay(ZONE).toInstant(), to.plusDays(1).atStartOfDay(ZONE).toInstant());
        BigDecimal received = sumPayouts(p.getId(), from, to);
        Figures toDate = figures(p.getId(), Instant.EPOCH, to.plusDays(1).atStartOfDay(ZONE).toInstant());
        BigDecimal receivedToDate = sumPayouts(p.getId(), LocalDate.of(2000, 1, 1), to);
        BigDecimal netExpected = period.platformPaid().subtract(period.commission());
        return new Statement(p.getId(), p.getName(), p.getCode(), from, to, period.orders(), period.gross(), period.commission(),
            period.platformPaid(), Money.of(netExpected), received, Money.of(netExpected.subtract(received)),
            Money.of(toDate.platformPaid().subtract(toDate.commission()).subtract(receivedToDate)));
    }

    private record Figures(int orders, BigDecimal gross, BigDecimal commission, BigDecimal platformPaid) {}

    private Figures figures(UUID partnerId, Instant start, Instant end) {
        record Row(BigDecimal gross, String kind, BigDecimal value, BigDecimal platformPaid) {}
        List<Row> rows = jdbc.sql("""
                select coalesce((select sum((l.quantity - l.cancelled_qty) * l.unit_price) from order_line l where l.bill_id = b.id), 0),
                       b.commission_kind, b.commission_value,
                       coalesce((select sum(p.amount) from payment p where p.bill_id = b.id and p.method = 'PLATFORM'
                                 and p.status = 'CONFIRMED'), 0)
                from bill b where b.partner_id = :pid and b.opened_at >= :start and b.opened_at < :end""")
            .param("pid", partnerId).param("start", Timestamp.from(start)).param("end", Timestamp.from(end))
            .query((rs, n) -> new Row(rs.getBigDecimal(1), rs.getString(2), rs.getBigDecimal(3), rs.getBigDecimal(4)))
            .list();
        BigDecimal gross = BigDecimal.ZERO, commission = BigDecimal.ZERO, paid = BigDecimal.ZERO;
        for (Row r : rows) {
            gross = gross.add(r.gross());
            paid = paid.add(r.platformPaid());
            if (r.value() != null) {
                commission = commission.add("PERCENT".equals(r.kind())
                    ? r.gross().multiply(r.value()).divide(BigDecimal.valueOf(100), 2, RoundingMode.HALF_UP)
                    : r.value());
            }
        }
        return new Figures(rows.size(), Money.of(gross), Money.of(commission), Money.of(paid));
    }

    private BigDecimal sumPayouts(UUID partnerId, LocalDate from, LocalDate to) {
        return Money.of(jdbc.sql("select coalesce(sum(amount), 0) from partner_payout where partner_id = :pid and received_on between :f and :t")
            .param("pid", partnerId).param("f", Date.valueOf(from)).param("t", Date.valueOf(to))
            .query(BigDecimal.class).single());
    }
}
