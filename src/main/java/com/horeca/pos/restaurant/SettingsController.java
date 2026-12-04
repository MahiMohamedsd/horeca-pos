package com.horeca.pos.restaurant;

import com.horeca.pos.identity.AccessGuard;
import com.horeca.pos.identity.Permission;
import com.horeca.pos.platform.Restaurant;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import org.springframework.web.bind.annotation.*;

/** The restaurant as seen by its own staff, and its settings. */
@RestController
@RequestMapping("/api/restaurant")
public class SettingsController {

    public record Settings(@NotBlank @Size(max = 120) String name, @Size(max = 300) String address,
                           @Size(max = 40) String phone, @Size(max = 500) String logoUrl,
                           @Pattern(regexp = "#[0-9a-fA-F]{6}") String primaryColor,
                           @NotNull @Pattern(regexp = "fr|en|ar") String defaultLanguage,
                           @NotEmpty List<String> paymentMethods, @Size(max = 500) String receiptFooter) {}

    public record SettingsView(String name, String address, String phone, String logoUrl, String primaryColor,
                               String defaultLanguage, String currency, List<String> paymentMethods,
                               String receiptFooter) {}

    public record MyRestaurant(UUID id, String name, Restaurant.Status status, String licenceStatus,
                               LocalDate licenceValidUntil, List<String> features, SettingsView settings) {}

    private final AccessGuard guard;
    private final SettingsService settings;

    public SettingsController(AccessGuard guard, SettingsService settings) {
        this.guard = guard;
        this.settings = settings;
    }

    /** Restaurant, licence state, active options and settings: what every app loads first. */
    @GetMapping
    public MyRestaurant mine() {
        SettingsService.Summary s = settings.summary(guard.restaurant(Permission.RESTAURANT_VIEW));
        Restaurant r = s.restaurant();
        return new MyRestaurant(r.getId(), r.getName(), r.getStatus(), s.licence().getStatus().name(),
            s.licence().getValidUntil(), s.activeFeatures(), view(r));
    }

    @GetMapping("/settings")
    public SettingsView get() {
        return view(settings.summary(guard.restaurant(Permission.RESTAURANT_VIEW)).restaurant());
    }

    @PutMapping("/settings")
    public SettingsView put(@Valid @RequestBody Settings req) {
        return view(settings.update(guard.restaurant(Permission.SETUP_MANAGE), req.name(), req.address(), req.phone(),
            req.logoUrl(), req.primaryColor(), req.defaultLanguage(), req.paymentMethods(), req.receiptFooter()));
    }

    static SettingsView view(Restaurant r) {
        return new SettingsView(r.getName(), r.getAddress(), r.getPhone(), r.getLogoUrl(), r.getPrimaryColor(),
            r.getDefaultLanguage(), r.getCurrency(), List.of(r.getPaymentMethods().split(",")), r.getReceiptFooter());
    }
}
