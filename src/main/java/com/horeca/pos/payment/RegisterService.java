package com.horeca.pos.payment;

import com.horeca.pos.audit.AuditService;
import com.horeca.pos.common.ApiException;
import com.horeca.pos.common.ErrorCode;
import com.horeca.pos.identity.Actor;
import com.horeca.pos.identity.ManagerApproval;
import com.horeca.pos.identity.Permission;
import java.math.BigDecimal;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.*;
import java.util.stream.Collectors;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/**
 * The cash register (CDC section 11): sessions, the drawer counted by denomination, change,
 * cash in and out, closing and the session report.
 *
 * <p>The drawer's theoretical content is updated with every note received and given back
 * (CAI-05), so at closing each denomination's counted quantity can be compared with what should
 * be there (CAI-06). Cashiers never type a global amount received: they enter the notes (CAI-02),
 * and the change to give is computed, never edited (CAI-03).
 */
@Service
public class RegisterService {

    /** Result of a cash receipt: what was received and exactly which pieces to give back. */
    public record CashResult(BigDecimal received, BigDecimal change, Map<BigDecimal, Integer> given,
                             BigDecimal changeShortfall, UUID approvedBy) {}

    public record MethodTotal(Payment.Method method, BigDecimal amount, int count) {}

    public record DenominationLine(String value, int opening, int expected, Integer counted, Integer difference) {}

    /** Opening/closing report of one session (CAI-07). */
    public record Report(UUID sessionId, String cashier, RegisterSession.Status status, Instant openedAt, Instant closedAt,
                         BigDecimal openingTotal, List<MethodTotal> payments, BigDecimal cashIn, BigDecimal cashOut,
                         BigDecimal refunds, BigDecimal expectedTotal, BigDecimal countedTotal, BigDecimal difference,
                         List<DenominationLine> denominations) {}

    private final PaymentRepositories.Registers registers;
    private final PaymentRepositories.Payments payments;
    private final JdbcClient jdbc;
    private final ManagerApproval approval;
    private final AuditService audit;

    public RegisterService(PaymentRepositories.Registers registers, PaymentRepositories.Payments payments, JdbcClient jdbc,
                           ManagerApproval approval, AuditService audit) {
        this.registers = registers;
        this.payments = payments;
        this.jdbc = jdbc;
        this.approval = approval;
        this.audit = audit;
    }

    // ------------------------------------------------------------------ session life cycle

    /** Opens the till with a count of each denomination (CAI-01). */
    @Transactional
    public RegisterSession open(Actor cashier, Map<String, Integer> counts) {
        SortedMap<BigDecimal, Integer> opening = Denominations.parse(counts);
        registers.findByRestaurantIdAndStatus(cashier.restaurantId(), RegisterSession.Status.OPEN).ifPresent(s -> {
            throw ApiException.conflict("The cash register is already open");
        });
        RegisterSession session = RegisterSession.open(cashier.restaurantId(), cashier.userId(), Denominations.total(opening));
        try {
            registers.saveAndFlush(session);
        } catch (DataIntegrityViolationException concurrentOpen) {
            // The partial unique index refused a second open session created at the same moment.
            throw ApiException.conflict("The cash register is already open");
        }
        writeCounts(session.getId(), "OPENING", opening);
        writeCounts(session.getId(), "DRAWER", opening);
        audit.okWithDetails(cashier.restaurantId(), "REGISTER_OPEN", "register", session.getId(), null,
            "opening=" + session.getOpeningTotal().toPlainString());
        return session;
    }

    @Transactional(readOnly = true)
    public Optional<RegisterSession> current(Actor staff) {
        return registers.findByRestaurantIdAndStatus(staff.restaurantId(), RegisterSession.Status.OPEN);
    }

    /**
     * The open session, locked, provided {@code cashier} is the one who opened it: the till is
     * used in turns, and each cashier answers for their own drawer.
     */
    @Transactional(propagation = Propagation.MANDATORY)
    public RegisterSession requireOwnOpen(Actor cashier) {
        RegisterSession s = registers.lockOpen(cashier.restaurantId())
            .orElseThrow(() -> ApiException.conflict("Open the cash register first"));
        if (!s.getCashierId().equals(cashier.userId())) {
            throw ApiException.conflict("The cash register is open by another cashier");
        }
        return s;
    }

