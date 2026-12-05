package com.horeca.pos.platform;

import com.horeca.pos.audit.AuditService;
import com.horeca.pos.common.ApiException;
import com.horeca.pos.identity.Actor;
import com.horeca.pos.identity.AppUser;
import com.horeca.pos.identity.AppUserRepository;
import com.horeca.pos.identity.Role;
import java.math.BigDecimal;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Collectors;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * What the Super Admin console shows beyond the restaurant list: the global dashboard
 * (SUP-04), the restaurant sheet (SUP-03), the licence dashboard (SUP-16), support incidents
 * (SUP-05) and Evolvit IT's own accounts (SUP-06).
 *
 * <p>Evolvit IT sees no restaurant finances (DEC-04): activity is counted in orders, never in
 * amounts, and a failed payment shows its reason but not its amount.
 */
@Service
public class PlatformConsole {

    private static final ZoneId ALGIERS = ZoneId.of("Africa/Algiers");

    public record Dashboard(long restaurants, long active, long suspended, long pendingActivation,
                            long newLast30Days, Map<String, Long> licences, long licencesEndingIn30Days,
                            long ordersLast7Days, long activeRestaurantsLast7Days, long incidentsLast7Days) {}

    public record UserLine(UUID id, String username, String fullName, Role role, boolean active,
                           Instant lastLoginAt, Instant createdAt) {}

    public record CodeLine(String reference, String status, Instant createdAt, Instant expiresAt, Instant usedAt) {}

    public record Sheet(UUID id, String name, String address, String phone, String status, Instant createdAt,
                        LicenceLine licence, List<UserLine> users, long activeUsers, Instant lastActivity,
                        Instant printBridgeLastSeen, long openIncidents, List<CodeLine> codes) {}

    public record LicenceLine(UUID restaurantId, String restaurantName, String reference, String status, String kind,
                              BigDecimal price, Instant createdAt, Instant activatedAt, LocalDate validUntil) {}

    public record Incident(String type, UUID restaurantId, String restaurantName, Instant at, String what,
                           String status, String detail) {}

    private final JdbcClient jdbc;
    private final AppUserRepository users;
    private final PasswordEncoder encoder;
    private final AuditService audit;

    public PlatformConsole(JdbcClient jdbc, AppUserRepository users, PasswordEncoder encoder, AuditService audit) {
        this.jdbc = jdbc;
        this.users = users;
        this.encoder = encoder;
        this.audit = audit;
    }

    // ------------------------------------------------------------------ dashboard (SUP-04)

    @Transactional(readOnly = true)
    public Dashboard dashboard() {
        Timestamp d30 = Timestamp.from(Instant.now().minus(30, ChronoUnit.DAYS));
        Timestamp d7 = Timestamp.from(Instant.now().minus(7, ChronoUnit.DAYS));
        LocalDate today = LocalDate.now(ALGIERS);
        Map<String, Long> byStatus = jdbc.sql("select status, count(*) from restaurant group by status")
            .query((rs, n) -> Map.entry(rs.getString(1), rs.getLong(2))).list().stream()
            .collect(Collectors.toMap(Map.Entry::getKey, Map.Entry::getValue));
        Map<String, Long> licences = jdbc.sql("select status, valid_until from licence")
            .query((rs, n) -> licenceStatus(rs.getString(1), rs.getObject(2, LocalDate.class), today)).list().stream()
            .collect(Collectors.groupingBy(s -> s, java.util.TreeMap::new, Collectors.counting()));
        return new Dashboard(
            byStatus.values().stream().mapToLong(Long::longValue).sum(),
            byStatus.getOrDefault("ACTIVE", 0L),
            byStatus.getOrDefault("SUSPENDED", 0L),
            byStatus.getOrDefault("PENDING_ACTIVATION", 0L),
            count("select count(*) from restaurant where created_at >= ?", d30),
            licences,
            jdbc.sql("select count(*) from licence where status = 'ACTIVE' and valid_until between ? and ?")
                .params(today, today.plusDays(30)).query(Long.class).single(),
            count("select count(*) from customer_order where submitted_at >= ?", d7),
            count("select count(distinct restaurant_id) from customer_order where submitted_at >= ?", d7),
            count("select count(*) from print_job where status in ('ERROR', 'UNKNOWN') and created_at >= ?", d7));
    }

    // ------------------------------------------------------------------ restaurant sheet (SUP-03)

