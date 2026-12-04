package com.horeca.pos.printing;

import com.horeca.pos.audit.AuditService;
import com.horeca.pos.common.ApiException;
import com.horeca.pos.common.ErrorCode;
import com.horeca.pos.identity.Actor;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.HexFormat;
import java.util.List;
import java.util.UUID;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * The cloud side of the print bridge (DEC-01 default: online system plus a local bridge).
 *
 * <p>The bridge authenticates with a long random token issued by the manager. It claims
 * pending jobs, prints them and reports each result. Claims use {@code FOR UPDATE SKIP LOCKED},
 * so a second bridge started by mistake never receives the same job.
 */
@Service
public class BridgeService {

    /** A claimed job as sent to the bridge: what to print and where. */
    public record ClaimedJob(UUID id, String printerAddress, String printerName, String kind, String content) {}

    /** Whether the bridge was heard from recently. */
    public record BridgeStatus(boolean configured, boolean online, Instant lastSeenAt) {}

    /** A claim with no answer after this long is considered lost: outcome unknown. */
    static final Duration CLAIM_TIMEOUT = Duration.ofSeconds(60);

    /** The bridge polls every few seconds; silence longer than this means it is offline. */
    static final Duration ONLINE_WINDOW = Duration.ofSeconds(30);

    private static final SecureRandom RANDOM = new SecureRandom();

    private final JdbcClient jdbc;
    private final PrintJobRepository jobs;
    private final AuditService audit;
    private final ApplicationEventPublisher events;

    public BridgeService(JdbcClient jdbc, PrintJobRepository jobs, AuditService audit, ApplicationEventPublisher events) {
        this.jdbc = jdbc;
        this.jobs = jobs;
        this.audit = audit;
        this.events = events;
    }

    /**
     * Issues a new bridge token; any previous one stops working at once. The token is returned
     * only here: it is stored as a hash and cannot be shown again.
     */
    @Transactional
    public String issueToken(Actor manager) {
        byte[] raw = new byte[32];
        RANDOM.nextBytes(raw);
        String token = "pb_" + Base64.getUrlEncoder().withoutPadding().encodeToString(raw);
        jdbc.sql("""
                insert into print_bridge (restaurant_id, token_hash, created_at, created_by)
                values (:rid, :hash, :at, :by)
                on conflict (restaurant_id) do update
                  set token_hash = excluded.token_hash, created_at = excluded.created_at,
                      created_by = excluded.created_by, last_seen_at = null""")
            .param("rid", manager.restaurantId()).param("hash", sha256(token))
            .param("at", Timestamp.from(Instant.now())).param("by", manager.userId())
            .update();
        audit.ok(manager.restaurantId(), "PRINT_BRIDGE_TOKEN", "restaurant", manager.restaurantId(), null);
        return token;
    }

    /** Resolves a bridge token to its restaurant and records that the bridge is alive. */
    @Transactional
    public UUID authenticate(String token) {
        if (token == null || token.isBlank()) {
            throw new ApiException(ErrorCode.UNAUTHENTICATED, "Bridge token missing");
        }
        return jdbc.sql("""
                update print_bridge set last_seen_at = :now where token_hash = :hash
                returning restaurant_id""")
            .param("now", Timestamp.from(Instant.now())).param("hash", sha256(token))
            .query(UUID.class).optional()
            .orElseThrow(() -> new ApiException(ErrorCode.UNAUTHENTICATED, "Unknown bridge token"));
    }

    /** Hands up to {@code max} pending jobs to the bridge, oldest first. */
    @Transactional
    public List<ClaimedJob> claim(UUID restaurantId, int max) {
        List<UUID> ids = jdbc.sql("""
                select id from print_job
                where restaurant_id = :rid and status = 'PENDING'
                order by created_at
                limit :max
                for update skip locked""")
            .param("rid", restaurantId).param("max", Math.clamp(max, 1, 50))
            .query(UUID.class).list();
        if (ids.isEmpty()) {
            return List.of();
        }
        jdbc.sql("update print_job set status = 'CLAIMED', claimed_at = :now, attempts = attempts + 1 where id in (:ids)")
            .param("now", Timestamp.from(Instant.now())).param("ids", ids).update();
        return jdbc.sql("""
                select j.id, p.address, p.name, j.kind, j.content
                from print_job j join printer p on p.id = j.printer_id
                where j.id in (:ids) order by j.created_at""")
            .param("ids", ids)
            .query((rs, n) -> new ClaimedJob(rs.getObject(1, UUID.class), rs.getString(2), rs.getString(3),
                rs.getString(4), rs.getString(5)))
            .list();
    }

    /**
     * Records what the printer answered. A late answer for a job already marked UNKNOWN is
     * accepted too: it is the best information there is.
     */
    @Transactional
    public void report(UUID restaurantId, UUID jobId, boolean printed, String error) {
        PrintJob job = jobs.findByIdAndRestaurantId(jobId, restaurantId).orElseThrow(ApiException::notFound);
        if (job.getStatus() != PrintJob.Status.CLAIMED && job.getStatus() != PrintJob.Status.UNKNOWN) {
            throw ApiException.conflict("This job is not waiting for a result");
        }
        String reason = error == null || error.isBlank() ? "Printer error" : error.strip();
        job.finish(printed, reason.length() > 300 ? reason.substring(0, 300) : reason);
        if (!printed) {
            events.publishEvent(new PrintingEvents.JobNeedsAttention(restaurantId, jobId, PrintJob.Status.ERROR));
        }
    }

    /** Claimed jobs never confirmed become UNKNOWN and are shown to the staff (FR-IMP-06). */
    @Scheduled(fixedDelay = 15_000)
    @Transactional
    public void expireClaims() {
        jdbc.sql("""
                update print_job set status = 'UNKNOWN', error = 'No answer from the print bridge'
                where status = 'CLAIMED' and claimed_at < :limit
                returning restaurant_id, id""")
            .param("limit", Timestamp.from(Instant.now().minus(CLAIM_TIMEOUT)))
            .query((rs, n) -> new PrintingEvents.JobNeedsAttention(rs.getObject(1, UUID.class),
                rs.getObject(2, UUID.class), PrintJob.Status.UNKNOWN))
            .list()
            .forEach(events::publishEvent);
    }

    @Transactional(readOnly = true)
    public BridgeStatus status(UUID restaurantId) {
        return jdbc.sql("select last_seen_at from print_bridge where restaurant_id = :rid")
            .param("rid", restaurantId)
            .query((rs, n) -> {
                Timestamp seen = rs.getTimestamp(1);
                Instant at = seen == null ? null : seen.toInstant();
                return new BridgeStatus(true, at != null && at.isAfter(Instant.now().minus(ONLINE_WINDOW)), at);
            })
            .optional().orElse(new BridgeStatus(false, false, null));
    }

    static String sha256(String value) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }
}
