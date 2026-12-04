package com.horeca.pos.identity;

import com.horeca.pos.audit.AuditService;
import com.horeca.pos.common.ApiException;
import com.horeca.pos.common.ErrorCode;
import java.util.UUID;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;

/**
 * Checks a manager's on-the-spot authorisation of an exception at the till: change that cannot
 * be given exactly (CAI-04), freeing a table with an unpaid balance (ESP-08).
 *
 * <p>The manager types their own username and password on the cashier's screen. Failures count
 * towards the same lock-out as sign-in, so the screen cannot be used to guess a password.
 */
@Service
public class ManagerApproval {

    /** Credentials typed by the manager. */
    public record Credentials(String username, String password) {}

    private final AppUserRepository users;
    private final PasswordEncoder encoder;
    private final LoginThrottle throttle;
    private final AuditService audit;

    public ManagerApproval(AppUserRepository users, PasswordEncoder encoder, LoginThrottle throttle, AuditService audit) {
        this.users = users;
        this.encoder = encoder;
        this.throttle = throttle;
        this.audit = audit;
    }

    /**
     * Returns the approving manager's id, or refuses.
     *
     * @param action what is being approved, for the audit trail of refusals
     */
    public UUID verify(UUID restaurantId, Credentials credentials, String action) {
        if (credentials == null || credentials.username() == null || credentials.password() == null) {
            throw new ApiException(ErrorCode.ACCESS_DENIED, "A manager's approval is required");
        }
        String username = credentials.username().trim().toLowerCase();
        if (throttle.isLocked(username)) {
            throw new ApiException(ErrorCode.TOO_MANY_ATTEMPTS, "Too many attempts, try again later");
        }
        AppUser manager = users.findByUsername(username)
            .filter(AppUser::isActive)
            .filter(u -> u.getRole() == Role.MANAGER && restaurantId.equals(u.getRestaurantId()))
            .filter(u -> encoder.matches(credentials.password(), u.getPasswordHash()))
            .orElse(null);
        if (manager == null) {
            throttle.failed(username);
            audit.refused(restaurantId, action, "approval", username, "bad manager credentials");
            throw new ApiException(ErrorCode.ACCESS_DENIED, "Manager approval refused");
        }
        throttle.succeeded(username);
        return manager.getId();
    }
}