    /**
     * Closes the session after a recount of every denomination (CAI-06). The session's cashier
     * or a manager may close it; the gap is recorded, never adjusted.
     */
    @Transactional
    public RegisterSession close(Actor actor, Map<String, Integer> counts, String note) {
        RegisterSession s = registers.lockOpen(actor.restaurantId())
            .orElseThrow(() -> ApiException.conflict("The cash register is not open"));
        if (!s.getCashierId().equals(actor.userId()) && !actor.can(Permission.BACK_OFFICE)) {
            throw new ApiException(ErrorCode.ACCESS_DENIED, "Only the session's cashier or a manager can close it");
        }
        SortedMap<BigDecimal, Integer> counted = Denominations.parse(counts);
        writeCounts(s.getId(), "CLOSING", counted);
        s.close(Denominations.total(drawer(s.getId())), Denominations.total(counted), note);
        audit.okWithDetails(actor.restaurantId(), "REGISTER_CLOSE", "register", s.getId(), note,
            "expected=" + s.getExpectedTotal().toPlainString() + " counted=" + s.getCountedTotal().toPlainString()
                + " difference=" + s.getDifference().toPlainString());
        return s;
    }

    // ------------------------------------------------------------------ cash flows

    /**
     * Takes the customer's notes for {@code amount} and computes the change (CAI-02, CAI-03).
     *
     * <p>When the drawer cannot give the exact change, the operation is refused with
     * CHANGE_UNAVAILABLE unless a manager approves; the drawer then gives the closest amount
     * below, and the shortfall is recorded with the approving manager (CAI-04).
     */
    @Transactional(propagation = Propagation.MANDATORY)
    public CashResult receive(RegisterSession s, Actor cashier, BigDecimal amount, Map<String, Integer> receivedRaw,
                              ManagerApproval.Credentials managerApproval, UUID paymentId) {
        SortedMap<BigDecimal, Integer> received = Denominations.parse(receivedRaw);
        BigDecimal receivedTotal = Denominations.total(received);
        if (receivedTotal.compareTo(amount) < 0) {
            throw ApiException.invalid("Missing " + amount.subtract(receivedTotal).toPlainString() + " to cover the payment");
        }
        BigDecimal change = receivedTotal.subtract(amount);
        Map<BigDecimal, Integer> available = Denominations.combine(drawer(s.getId()), received, 1);
        Map<BigDecimal, Integer> given = Denominations.exact(change, available).orElse(null);
        UUID approvedBy = null;
        BigDecimal shortfall = BigDecimal.ZERO.setScale(2);
        if (given == null) {
            if (managerApproval == null) {
                throw new ApiException(ErrorCode.CHANGE_UNAVAILABLE, "The drawer cannot give " + change.toPlainString() + " exactly",
                    Map.of("change", change, "drawer", Denominations.format(available)));
            }
            approvedBy = approval.verify(cashier.restaurantId(), managerApproval, "CHANGE_OVERRIDE");
            given = Denominations.closestBelow(change, available);
            shortfall = change.subtract(Denominations.total(given));
            audit.okWithDetails(cashier.restaurantId(), "CHANGE_OVERRIDE", "payment", paymentId, null,
                "change=" + change.toPlainString() + " given=" + Denominations.total(given).toPlainString()
                    + " approvedBy=" + approvedBy);
        }
        setDrawer(s.getId(), Denominations.combine(available, given, -1));
        // Net cash entering the drawer: the payment, plus the change the customer agreed not to get.
        movement(s.getId(), "SALE", amount.add(shortfall), received, given,
            paymentId, null, shortfall.signum() > 0 ? "change short by " + shortfall.toPlainString() : null,
            approvedBy, cashier.userId());
        return new CashResult(receivedTotal, change, given, shortfall, approvedBy);
    }

