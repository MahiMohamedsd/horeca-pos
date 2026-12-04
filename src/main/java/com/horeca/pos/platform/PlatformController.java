package com.horeca.pos.platform;

import com.horeca.pos.audit.AuditEvent;
import com.horeca.pos.audit.AuditRepository;
import com.horeca.pos.identity.AccessGuard;
import com.horeca.pos.identity.Permission;
import com.horeca.pos.licensing.Feature;
import com.horeca.pos.licensing.Licence;
import com.horeca.pos.licensing.Subscription;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.HttpStatus;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

/** Super Admin console API, under {@code /api/platform}. Evolvit IT accounts only. */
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

    public record LicenceValidity(LocalDate validUntil, @Size(max = 500) String reason) {}

    public record SubscriptionChange(@NotNull Subscription.Status status, LocalDate endsOn, @Size(max = 500) String reason) {}

    public record SubscriptionView(String feature, Subscription.Status status, LocalDate endsOn) {}

    public record RestaurantView(UUID id, String name, String address, String phone, Restaurant.Status status,
                                 Licence.Status licenceStatus, LocalDate licenceValidUntil,
                                 List<SubscriptionView> subscriptions, Instant createdAt) {}

    public record IssuedCode(String code, Instant expiresAt) {}

    private final AccessGuard guard;
    private final PlatformService platform;
    private final AuditRepository auditEvents;

    public PlatformController(AccessGuard guard, PlatformService platform, AuditRepository auditEvents) {
        this.guard = guard;
        this.platform = platform;
        this.auditEvents = auditEvents;
    }

    @GetMapping("/restaurants")
    public List<RestaurantView> list() {
        guard.platform(Permission.PLATFORM_READ);
        return platform.list().stream().map(PlatformController::view).toList();
    }

    @GetMapping("/restaurants/{id}")
    public RestaurantView get(@PathVariable UUID id) {
        guard.platform(Permission.PLATFORM_READ);
        return view(platform.get(id));
    }

    @PostMapping("/restaurants")
    @ResponseStatus(HttpStatus.CREATED)
    public RestaurantView create(@Valid @RequestBody CreateRestaurant req) {
        guard.platform(Permission.PLATFORM_MANAGE);
        return view(platform.create(req.name(), req.address(), req.phone(),
            req.managerUsername(), req.managerFullName(), req.managerPassword()));
    }

    @PostMapping("/restaurants/{id}/suspend")
    public RestaurantView suspend(@PathVariable UUID id, @Valid @RequestBody Reason req) {
        guard.platform(Permission.PLATFORM_MANAGE);
        return view(platform.suspend(id, req.reason()));
    }

    @PostMapping("/restaurants/{id}/reactivate")
    public RestaurantView reactivate(@PathVariable UUID id, @Valid @RequestBody Reason req) {
        guard.platform(Permission.PLATFORM_MANAGE);
        return view(platform.reactivate(id, req.reason()));
    }

    /** Returns the new code in clear text. This is the only time it can be read. */
    @PostMapping("/restaurants/{id}/activation-codes")
    @ResponseStatus(HttpStatus.CREATED)
    public IssuedCode issueCode(@PathVariable UUID id, @Valid @RequestBody(required = false) IssueCode req) {
        var admin = guard.platform(Permission.PLATFORM_MANAGE);
        int days = req == null || req.validDays() == null ? 7 : req.validDays();
        PlatformService.IssuedCode c = platform.issueCode(admin, id, days);
        return new IssuedCode(c.code(), c.expiresAt());
    }

    @PostMapping("/restaurants/{id}/licence/suspend")
    public RestaurantView suspendLicence(@PathVariable UUID id, @Valid @RequestBody Reason req) {
        guard.platform(Permission.PLATFORM_MANAGE);
        return view(platform.suspendLicence(id, req.reason()));
    }

    @PostMapping("/restaurants/{id}/licence/reactivate")
    public RestaurantView reactivateLicence(@PathVariable UUID id, @Valid @RequestBody Reason req) {
        guard.platform(Permission.PLATFORM_MANAGE);
        return view(platform.reactivateLicence(id, req.reason()));
    }

    @PutMapping("/restaurants/{id}/licence/validity")
    public RestaurantView setValidity(@PathVariable UUID id, @Valid @RequestBody LicenceValidity req) {
        guard.platform(Permission.PLATFORM_MANAGE);
        return view(platform.setLicenceValidity(id, req.validUntil(), req.reason()));
    }

    @GetMapping("/features")
    public List<Feature> features() {
        guard.platform(Permission.PLATFORM_READ);
        return platform.features();
    }

    @PutMapping("/restaurants/{id}/subscriptions/{feature}")
    public RestaurantView setSubscription(@PathVariable UUID id, @PathVariable String feature,
                                          @Valid @RequestBody SubscriptionChange req) {
        guard.platform(Permission.PLATFORM_MANAGE);
        return view(platform.setSubscription(id, feature, req.status(), req.endsOn(), req.reason()));
    }

    /** Audit journal, newest first, optionally for one restaurant. At most 500 lines. */
    @GetMapping("/audit")
    @Transactional(readOnly = true)
    public List<AuditEvent> audit(@RequestParam(required = false) UUID restaurantId,
                                  @RequestParam(defaultValue = "100") int limit) {
        guard.platform(Permission.PLATFORM_READ);
        var page = PageRequest.of(0, Math.clamp(limit, 1, 500));
        return restaurantId == null
            ? auditEvents.findAllByOrderByIdDesc(page)
            : auditEvents.findByRestaurantIdOrderByIdDesc(restaurantId, page);
    }

    private static RestaurantView view(PlatformService.Overview o) {
        Restaurant r = o.restaurant();
        Licence l = o.licence();
        return new RestaurantView(r.getId(), r.getName(), r.getAddress(), r.getPhone(), r.getStatus(),
            l == null ? null : l.getStatus(), l == null ? null : l.getValidUntil(),
            o.subscriptions().stream().map(s -> new SubscriptionView(s.getFeatureCode(), s.getStatus(), s.getEndsOn())).toList(),
            r.getCreatedAt());
    }
}
