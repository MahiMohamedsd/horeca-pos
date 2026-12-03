package com.horeca.pos.platform;

import com.horeca.pos.audit.AuditEvent;
import com.horeca.pos.audit.AuditRepository;
import com.horeca.pos.audit.AuditService;
import com.horeca.pos.common.ApiException;
import com.horeca.pos.common.ErrorCode;
import com.horeca.pos.identity.*;
import com.horeca.pos.licensing.*;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.time.Instant;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.UUID;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.HttpStatus;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

/** Super Admin console API: Evolvit IT supervises every restaurant (AT-13, AT-18, AT-20). */
@RestController
@RequestMapping("/api/platform")
public class PlatformController {

    public record CreateRestaurant(
        @NotBlank @Size(max = 120) String name,
        @Size(max = 300) String address,
        @Size(max = 40) String phone,
        @NotBlank @Pattern(regexp = "[a-zA-Z0-9._-]{3,40}") String managerUsername,
        @NotBlank @Size(max = 120) String managerFullName,
        @NotBlank @Size(min = 8, max = 100) String managerPassword) {}

    public record Reason(@NotBlank @Size(max = 500) String reason) {}
    public record IssueCode(@Min(1) @Max(90) Integer validDays) {}
    public record IssuedCode(String code, Instant expiresAt) {}
    public record LicenceValidity(LocalDate validUntil, @Size(max = 500) String reason) {}
    public record SubscriptionChange(@NotNull Subscription.Status status, LocalDate endsOn,
                                     @Size(max = 500) String reason) {}
    public record SubscriptionView(String feature, Subscription.Status status, LocalDate endsOn) {}
    public record RestaurantView(UUID id, String name, String address, String phone, Restaurant.Status status,
                                 Licence.Status licenceStatus, LocalDate licenceValidUntil,
                                 List<SubscriptionView> subscriptions, Instant createdAt) {}
    public record Created(UUID restaurantId, UUID managerId) {}

    private final AccessGuard guard;
    private final RestaurantRepository restaurants;
    private final LicenceRepository licences;
    private final ActivationCodeRepository codes;
    private final FeatureRepository features;
    private final SubscriptionRepository subscriptions;
    private final AppUserRepository users;
    private final PasswordEncoder encoder;
    private final AuditService audit;
    private final AuditRepository auditEvents;

    public PlatformController(AccessGuard guard, RestaurantRepository restaurants, LicenceRepository licences,
                              ActivationCodeRepository codes, FeatureRepository features,
                              SubscriptionRepository subscriptions, AppUserRepository users,
                              PasswordEncoder encoder, AuditService audit, AuditRepository auditEvents) {
        this.guard = guard;
        this.restaurants = restaurants;
        this.licences = licences;
        this.codes = codes;
        this.features = features;
        this.subscriptions = subscriptions;
        this.users = users;
        this.encoder = encoder;
        this.audit = audit;
        this.auditEvents = auditEvents;
    }

    @GetMapping("/restaurants")
    @Transactional(readOnly = true)
    public List<RestaurantView> list() {
        guard.platform(Permission.PLATFORM_READ);
        return restaurants.findAllByOrderByCreatedAtDesc().stream().map(this::view).toList();
    }

    @GetMapping("/restaurants/{id}")
    @Transactional(readOnly = true)
    public RestaurantView get(@PathVariable UUID id) {
        guard.platform(Permission.PLATFORM_READ);
        return view(restaurants.findById(id).orElseThrow(ApiException::notFound));
    }

    @PostMapping("/restaurants")
    @ResponseStatus(HttpStatus.CREATED)
    @Transactional
    public Created create(@Valid @RequestBody CreateRestaurant req) {
        guard.platform(Permission.PLATFORM_MANAGE);
        String username = req.managerUsername().toLowerCase();
        if (users.existsByUsername(username)) {
            throw new ApiException(ErrorCode.CONFLICT, "Username already taken");
        }
        Restaurant r = restaurants.save(new Restaurant(req.name().trim(), req.address(), req.phone()));
        licences.save(new Licence(r.getId()));
        AppUser manager = users.save(new AppUser(r.getId(), username, req.managerFullName().trim(),
            encoder.encode(req.managerPassword()), Role.MANAGER));
        audit.ok(r.getId(), "RESTAURANT_CREATE", "restaurant", r.getId(), null);
        return new Created(r.getId(), manager.getId());
    }

    @PostMapping("/restaurants/{id}/suspend")
    @Transactional
    public RestaurantView suspend(@PathVariable UUID id, @Valid @RequestBody Reason req) {
        guard.platform(Permission.PLATFORM_MANAGE);
        Restaurant r = restaurants.findById(id).orElseThrow(ApiException::notFound);
        r.setStatus(Restaurant.Status.SUSPENDED);
        audit.ok(id, "RESTAURANT_SUSPEND", "restaurant", id, req.reason());
        return view(r);
    }

    @PostMapping("/restaurants/{id}/reactivate")
    @Transactional
    public RestaurantView reactivate(@PathVariable UUID id, @Valid @RequestBody Reason req) {
        guard.platform(Permission.PLATFORM_MANAGE);
        Restaurant r = restaurants.findById(id).orElseThrow(ApiException::notFound);
        boolean activated = licences.findByRestaurantId(id).map(l -> l.getActivatedAt() != null).orElse(false);
        r.setStatus(activated ? Restaurant.Status.ACTIVE : Restaurant.Status.PENDING_ACTIVATION);
        audit.ok(id, "RESTAURANT_REACTIVATE", "restaurant", id, req.reason());
        return view(r);
    }

