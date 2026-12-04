package com.horeca.pos.finance;

import com.horeca.pos.audit.AuditService;
import com.horeca.pos.common.ApiException;
import com.horeca.pos.common.Money;
import com.horeca.pos.identity.Actor;
import java.math.BigDecimal;
import java.sql.Date;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Records, lists and voids expenses. */
@Service
public class ExpenseService {

    public enum Category { SALARY, RENT, ENERGY, PACKAGING, MAINTENANCE, OTHER }

    public enum Kind { FIXED, VARIABLE }

    public record ExpenseData(LocalDate spentOn, Category category, Kind kind, BigDecimal amount, String description,
                              String reference) {}

    public record Expense(UUID id, LocalDate spentOn, Category category, Kind kind, BigDecimal amount, String description,
                          String reference, Instant createdAt, Instant voidedAt, String voidReason) {}

    private final JdbcClient jdbc;
    private final AuditService audit;

    public ExpenseService(JdbcClient jdbc, AuditService audit) {
        this.jdbc = jdbc;
        this.audit = audit;
    }

    @Transactional
    public Expense record(Actor manager, ExpenseData d) {
        if (d.category() == null || d.kind() == null || d.amount() == null || d.amount().signum() <= 0
                || d.description() == null || d.description().isBlank()) {
            throw ApiException.invalid("Category, kind, a positive amount and a description are required");
        }
        UUID id = UUID.randomUUID();
        LocalDate on = d.spentOn() == null ? LocalDate.now() : d.spentOn();
        jdbc.sql("""
                insert into expense (id, restaurant_id, spent_on, category, kind, amount, description, reference, created_at, created_by)
                values (:id, :rid, :on, :cat, :kind, :amount, :desc, :ref, :at, :by)""")
            .param("id", id).param("rid", manager.restaurantId()).param("on", Date.valueOf(on))
            .param("cat", d.category().name()).param("kind", d.kind().name()).param("amount", Money.of(d.amount()))
            .param("desc", d.description().strip()).param("ref", d.reference())
            .param("at", Timestamp.from(Instant.now())).param("by", manager.userId())
            .update();
        audit.okWithDetails(manager.restaurantId(), "EXPENSE", "expense", id, null,
            d.category() + " " + Money.of(d.amount()).toPlainString());
        return get(manager, id);
    }

    /** Voids a recorded expense; it stays visible with its reason but no longer counts. */
    @Transactional
    public Expense voidExpense(Actor manager, UUID id, String reason) {
        if (reason == null || reason.isBlank()) {
            throw ApiException.invalid("A reason is required");
        }
        int updated = jdbc.sql("""
                update expense set voided_at = :at, voided_by = :by, void_reason = :reason
                where id = :id and restaurant_id = :rid and voided_at is null""")
            .param("at", Timestamp.from(Instant.now())).param("by", manager.userId()).param("reason", reason.strip())
            .param("id", id).param("rid", manager.restaurantId())
            .update();
        if (updated == 0) {
            get(manager, id); // 404 when unknown
            throw ApiException.conflict("This expense is already voided");
        }
        audit.ok(manager.restaurantId(), "EXPENSE_VOID", "expense", id, reason.strip());
        return get(manager, id);
    }

    @Transactional(readOnly = true)
    public List<Expense> list(Actor manager, LocalDate from, LocalDate to) {
        return jdbc.sql("""
                select id, spent_on, category, kind, amount, description, reference, created_at, voided_at, void_reason
                from expense where restaurant_id = :rid and spent_on between :f and :t
                order by spent_on desc, created_at desc""")
            .param("rid", manager.restaurantId()).param("f", Date.valueOf(from)).param("t", Date.valueOf(to))
            .query((rs, n) -> map(rs)).list();
    }

    private Expense get(Actor manager, UUID id) {
        return jdbc.sql("""
                select id, spent_on, category, kind, amount, description, reference, created_at, voided_at, void_reason
                from expense where id = :id and restaurant_id = :rid""")
            .param("id", id).param("rid", manager.restaurantId())
            .query((rs, n) -> map(rs)).optional().orElseThrow(ApiException::notFound);
    }

    private static Expense map(java.sql.ResultSet rs) throws java.sql.SQLException {
        return new Expense(rs.getObject(1, UUID.class), rs.getDate(2).toLocalDate(), Category.valueOf(rs.getString(3)),
            Kind.valueOf(rs.getString(4)), rs.getBigDecimal(5), rs.getString(6), rs.getString(7),
            rs.getTimestamp(8).toInstant(), rs.getTimestamp(9) == null ? null : rs.getTimestamp(9).toInstant(), rs.getString(10));
    }
}