    /** Pays out {@code amount} from the drawer in exact pieces (refunds, cash out). */
    @Transactional(propagation = Propagation.MANDATORY)
    public Map<BigDecimal, Integer> payOut(RegisterSession s, Actor cashier, BigDecimal amount, String kind,
                                           UUID refundId, String reason) {
        Map<BigDecimal, Integer> drawer = drawer(s.getId());
        Map<BigDecimal, Integer> given = Denominations.exact(amount, drawer).orElseThrow(() ->
            new ApiException(ErrorCode.CHANGE_UNAVAILABLE, "The drawer cannot pay " + amount.toPlainString() + " exactly",
                Map.of("drawer", Denominations.format(drawer))));
        setDrawer(s.getId(), Denominations.combine(drawer, given, -1));
        movement(s.getId(), kind, amount.negate(), Map.of(), given, null, refundId, reason, null, cashier.userId());
        return given;
    }

    /** Cash added to or taken from the drawer outside sales, note by note (CAI-05). */
    @Transactional
    public Map<BigDecimal, Integer> adjust(Actor cashier, boolean in, Map<String, Integer> counts, String reason) {
        if (reason == null || reason.isBlank()) {
            throw ApiException.invalid("A reason is required");
        }
        RegisterSession s = requireOwnOpen(cashier);
        SortedMap<BigDecimal, Integer> pieces = Denominations.parse(counts);
        BigDecimal total = Denominations.total(pieces);
        if (total.signum() == 0) {
            throw ApiException.invalid("Enter the notes and coins");
        }
        Map<BigDecimal, Integer> drawer = drawer(s.getId());
        Map<BigDecimal, Integer> after = Denominations.combine(drawer, pieces, in ? 1 : -1);
        if (after.values().stream().anyMatch(q -> q < 0)) {
            throw ApiException.conflict("The drawer does not hold these notes and coins");
        }
        setDrawer(s.getId(), after);
        movement(s.getId(), in ? "CASH_IN" : "CASH_OUT", in ? total : total.negate(), in ? pieces : Map.of(),
            in ? Map.of() : pieces, null, null, reason.strip(), null, cashier.userId());
        audit.okWithDetails(cashier.restaurantId(), in ? "CASH_IN" : "CASH_OUT", "register", s.getId(), reason,
            "amount=" + total.toPlainString());
        return after;
    }

    // ------------------------------------------------------------------ reading

    /** What the drawer should hold now, by denomination. */
    @Transactional(readOnly = true)
    public Map<BigDecimal, Integer> drawer(UUID sessionId) {
        return counts(sessionId, "DRAWER");
    }

    /** Session report (CAI-07): opening, flows by method, cash in/out, expected, counted and gaps. */
    @Transactional(readOnly = true)
    public Report report(Actor actor, UUID sessionId) {
        RegisterSession s = registers.findByIdAndRestaurantId(sessionId, actor.restaurantId()).orElseThrow(ApiException::notFound);
        Map<Payment.Method, List<Payment>> byMethod = payments.findByRegisterId(s.getId()).stream()
            .filter(p -> p.getStatus() == Payment.Status.CONFIRMED)
            .collect(Collectors.groupingBy(Payment::getMethod));
        List<MethodTotal> totals = Arrays.stream(Payment.Method.values())
            .map(m -> new MethodTotal(m, sum(byMethod.getOrDefault(m, List.of()).stream().map(Payment::getAmount).toList()),
                byMethod.getOrDefault(m, List.of()).size()))
            .toList();

        Map<String, BigDecimal> flows = new HashMap<>();
        jdbc.sql("select kind, coalesce(sum(amount), 0) from cash_movement where session_id = :sid group by kind")
            .param("sid", s.getId())
            .query((rs, n) -> Map.entry(rs.getString(1), rs.getBigDecimal(2)))
            .list().forEach(e -> flows.put(e.getKey(), e.getValue()));

        Map<BigDecimal, Integer> opening = counts(s.getId(), "OPENING");
        Map<BigDecimal, Integer> expected = drawer(s.getId());
        Map<BigDecimal, Integer> closing = s.getStatus() == RegisterSession.Status.CLOSED ? counts(s.getId(), "CLOSING") : null;
        List<DenominationLine> lines = Denominations.DZD.stream().map(v -> {
            int exp = expected.getOrDefault(v, 0);
            Integer counted = closing == null ? null : closing.getOrDefault(v, 0);
            return new DenominationLine(v.stripTrailingZeros().toPlainString(), opening.getOrDefault(v, 0), exp,
                counted, counted == null ? null : counted - exp);
        }).toList();

        String cashier = jdbc.sql("select username from app_user where id = :id").param("id", s.getCashierId())
            .query(String.class).single();
        return new Report(s.getId(), cashier, s.getStatus(), s.getOpenedAt(), s.getClosedAt(), s.getOpeningTotal(), totals,
            flows.getOrDefault("CASH_IN", BigDecimal.ZERO).setScale(2),
            flows.getOrDefault("CASH_OUT", BigDecimal.ZERO).negate().setScale(2),
            flows.getOrDefault("REFUND", BigDecimal.ZERO).negate().setScale(2),
            Denominations.total(expected), s.getCountedTotal(), s.getDifference(), lines);
    }

