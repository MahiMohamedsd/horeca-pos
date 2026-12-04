package com.horeca.pos.notification;

import com.horeca.pos.common.ApiException;
import com.horeca.pos.identity.Actor;
import com.horeca.pos.identity.Permission;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.json.JsonMapper;

/** Stores notifications and answers "what is new for me" (NOT-01, NOT-02). */
@Service
public class NotificationService {

    /** What happened. Screens word each type in the reader's language from its parameters. */
    public enum Type {
        /** An online payment from the table QR page was confirmed by the provider. */
        ONLINE_PAYMENT,
        /** An order was refused because an automatically tracked ingredient ran out. */
        STOCK_OUT,
        /** A sale brought an ingredient to or below its alert threshold. */
        LOW_STOCK,
        /** A manual check found an ingredient low or out. */
        MANUAL_CHECK,
        /** A ticket failed, or may not have printed. */
        PRINT_INCIDENT
    }

    public enum Severity { INFO, WARNING, CRITICAL }

    /** Who sees it: managers only, or every account of the restaurant. */
    public enum Audience { MANAGER, STAFF }

    /** A notification as listed to a user, with that user's read state. */
    public record View(UUID id, Type type, Severity severity, Map<String, Object> params, String refType, UUID refId,
                       Instant createdAt, boolean read) {}

    /** The input of {@link #raise}. */
    public record Draft(UUID restaurantId, Type type, Severity severity, Audience audience, Map<String, Object> params,
                        String refType, UUID refId, String dedupKey) {}

    private static final JsonMapper JSON = JsonMapper.builder().build();

    private final JdbcClient jdbc;

    public NotificationService(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /**
     * Saves a notification in its own transaction, so it survives a rolled-back caller (an order
     * refused for lack of stock still warns the manager).
     *
     * @return the new notification's id, or empty when the same event was already notified
     */
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public Optional<UUID> raise(Draft d) {
        UUID id = UUID.randomUUID();
        int inserted = jdbc.sql("""
                insert into notification (id, restaurant_id, type, severity, audience, params, ref_type, ref_id, dedup_key, created_at)
                values (:id, :rid, :type, :severity, :audience, cast(:params as jsonb), :rtype, :rref, :dedup, :at)
                on conflict (restaurant_id, dedup_key) do nothing""")
            .param("id", id).param("rid", d.restaurantId()).param("type", d.type().name())
            .param("severity", d.severity().name()).param("audience", d.audience().name())
            .param("params", JSON.writeValueAsString(d.params())).param("rtype", d.refType()).param("rref", d.refId())
            .param("dedup", d.dedupKey()).param("at", Timestamp.from(Instant.now()))
            .update();
        return inserted == 1 ? Optional.of(id) : Optional.empty();
    }

    /** The most recent notifications this user may see, newest first. */
    @Transactional(readOnly = true)
    public List<View> list(Actor user, boolean unreadOnly, int limit) {
        return jdbc.sql("""
                select n.id, n.type, n.severity, n.params::text, n.ref_type, n.ref_id, n.created_at, r.user_id is not null
                from notification n
                left join notification_read r on r.notification_id = n.id and r.user_id = :uid
                where n.restaurant_id = :rid and (n.audience = 'STAFF' or :manager)
                  and (not :unread or r.user_id is null)
                order by n.created_at desc, n.id limit :limit""")
            .param("uid", user.userId()).param("rid", user.restaurantId()).param("manager", isManager(user))
            .param("unread", unreadOnly).param("limit", Math.clamp(limit, 1, 500))
            .query((rs, n) -> new View(rs.getObject(1, UUID.class), Type.valueOf(rs.getString(2)),
                Severity.valueOf(rs.getString(3)), params(rs.getString(4)), rs.getString(5), rs.getObject(6, UUID.class),
                rs.getTimestamp(7).toInstant(), rs.getBoolean(8)))
            .list();
    }

    /** Number of unread notifications, for the bell badge. */
    @Transactional(readOnly = true)
    public int unread(Actor user) {
        return jdbc.sql("""
                select count(*) from notification n
                where n.restaurant_id = :rid and (n.audience = 'STAFF' or :manager)
                  and not exists (select 1 from notification_read r where r.notification_id = n.id and r.user_id = :uid)""")
            .param("rid", user.restaurantId()).param("manager", isManager(user)).param("uid", user.userId())
            .query(Integer.class).single();
    }

    /** Marks one notification read for this user. Reading twice is harmless. */
    @Transactional
    public void markRead(Actor user, UUID notificationId) {
        int visible = jdbc.sql("""
                select count(*) from notification where id = :id and restaurant_id = :rid and (audience = 'STAFF' or :manager)""")
            .param("id", notificationId).param("rid", user.restaurantId()).param("manager", isManager(user))
            .query(Integer.class).single();
        if (visible == 0) {
            throw ApiException.notFound();
        }
        jdbc.sql("insert into notification_read (notification_id, user_id) values (:id, :uid) on conflict do nothing")
            .param("id", notificationId).param("uid", user.userId()).update();
    }

    /** Marks everything this user can see as read. */
    @Transactional
    public int markAllRead(Actor user) {
        return jdbc.sql("""
                insert into notification_read (notification_id, user_id)
                select n.id, :uid from notification n
                where n.restaurant_id = :rid and (n.audience = 'STAFF' or :manager)
                on conflict do nothing""")
            .param("uid", user.userId()).param("rid", user.restaurantId()).param("manager", isManager(user))
            .update();
    }

    /** Managers see the manager-only alerts (stock, checks) in addition to the staff ones. */
    private static boolean isManager(Actor user) {
        return user.can(Permission.BACK_OFFICE);
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> params(String json) {
        return JSON.readValue(json, Map.class);
    }
}
