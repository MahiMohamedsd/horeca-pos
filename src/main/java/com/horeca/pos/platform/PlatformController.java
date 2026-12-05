package com.horeca.pos.platform;

import com.horeca.pos.audit.AuditEvent;
import com.horeca.pos.audit.AuditRepository;
import com.horeca.pos.identity.AccessGuard;
import com.horeca.pos.identity.Permission;
import com.horeca.pos.identity.Role;
import com.horeca.pos.licensing.Feature;
import com.horeca.pos.licensing.Licence;
import com.horeca.pos.licensing.Subscription;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.math.BigDecimal;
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

    public record SubscriptionChange(@NotNull Subscription.Status status, LocalDate endsOn, @Size(max = 500) String reason,
                                     @DecimalMin("0") BigDecimal price, LocalDate startsOn) {}

    public record SubscriptionView(String feature, Subscription.Status status, LocalDate endsOn, BigDecimal price,
                                   LocalDate startsOn) {}

    public record LicenceTerms(@NotBlank @Pattern(regexp = "[A-Za-z0-9_-]{2,30}") String kind,
                               @DecimalMin("0") BigDecimal price, @Size(max = 500) String reason) {}

    public record NewStaff(@NotBlank @Pattern(regexp = "[a-zA-Z0-9._-]{3,40}") String username,
                           @NotBlank @Size(max = 120) String fullName,
                           @NotBlank @Size(min = 10, max = 100) String password,
                           @NotNull Role role) {}

    public record RestaurantView(UUID id, String name, String address, String phone, Restaurant.Status status,
                                 Licence.Status licenceStatus, LocalDate licenceValidUntil, String licenceKind,
                                 BigDecimal licencePrice,
                                 List<SubscriptionView> subscriptions, Instant createdAt) {}

    public record IssuedCode(String code, Instant expiresAt) {}

    private final AccessGuard guard;
    private final PlatformService platform;
    private final AuditRepository auditEvents;
    private final PlatformConsole console;

    public PlatformController(AccessGuard guard, PlatformService platform, AuditRepository auditEvents,
                              PlatformConsole console) {
        this.guard = guard;
        this.platform = platform;
        this.auditEvents = auditEvents;
        this.console = console;
    }

    // ---- console views (SUP-03, SUP-04, SUP-05, SUP-16)

    @GetMapping("/dashboard")
    public PlatformConsole.Dashboard dashboard() {
        guard.platform(Permission.PLATFORM_READ);
        return console.dashboard();
    }

    @GetMapping("/restaurants/{id}/sheet")
    public PlatformConsole.Sheet sheet(@PathVariable UUID id) {
        guard.platform(Permission.PLATFORM_READ);
        return console.sheet(id);
    }

    @GetMapping("/licences")
    public List<PlatformConsole.LicenceLine> licences(@RequestParam(required = false) String status,
                                                      @RequestParam(required = false) String q) {
        guard.platform(Permission.PLATFORM_READ);
        return console.licences(status, q);
    }

    @GetMapping("/incidents")
    public List<PlatformConsole.Incident> incidents(@RequestParam(required = false) UUID restaurantId,
                                                    @RequestParam(required = false) LocalDate from,
                                                    @RequestParam(required = false) LocalDate to) {
        guard.platform(Permission.PLATFORM_READ);
        return console.incidents(restaurantId, from, to);
    }

    // ---- Evolvit IT accounts (SUP-06)

    @GetMapping("/staff")
    public List<PlatformConsole.UserLine> staff() {
        guard.platform(Permission.PLATFORM_MANAGE);
        return console.staff();
    }

    @PostMapping("/staff")
    @ResponseStatus(HttpStatus.CREATED)
    public PlatformConsole.UserLine createStaff(@Valid @RequestBody NewStaff req) {
        guard.platform(Permission.PLATFORM_MANAGE);
        return console.createStaff(req.username(), req.fullName(), req.password(), req.role());
    }

    @PostMapping("/staff/{id}/deactivate")
    public PlatformConsole.UserLine deactivateStaff(@PathVariable UUID id, @Valid @RequestBody Reason req) {
        return console.setStaffActive(guard.platform(Permission.PLATFORM_MANAGE), id, false, req.reason());
    }

    @PostMapping("/staff/{id}/activate")
    public PlatformConsole.UserLine activateStaff(@PathVariable UUID id, @Valid @RequestBody Reason req) {
        return console.setStaffActive(guard.platform(Permission.PLATFORM_MANAGE), id, true, req.reason());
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

    /** Licence type and sale price (SUP-13). */
    @PutMapping("/restaurants/{id}/licence/terms")
    public RestaurantView setLicenceTerms(@PathVariable UUID id, @Valid @RequestBody LicenceTerms req) {
        guard.platform(Permission.PLATFORM_MANAGE);
        return view(platform.setLicenceTerms(id, req.kind(), req.price(), req.reason()));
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
        return view(platform.setSubscription(id, feature, req.status(), req.endsOn(), req.price(), req.startsOn(), req.reason()));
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
            l == null ? null : l.getKind(), l == null ? null : l.getPrice(),
            o.subscriptions().stream().map(s -> new SubscriptionView(s.getFeatureCode(), s.getStatus(), s.getEndsOn(),
                s.getPrice(), s.getStartsOn())).toList(),
            r.getCreatedAt());
    }
}