    /** Issues a new single-use code. Any older unused code of this restaurant stops working. */
    @PostMapping("/restaurants/{id}/activation-codes")
    @ResponseStatus(HttpStatus.CREATED)
    @Transactional
    public IssuedCode issueCode(@PathVariable UUID id, @Valid @RequestBody(required = false) IssueCode req) {
        Actor me = guard.platform(Permission.PLATFORM_MANAGE);
        restaurants.findById(id).orElseThrow(ApiException::notFound);
        int days = req == null || req.validDays() == null ? 7 : req.validDays();
        codes.revokeIssued(id, ActivationCode.Status.ISSUED, ActivationCode.Status.REVOKED);
        String code = CodeGenerator.newCode();
        Instant expires = Instant.now().plus(days, ChronoUnit.DAYS);
        ActivationCode saved = codes.save(new ActivationCode(id, CodeGenerator.hash(code), expires, me.userId()));
        audit.ok(id, "ACTIVATION_CODE_ISSUE", "activation_code", saved.getId(), null);
        return new IssuedCode(code, expires);
    }

    @PostMapping("/restaurants/{id}/licence/suspend")
    @Transactional
    public RestaurantView suspendLicence(@PathVariable UUID id, @Valid @RequestBody Reason req) {
        guard.platform(Permission.PLATFORM_MANAGE);
        Licence l = licences.findByRestaurantId(id).orElseThrow(ApiException::notFound);
        if (l.getStatus() != Licence.Status.ACTIVE) {
            throw new ApiException(ErrorCode.CONFLICT, "Only an active licence can be suspended");
        }
        l.setStatus(Licence.Status.SUSPENDED);
        audit.ok(id, "LICENCE_SUSPEND", "licence", l.getId(), req.reason());
        return view(restaurants.findById(id).orElseThrow());
    }

    @PostMapping("/restaurants/{id}/licence/reactivate")
    @Transactional
    public RestaurantView reactivateLicence(@PathVariable UUID id, @Valid @RequestBody Reason req) {
        guard.platform(Permission.PLATFORM_MANAGE);
        Licence l = licences.findByRestaurantId(id).orElseThrow(ApiException::notFound);
        if (l.getStatus() != Licence.Status.SUSPENDED) {
            throw new ApiException(ErrorCode.CONFLICT, "Only a suspended licence can be reactivated");
        }
        l.setStatus(Licence.Status.ACTIVE);
        audit.ok(id, "LICENCE_REACTIVATE", "licence", l.getId(), req.reason());
        return view(restaurants.findById(id).orElseThrow());
    }

    @PutMapping("/restaurants/{id}/licence/validity")
    @Transactional
    public RestaurantView setValidity(@PathVariable UUID id, @Valid @RequestBody LicenceValidity req) {
        guard.platform(Permission.PLATFORM_MANAGE);
        Licence l = licences.findByRestaurantId(id).orElseThrow(ApiException::notFound);
        l.setValidUntil(req.validUntil());
        audit.ok(id, "LICENCE_VALIDITY", "licence", l.getId(), req.reason());
        return view(restaurants.findById(id).orElseThrow());
    }

    @GetMapping("/features")
    public List<Feature> features() {
        guard.platform(Permission.PLATFORM_READ);
        return features.findAll();
    }

    /** Turns an optional feature on, off or renews it. Never touches the base licence or data. */
    @PutMapping("/restaurants/{id}/subscriptions/{feature}")
    @Transactional
    public RestaurantView setSubscription(@PathVariable UUID id, @PathVariable String feature,
                                          @Valid @RequestBody SubscriptionChange req) {
        guard.platform(Permission.PLATFORM_MANAGE);
        restaurants.findById(id).orElseThrow(ApiException::notFound);
        features.findById(feature).orElseThrow(ApiException::notFound);
        Subscription s = subscriptions.findByRestaurantIdAndFeatureCode(id, feature)
            .orElseGet(() -> new Subscription(id, feature));
        s.change(req.status(), req.endsOn());
        subscriptions.save(s);
        audit.ok(id, "SUBSCRIPTION_" + req.status(), "subscription", feature, req.reason());
        return view(restaurants.findById(id).orElseThrow());
    }

    @GetMapping("/audit")
    @Transactional(readOnly = true)
    public List<AuditEvent> audit(@RequestParam(required = false) UUID restaurantId,
                                  @RequestParam(defaultValue = "100") int limit) {
        guard.platform(Permission.PLATFORM_READ);
        var page = PageRequest.of(0, Math.min(Math.max(limit, 1), 500));
        return restaurantId == null ? auditEvents.findAllByOrderByIdDesc(page)
            : auditEvents.findByRestaurantIdOrderByIdDesc(restaurantId, page);
    }

    private RestaurantView view(Restaurant r) {
        Licence l = licences.findByRestaurantId(r.getId()).orElse(null);
        List<SubscriptionView> subs = subscriptions.findByRestaurantId(r.getId()).stream()
            .map(s -> new SubscriptionView(s.getFeatureCode(), s.getStatus(), s.getEndsOn())).toList();
        return new RestaurantView(r.getId(), r.getName(), r.getAddress(), r.getPhone(), r.getStatus(),
            l == null ? null : l.getStatus(), l == null ? null : l.getValidUntil(), subs, r.getCreatedAt());
    }
}
