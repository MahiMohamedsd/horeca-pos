package com.horeca.pos.restaurant;

import com.horeca.pos.audit.AuditService;
import com.horeca.pos.common.ApiException;
import com.horeca.pos.common.ErrorCode;
import com.horeca.pos.identity.*;
import com.horeca.pos.platform.Restaurant;
import com.horeca.pos.platform.RestaurantRepository;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.util.*;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

/** Restaurant profile, branding and regional settings (FR-ADM-01, 02), cashier role (FR-ADM-04). */
@RestController
@RequestMapping("/api")
public class SettingsController {
    private static final Set<String> METHODS = Set.of("CASH", "CARD", "QR");

    public record Settings(@NotBlank @Size(max = 120) String name, @Size(max = 300) String address,
                           @Size(max = 40) String phone, @Size(max = 500) String logoUrl,
                           @Pattern(regexp = "#[0-9a-fA-F]{6}") String primaryColor,
                           @NotNull @Pattern(regexp = "fr|en|ar") String defaultLanguage,
                           @NotEmpty List<String> paymentMethods, @Size(max = 500) String receiptFooter) {}
    public record SettingsView(String name, String address, String phone, String logoUrl, String primaryColor,
                               String defaultLanguage, String currency, List<String> paymentMethods,
                               String receiptFooter) {}
    public record CashierRole(@NotNull Boolean canCash) {}

    private final AccessGuard guard;
    private final RestaurantRepository restaurants;
    private final AppUserRepository users;
    private final AuditService audit;

    public SettingsController(AccessGuard guard, RestaurantRepository restaurants, AppUserRepository users,
                              AuditService audit) {
        this.guard = guard;
        this.restaurants = restaurants;
        this.users = users;
        this.audit = audit;
    }

    /** Every staff member reads it: the apps need the logo, colours, language and payment methods. */
    @GetMapping("/restaurant/settings")
    @Transactional(readOnly = true)
    public SettingsView get() {
        Actor me = guard.restaurant(Permission.RESTAURANT_VIEW);
        return view(restaurants.findById(me.restaurantId()).orElseThrow());
    }

    @PutMapping("/restaurant/settings")
    @Transactional
    public SettingsView put(@Valid @RequestBody Settings req) {
        Actor me = guard.restaurant(Permission.SETUP_MANAGE);
        List<String> methods = req.paymentMethods().stream().map(String::toUpperCase).distinct().toList();
        if (!METHODS.containsAll(methods)) {
            throw new ApiException(ErrorCode.VALIDATION_FAILED, "Payment methods are CASH, CARD and QR");
        }
        Restaurant r = restaurants.findById(me.restaurantId()).orElseThrow();
        r.updateProfile(req.name().trim(), req.address(), req.phone(), req.logoUrl(), req.primaryColor(),
            req.defaultLanguage(), String.join(",", methods), req.receiptFooter());
        audit.ok(me.restaurantId(), "SETTINGS_UPDATE", "restaurant", r.getId(), null);
        return view(r);
    }

    @PutMapping("/users/{id}/cashier")
    @Transactional
    public Map<String, Object> cashier(@PathVariable UUID id, @Valid @RequestBody CashierRole req) {
        Actor me = guard.restaurant(Permission.USERS_MANAGE);
        AppUser u = users.findByIdAndRestaurantId(id, me.restaurantId()).orElseThrow(ApiException::notFound);
        if (u.getRole() != Role.MANAGER) {
            throw new ApiException(ErrorCode.VALIDATION_FAILED, "Only a manager account can add the cashier role");
        }
        u.setCanCash(req.canCash());
        audit.ok(me.restaurantId(), "USER_CASHIER_ROLE", "user", u.getId(), String.valueOf(req.canCash()));
        return Map.of("id", u.getId(), "canCash", u.isCanCash());
    }

    private static SettingsView view(Restaurant r) {
        return new SettingsView(r.getName(), r.getAddress(), r.getPhone(), r.getLogoUrl(), r.getPrimaryColor(),
            r.getDefaultLanguage(), r.getCurrency(), List.of(r.getPaymentMethods().split(",")), r.getReceiptFooter());
    }
}