    /** The sheet of one restaurant. Opening it is a sensitive consultation and is journaled (SUP-06). */
    @Transactional
    public Sheet sheet(UUID restaurantId) {
        LocalDate today = LocalDate.now(ALGIERS);
        var head = jdbc.sql("select name, address, phone, status, created_at from restaurant where id = ?")
            .param(restaurantId)
            .query((rs, n) -> new Object[] {rs.getString(1), rs.getString(2), rs.getString(3), rs.getString(4),
                rs.getTimestamp(5).toInstant()})
            .optional().orElseThrow(ApiException::notFound);
        List<UserLine> people = jdbc.sql("""
                select id, username, full_name, role, active, last_login_at, created_at from app_user
                where restaurant_id = ? order by active desc, role, username""")
            .param(restaurantId)
            .query((rs, n) -> new UserLine(rs.getObject(1, UUID.class), rs.getString(2), rs.getString(3),
                Role.valueOf(rs.getString(4)), rs.getBoolean(5), instant(rs.getTimestamp(6)), instant(rs.getTimestamp(7))))
            .list();
        Instant lastActivity = jdbc.sql("""
                select greatest(
                    (select max(submitted_at) from customer_order where restaurant_id = :r),
                    (select max(last_login_at) from app_user where restaurant_id = :r),
                    (select max(at) from audit_event where restaurant_id = :r and outcome = 'OK'))""")
            .param("r", restaurantId).query((rs, n) -> instant(rs.getTimestamp(1))).single();
        Instant bridge = jdbc.sql("select last_seen_at from print_bridge where restaurant_id = ?").param(restaurantId)
            .query((rs, n) -> instant(rs.getTimestamp(1))).optional().orElse(null);
        long incidents = jdbc.sql("select count(*) from print_job where restaurant_id = ? and status in ('ERROR', 'UNKNOWN')")
            .param(restaurantId).query(Long.class).single();
        List<CodeLine> codes = jdbc.sql("""
                select id, status, created_at, expires_at, used_at from activation_code
                where restaurant_id = ? order by created_at desc""")
            .param(restaurantId)
            .query((rs, n) -> new CodeLine(mask(rs.getObject(1, UUID.class)), rs.getString(2), instant(rs.getTimestamp(3)),
                instant(rs.getTimestamp(4)), instant(rs.getTimestamp(5))))
            .list();
        audit.ok(restaurantId, "PLATFORM_SHEET_VIEW", "restaurant", restaurantId, null);
        return new Sheet(restaurantId, (String) head[0], (String) head[1], (String) head[2], (String) head[3], (Instant) head[4],
            licenceOf(restaurantId, today), people, people.stream().filter(UserLine::active).count(), lastActivity,
            bridge, incidents, codes);
    }

    // ------------------------------------------------------------------ licence dashboard (SUP-16)

    /** Every licence, newest first. {@code status} filters on the shown status, {@code q} on the restaurant name. */
    @Transactional(readOnly = true)
    public List<LicenceLine> licences(String status, String q) {
        LocalDate today = LocalDate.now(ALGIERS);
        String like = q == null || q.isBlank() ? "%" : "%" + q.trim().toLowerCase(Locale.ROOT) + "%";
        return jdbc.sql("""
                select l.restaurant_id, r.name, l.id, l.status, l.kind, l.price, l.created_at, l.activated_at, l.valid_until
                from licence l join restaurant r on r.id = l.restaurant_id
                where lower(r.name) like ? order by l.created_at desc""")
            .param(like)
            .query((rs, n) -> new LicenceLine(rs.getObject(1, UUID.class), rs.getString(2), mask(rs.getObject(3, UUID.class)),
                licenceStatus(rs.getString(4), rs.getObject(9, LocalDate.class), today), rs.getString(5), rs.getBigDecimal(6),
                instant(rs.getTimestamp(7)), instant(rs.getTimestamp(8)), rs.getObject(9, LocalDate.class)))
            .list().stream()
            .filter(l -> status == null || status.isBlank() || l.status().equalsIgnoreCase(status))
            .toList();
    }

    // ------------------------------------------------------------------ support incidents (SUP-05)

    /**
     * Failed or uncertain tickets and failed online payments, newest first, optionally for one
     * restaurant and between two days (Algiers time, both included). At most 500 lines.
     */
    @Transactional
    public List<Incident> incidents(UUID restaurantId, LocalDate from, LocalDate to) {
        Timestamp start = Timestamp.from((from == null ? LocalDate.now(ALGIERS).minusDays(30) : from).atStartOfDay(ALGIERS).toInstant());
        Timestamp end = Timestamp.from((to == null ? LocalDate.now(ALGIERS) : to).plusDays(1).atStartOfDay(ALGIERS).toInstant());
        String scope = restaurantId == null ? "" : " and x.restaurant_id = :rid";
        var sql = jdbc.sql("""
                select * from (
                    select 'PRINT' as type, j.restaurant_id, j.created_at as at,
                           j.kind || coalesce(' / ' || p.name, '') as what, j.status, j.error as detail
                    from print_job j left join printer p on p.id = j.printer_id
                    where j.status in ('ERROR', 'UNKNOWN')
                    union all
                    select 'PAYMENT', y.restaurant_id, y.created_at, y.method, y.status, y.failed_reason
                    from payment y where y.status = 'FAILED'
                ) x join restaurant r on r.id = x.restaurant_id
                where x.at >= :s and x.at < :e""" + scope + " order by x.at desc limit 500")
            .param("s", start).param("e", end);
        if (restaurantId != null) {
            sql = sql.param("rid", restaurantId);
        }
        List<Incident> list = sql.query((rs, n) -> new Incident(rs.getString("type"), rs.getObject("restaurant_id", UUID.class),
            rs.getString("name"), instant(rs.getTimestamp("at")), rs.getString("what"), rs.getString("status"),
            rs.getString("detail"))).list();
        audit.okWithDetails(restaurantId, "PLATFORM_INCIDENTS_VIEW", "incident", null, null,
            "from=" + start.toInstant() + ", to=" + end.toInstant());
        return list;
    }