    @Transactional(readOnly = true)
    public List<RegisterSession> history(Actor actor) {
        return registers.findByRestaurantIdOrderByOpenedAtDesc(actor.restaurantId());
    }

    // ------------------------------------------------------------------ storage helpers

    private Map<BigDecimal, Integer> counts(UUID sessionId, String kind) {
        Map<BigDecimal, Integer> out = new TreeMap<>(Comparator.reverseOrder());
        jdbc.sql("select value, quantity from register_denomination where session_id = :sid and kind = :kind")
            .param("sid", sessionId).param("kind", kind)
            .query((rs, n) -> Map.entry(rs.getBigDecimal(1).setScale(2), rs.getInt(2)))
            .list().forEach(e -> out.put(e.getKey(), e.getValue()));
        return out;
    }

    private void writeCounts(UUID sessionId, String kind, Map<BigDecimal, Integer> counts) {
        jdbc.sql("delete from register_denomination where session_id = :sid and kind = :kind")
            .param("sid", sessionId).param("kind", kind).update();
        counts.forEach((value, qty) -> {
            if (qty > 0) {
                jdbc.sql("insert into register_denomination (session_id, value, kind, quantity) values (:sid, :v, :kind, :q)")
                    .param("sid", sessionId).param("v", value).param("kind", kind).param("q", qty).update();
            }
        });
    }

    private void setDrawer(UUID sessionId, Map<BigDecimal, Integer> drawer) {
        if (drawer.values().stream().anyMatch(q -> q < 0)) {
            throw new IllegalStateException("Drawer would hold a negative quantity");
        }
        writeCounts(sessionId, "DRAWER", drawer);
    }

    @SuppressWarnings("java:S107")
    private void movement(UUID sessionId, String kind, BigDecimal amount, Map<BigDecimal, Integer> received,
                          Map<BigDecimal, Integer> given, UUID paymentId, UUID refundId, String reason, UUID approvedBy,
                          UUID actorId) {
        jdbc.sql("""
                insert into cash_movement (session_id, kind, amount, received, given, payment_id, refund_id, reason,
                                           approved_by, at, actor_id)
                values (:sid, :kind, :amount, cast(:received as jsonb), cast(:given as jsonb), :pid, :rid, :reason,
                        :approved, :at, :actor)""")
            .param("sid", sessionId).param("kind", kind).param("amount", amount)
            .param("received", json(received)).param("given", json(given))
            .param("pid", paymentId).param("rid", refundId).param("reason", reason).param("approved", approvedBy)
            .param("at", Timestamp.from(Instant.now())).param("actor", actorId)
            .update();
    }

    /** {"2000":1,"500":2}; keys are digits only, so no escaping is needed. */
    private static String json(Map<BigDecimal, Integer> counts) {
        return Denominations.format(counts).entrySet().stream()
            .map(e -> "\"" + e.getKey() + "\":" + e.getValue())
            .collect(Collectors.joining(",", "{", "}"));
    }

    private static BigDecimal sum(List<BigDecimal> amounts) {
        return amounts.stream().reduce(BigDecimal.ZERO, BigDecimal::add).setScale(2);
    }
}
