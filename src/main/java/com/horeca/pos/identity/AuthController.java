package com.horeca.pos.identity;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import java.time.Instant;
import java.util.UUID;
import org.springframework.web.bind.annotation.*;

/** Sign-in and "who am I" for every app. */
@RestController
@RequestMapping("/api")
public class AuthController {

    public record LoginRequest(@NotBlank String username, @NotBlank String password) {}

    public record LoginResponse(String token, Instant expiresAt, UUID userId, Role role, boolean canCash,
                                UUID restaurantId) {}

    public record Me(UUID userId, String username, String fullName, Role role, boolean canCash, UUID restaurantId) {}

    private final AuthService auth;
    private final AccessGuard guard;

    public AuthController(AuthService auth, AccessGuard guard) {
        this.auth = auth;
        this.guard = guard;
    }

    @PostMapping("/auth/login")
    public LoginResponse login(@Valid @RequestBody LoginRequest req) {
        AuthService.Session s = auth.login(req.username(), req.password());
        AppUser u = s.user();
        return new LoginResponse(s.token(), s.expiresAt(), u.getId(), u.getRole(), u.isCanCash(), u.getRestaurantId());
    }

    @GetMapping("/me")
    public Me me() {
        AppUser u = guard.currentUser();
        return new Me(u.getId(), u.getUsername(), u.getFullName(), u.getRole(), u.isCanCash(), u.getRestaurantId());
    }
}
