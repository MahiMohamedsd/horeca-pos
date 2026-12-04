package com.horeca.pos.audit;

import java.util.UUID;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/**
 * Writes the audit journal.
 *
 * <p>Successful actions are written inside the caller's transaction ({@code MANDATORY}), so
 * an action that rolls back leaves no "OK" line behind. Refusals are written in their own
 * transaction ({@code REQUIRES_NEW}), so they survive the error that follows them.
 */
@Service
public class AuditService {

    private final AuditRepository repo;

    public AuditService(AuditRepository repo) {
        this.repo = repo;
    }

    /** Records a successful sensitive action by the current user. */
    @Transactional(propagation = Propagation.MANDATORY)
    public void ok(UUID restaurantId, String action, String objectType, Object objectId, String reason) {
        write(restaurantId, action, objectType, objectId, "OK", reason, null);
    }

    /** Records a successful action with system-provided details (old and new values...). */
    @Transactional(propagation = Propagation.MANDATORY)
    public void okWithDetails(UUID restaurantId, String action, String objectType, Object objectId,
                              String reason, String details) {
        write(restaurantId, action, objectType, objectId, "OK", reason, details);
    }

    /** Records a refused attempt by the current user. Committed even if the caller rolls back. */
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public void refused(UUID restaurantId, String action, String objectType, Object objectId, String details) {
        write(restaurantId, action, objectType, objectId, "REFUSED", null, details);
    }

    /** Records a refused attempt with no signed-in user (failed login). */
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public void refusedAnonymous(String action, String objectType, Object objectId, String details) {
        repo.save(new AuditEvent(null, null, null, action, objectType, str(objectId), "REFUSED", null, details));
    }

    private void write(UUID restaurantId, String action, String objectType, Object objectId,
                       String outcome, String reason, String details) {
        UUID actorId = null;
        String role = null;
        if (SecurityContextHolder.getContext().getAuthentication() instanceof JwtAuthenticationToken t) {
            actorId = UUID.fromString(t.getToken().getSubject());
            role = t.getToken().getClaimAsString("role");
        }
        repo.save(new AuditEvent(restaurantId, actorId, role, action, objectType, str(objectId), outcome, reason, details));
    }

    private static String str(Object o) {
        return o == null ? null : o.toString();
    }
}
