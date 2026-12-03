package com.horeca.pos.restaurant;

import com.horeca.pos.audit.AuditService;
import com.horeca.pos.common.ApiException;
import com.horeca.pos.common.ErrorCode;
import com.horeca.pos.identity.*;
import com.horeca.pos.licensing.LicenceRepository;
import com.horeca.pos.licensing.SubscriptionRepository;
import com.horeca.pos.platform.Restaurant;
import com.horeca.pos.platform.RestaurantRepository;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

/** What restaurant staff see of their own restaurant, and staff accounts managed by the manager. */
@RestController
@RequestMapping("/api")
public class RestaurantController {

    public record MyRestaurant(UUID id, String name, Restaurant.Status status, String licenceStatus,
                               LocalDate licenceValidUntil, List<String> features) {}
    public record CreateUser(@NotBlank @Pattern(regexp = "[a-zA-Z0-9._-]{3,40}") String username,
                             @NotBlank @Size(max = 120) String fullName,
                             @NotBlank @Size(min = 8, max = 100) String password,
                             @NotNull Role role) {}
    public record UserView(UUID id, String username, String fullName, Role role, boolean active, Instant createdAt) {}

    private final AccessGuard guard;
    private final RestaurantRepository restaurants;
    private final LicenceRepository licences;
    private final SubscriptionRepository subscriptions;
    private final AppUserRepository users;
    private final PasswordEncoder encoder;
    private final AuditService audit;

    public RestaurantController(AccessGuard guard, RestaurantRepository restaurants, LicenceRepository licences,
                                SubscriptionRepository subscriptions, AppUserRepository users,
                                PasswordEncoder encoder, AuditService audit) {
        this.guard = guard;
        this.restaurants = restaurants;
        this.licences = licences;
        this.subscriptions = subscriptions;
        this.users = users;
        this.encoder = encoder;
        this.audit = audit;
    }

    @GetMapping("/restaurant")
    @Transactional(readOnly = true)
    public MyRestaurant mine() {
        Actor me = guard.restaurant(Permission.RESTAURANT_VIEW);
        Restaurant r = restaurants.findById(me.restaurantId()).orElseThrow();
        var l = licences.findByRestaurantId(r.getId()).orElseThrow();
        LocalDate today = LocalDate.now();
        List<String> active = subscriptions.findByRestaurantId(r.getId()).stream()
            .filter(s -> s.isUsableOn(today)).map(s -> s.getFeatureCode()).sorted().toList();
        return new MyRestaurant(r.getId(), r.getName(), r.getStatus(), l.getStatus().name(), l.getValidUntil(), active);
    }

    @GetMapping("/users")
    @Transactional(readOnly = true)
    public List<UserView> users() {
        Actor me = guard.restaurant(Permission.USERS_MANAGE);
        return users.findByRestaurantIdOrderByCreatedAt(me.restaurantId()).stream().map(RestaurantController::view).toList();
    }

    @GetMapping("/users/{id}")
    @Transactional(readOnly = true)
    public UserView user(@PathVariable UUID id) {
        Actor me = guard.restaurant(Permission.USERS_MANAGE);
        // Scoped by restaurant: another restaurant's user answers 404, exactly like a missing one.
        return view(users.findByIdAndRestaurantId(id, me.restaurantId()).orElseThrow(ApiException::notFound));
    }

    @PostMapping("/users")
    @ResponseStatus(HttpStatus.CREATED)
    @Transactional
    public UserView create(@Valid @RequestBody CreateUser req) {
        Actor me = guard.restaurant(Permission.USERS_MANAGE);
        if (req.role().isPlatform()) {
            throw new ApiException(ErrorCode.ACCESS_DENIED, "Not allowed");
        }
        String username = req.username().toLowerCase();
        if (users.existsByUsername(username)) {
            throw new ApiException(ErrorCode.CONFLICT, "Username already taken");
        }
        AppUser u = users.save(new AppUser(me.restaurantId(), username, req.fullName().trim(),
            encoder.encode(req.password()), req.role()));
        audit.ok(me.restaurantId(), "USER_CREATE", "user", u.getId(), req.role().name());
        return view(u);
    }

    @PostMapping("/users/{id}/deactivate")
    @Transactional
    public UserView deactivate(@PathVariable UUID id) {
        Actor me = guard.restaurant(Permission.USERS_MANAGE);
        AppUser u = users.findByIdAndRestaurantId(id, me.restaurantId()).orElseThrow(ApiException::notFound);
        if (u.getId().equals(me.userId())) {
            throw new ApiException(ErrorCode.CONFLICT, "You can't deactivate your own account");
        }
        u.setActive(false);
        audit.ok(me.restaurantId(), "USER_DEACTIVATE", "user", u.getId(), null);
        return view(u);
    }

    private static UserView view(AppUser u) {
        return new UserView(u.getId(), u.getUsername(), u.getFullName(), u.getRole(), u.isActive(), u.getCreatedAt());
    }
}