    // ------------------------------------------------------------------ Evolvit IT accounts (SUP-06)

    @Transactional(readOnly = true)
    public List<UserLine> staff() {
        return jdbc.sql("""
                select id, username, full_name, role, active, last_login_at, created_at from app_user
                where restaurant_id is null order by active desc, role, username""")
            .query((rs, n) -> new UserLine(rs.getObject(1, UUID.class), rs.getString(2), rs.getString(3),
                Role.valueOf(rs.getString(4)), rs.getBoolean(5), instant(rs.getTimestamp(6)), instant(rs.getTimestamp(7))))
            .list();
    }

    /** Creates an Evolvit IT account: a Super Admin, or a read-only support agent. */
    @Transactional
    public UserLine createStaff(String rawUsername, String fullName, String password, Role role) {
        if (!role.isPlatform()) {
            throw ApiException.invalid("Only SUPER_ADMIN or PLATFORM_SUPPORT");
        }
        String username = rawUsername.trim().toLowerCase(Locale.ROOT);
        if (users.existsByUsername(username)) {
            throw ApiException.conflict("Username already taken");
        }
        AppUser u = users.save(new AppUser(null, username, fullName.trim(), encoder.encode(password), role));
        audit.okWithDetails(null, "PLATFORM_USER_CREATE", "user", u.getId(), null, username + " " + role);
        return line(u);
    }

    /** Turns an Evolvit IT account on or off. Nobody can switch off their own account. */
    @Transactional
    public UserLine setStaffActive(Actor admin, UUID userId, boolean active, String reason) {
        AppUser u = users.findById(userId).filter(x -> x.getRestaurantId() == null).orElseThrow(ApiException::notFound);
        if (!active && u.getId().equals(admin.userId())) {
            throw ApiException.conflict("You can't deactivate your own account");
        }
        u.setActive(active);
        audit.ok(null, active ? "PLATFORM_USER_ACTIVATE" : "PLATFORM_USER_DEACTIVATE", "user", u.getId(), reason);
        return line(u);
    }

    // ------------------------------------------------------------------ helpers

    private LicenceLine licenceOf(UUID restaurantId, LocalDate today) {
        return jdbc.sql("""
                select l.restaurant_id, r.name, l.id, l.status, l.kind, l.price, l.created_at, l.activated_at, l.valid_until
                from licence l join restaurant r on r.id = l.restaurant_id where l.restaurant_id = ?""")
            .param(restaurantId)
            .query((rs, n) -> new LicenceLine(rs.getObject(1, UUID.class), rs.getString(2), mask(rs.getObject(3, UUID.class)),
                licenceStatus(rs.getString(4), rs.getObject(9, LocalDate.class), today), rs.getString(5), rs.getBigDecimal(6),
                instant(rs.getTimestamp(7)), instant(rs.getTimestamp(8)), rs.getObject(9, LocalDate.class)))
            .optional().orElse(null);
    }

    /**
     * The status shown to Evolvit IT: PENDING (never activated), ACTIVE, SUSPENDED, or EXPIRED
     * when an active licence is past its last valid day.
     */
    static String licenceStatus(String stored, LocalDate validUntil, LocalDate today) {
        if ("NOT_ACTIVATED".equals(stored)) {
            return "PENDING";
        }
        if ("ACTIVE".equals(stored) && validUntil != null && today.isAfter(validUntil)) {
            return "EXPIRED";
        }
        return stored;
    }

    /** A reference that identifies a record in support calls without revealing it: "••••-3F2A". */
    static String mask(UUID id) {
        String hex = id.toString().replace("-", "");
        return "••••-" + hex.substring(hex.length() - 4).toUpperCase(Locale.ROOT);
    }

    private long count(String sql, Timestamp since) {
        return jdbc.sql(sql).param(since).query(Long.class).single();
    }

    private static Instant instant(Timestamp t) {
        return t == null ? null : t.toInstant();
    }

    private static UserLine line(AppUser u) {
        return new UserLine(u.getId(), u.getUsername(), u.getFullName(), u.getRole(), u.isActive(), u.getLastLoginAt(), u.getCreatedAt());
    }
}
