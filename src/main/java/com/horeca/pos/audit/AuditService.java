package com.horeca.pos.audit;

import java.util.UUID;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/**
 * Journal of sensitive operations (NFR-TRV-01): who, role, when, what, why.
 * Successful actions are written in the caller's transaction, so they vanish if it rolls back.
 * Refusals are written in their own transaction, so they survive the error that follows.
 */
@Service
public class AuditService {
    private final AuditRepository repo;

    public AuditService(AuditRepository repo) {
        this.repo = repo;
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public void ok(UUID restaurantId, String action, String objectType, Object objectId, String reason) {
        write(restaurantId, action, objectType, objectId, "OK", reason, null);
    }

    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public void refused(UUID restaurantId, String action, String objectType, Object objectId, String details) {
        write(restaurantId, action, objectType, objectId, "REFUSED", null, details);
    }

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
