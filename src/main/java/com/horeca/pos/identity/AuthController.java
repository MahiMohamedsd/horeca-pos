package com.horeca.pos.identity;

import com.horeca.pos.audit.AuditService;
import com.horeca.pos.common.ApiException;
import com.horeca.pos.common.ErrorCode;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.UUID;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.oauth2.jose.jws.MacAlgorithm;
import org.springframework.security.oauth2.jwt.JwsHeader;
import org.springframework.security.oauth2.jwt.JwtClaimsSet;
import org.springframework.security.oauth2.jwt.JwtEncoder;
import org.springframework.security.oauth2.jwt.JwtEncoderParameters;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api")
public class AuthController {

    public record LoginRequest(@NotBlank String username, @NotBlank String password) {}
    public record LoginResponse(String token, Instant expiresAt, UUID userId, Role role, UUID restaurantId) {}
    public record Me(UUID userId, String username, String fullName, Role role, UUID restaurantId) {}

    private final AppUserRepository users;
    private final PasswordEncoder encoder;
    private final JwtEncoder jwt;
    private final LoginThrottle throttle;
    private final AuditService audit;
    private final AccessGuard guard;
    private final int ttlHours;

    public AuthController(AppUserRepository users, PasswordEncoder encoder, JwtEncoder jwt, LoginThrottle throttle,
                          AuditService audit, AccessGuard guard, PosProperties props) {
        this.users = users;
        this.encoder = encoder;
        this.jwt = jwt;
        this.throttle = throttle;
        this.audit = audit;
        this.guard = guard;
        this.ttlHours = props.jwt().ttlHours() > 0 ? props.jwt().ttlHours() : 12;
    }

    @PostMapping("/auth/login")
    public LoginResponse login(@Valid @RequestBody LoginRequest req) {
        String username = req.username().trim().toLowerCase();
        if (throttle.isLocked(username)) {
            throw new ApiException(ErrorCode.TOO_MANY_ATTEMPTS, "Too many attempts, try again later");
        }
        AppUser user = users.findByUsername(username)
            .filter(AppUser::isActive)
            .filter(u -> encoder.matches(req.password(), u.getPasswordHash()))
            .orElse(null);
        if (user == null) {
            throttle.failed(username);
            audit.refusedAnonymous("LOGIN", "user", username, "bad credentials");
            throw new ApiException(ErrorCode.UNAUTHENTICATED, "Wrong username or password");
        }
        throttle.succeeded(username);
        Instant now = Instant.now();
        Instant exp = now.plus(ttlHours, ChronoUnit.HOURS);
        JwtClaimsSet.Builder claims = JwtClaimsSet.builder()
            .issuer("horeca-pos")
            .subject(user.getId().toString())
            .issuedAt(now)
            .expiresAt(exp)
            .claim("role", user.getRole().name());
        if (user.getRestaurantId() != null) {
            claims.claim("rid", user.getRestaurantId().toString());
        }
        String token = jwt.encode(JwtEncoderParameters.from(
            JwsHeader.with(MacAlgorithm.HS256).build(), claims.build())).getTokenValue();
        return new LoginResponse(token, exp, user.getId(), user.getRole(), user.getRestaurantId());
    }

    @GetMapping("/me")
    public Me me() {
        AppUser u = guard.currentUser();
        return new Me(u.getId(), u.getUsername(), u.getFullName(), u.getRole(), u.getRestaurantId());
    }
}
