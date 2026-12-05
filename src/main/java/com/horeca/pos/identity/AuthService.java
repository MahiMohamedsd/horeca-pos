package com.horeca.pos.identity;

import com.horeca.pos.audit.AuditService;
import com.horeca.pos.common.ApiException;
import com.horeca.pos.common.ErrorCode;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.UUID;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.oauth2.jose.jws.MacAlgorithm;
import org.springframework.security.oauth2.jwt.JwsHeader;
import org.springframework.security.oauth2.jwt.JwtClaimsSet;
import org.springframework.security.oauth2.jwt.JwtEncoder;
import org.springframework.security.oauth2.jwt.JwtEncoderParameters;
import org.springframework.stereotype.Service;

/**
 * Sign-in with username and password (DEC-02, provisional choice). Issues a signed token
 * valid for one shift. Wrong passwords are counted and logged; the answer never says
 * whether the username exists.
 */
@Service
public class AuthService {

    /** A successful sign-in. */
    public record Session(String token, Instant expiresAt, AppUser user) {}

    private final AppUserRepository users;
    private final PasswordEncoder encoder;
    private final JwtEncoder jwt;
    private final LoginThrottle throttle;
    private final AuditService audit;
    private final int ttlHours;

    public AuthService(AppUserRepository users, PasswordEncoder encoder, JwtEncoder jwt, LoginThrottle throttle,
                       AuditService audit, PosProperties props) {
        this.users = users;
        this.encoder = encoder;
        this.jwt = jwt;
        this.throttle = throttle;
        this.audit = audit;
        this.ttlHours = props.jwt().ttlHours() > 0 ? props.jwt().ttlHours() : 12;
    }

    /** Checks the credentials and returns a token, or refuses. */
    public Session login(String rawUsername, String password) {
        String username = rawUsername.trim().toLowerCase();
        if (throttle.isLocked(username)) {
            throw new ApiException(ErrorCode.TOO_MANY_ATTEMPTS, "Too many attempts, try again later");
        }
        AppUser user = users.findByUsername(username)
            .filter(AppUser::isActive)
            .filter(u -> encoder.matches(password, u.getPasswordHash()))
            .orElse(null);
        if (user == null) {
            throttle.failed(username);
            audit.refusedAnonymous("LOGIN", "user", username, "bad credentials");
            throw new ApiException(ErrorCode.UNAUTHENTICATED, "Wrong username or password");
        }
        throttle.succeeded(username);
        user.markSignedIn();
        users.save(user);
        return new Session(issueToken(user), Instant.now().plus(ttlHours, ChronoUnit.HOURS), user);
    }

    /**
     * Signs a token. The claims are informative only: {@link AccessGuard} reloads the account
     * on every request, so changing a role or deactivating an account takes effect at once.
     */
    private String issueToken(AppUser user) {
        Instant now = Instant.now();
        JwtClaimsSet.Builder claims = JwtClaimsSet.builder()
            .issuer("horeca-pos")
            .subject(user.getId().toString())
            .issuedAt(now)
            .expiresAt(now.plus(ttlHours, ChronoUnit.HOURS))
            .claim("role", user.getRole().name());
        UUID restaurantId = user.getRestaurantId();
        if (restaurantId != null) {
            claims.claim("rid", restaurantId.toString());
        }
        return jwt.encode(JwtEncoderParameters.from(JwsHeader.with(MacAlgorithm.HS256).build(), claims.build()))
            .getTokenValue();
    }
}
