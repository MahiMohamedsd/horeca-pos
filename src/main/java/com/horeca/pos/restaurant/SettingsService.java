package com.horeca.pos.restaurant;

import com.horeca.pos.audit.AuditService;
import com.horeca.pos.common.ApiException;
import com.horeca.pos.identity.AccessGuard;
import com.horeca.pos.identity.Actor;
import com.horeca.pos.licensing.LicenceRepository;
import com.horeca.pos.licensing.Licence;
import com.horeca.pos.platform.Restaurant;
import com.horeca.pos.platform.RestaurantRepository;
import com.horeca.pos.licensing.SubscriptionRepository;
import java.time.LocalDate;
import java.util.List;
import java.util.Set;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Restaurant profile, branding and regional settings (FR-ADM-01, FR-ADM-02). */
@Service
public class SettingsService {

    /** Payment methods a restaurant can offer. */
    public static final Set<String> PAYMENT_METHODS = Set.of("CASH", "CARD", "QR");

    /** What every app needs at start-up: who the restaurant is and what it may use. */
    public record Summary(Restaurant restaurant, Licence licence, List<String> activeFeatures) {}

    private final RestaurantRepository restaurants;
    private final LicenceRepository licences;
    private final SubscriptionRepository subscriptions;
    private final AuditService audit;

    public SettingsService(RestaurantRepository restaurants, LicenceRepository licences,
                           SubscriptionRepository subscriptions, AuditService audit) {
        this.restaurants = restaurants;
        this.licences = licences;
        this.subscriptions = subscriptions;
        this.audit = audit;
    }

    @Transactional(readOnly = true)
    public Summary summary(Actor staff) {
        Restaurant r = restaurants.findById(staff.restaurantId()).orElseThrow();
        LocalDate today = LocalDate.now();
        List<String> active = subscriptions.findByRestaurantId(r.getId()).stream()
            .filter(s -> s.isUsableOn(today)).map(s -> s.getFeatureCode()).sorted().toList();
        return new Summary(r, licences.findByRestaurantId(r.getId()).orElseThrow(), active);
    }

    /**
     * Saves the whole profile. Payment methods are upper-cased and de-duplicated; the
     * currency stays DZD in V1.
     */
    @Transactional
    public Restaurant update(Actor manager, String name, String address, String phone, String logoUrl,
                             String primaryColor, String language, List<String> paymentMethods, String receiptFooter) {
        List<String> methods = paymentMethods.stream().map(String::toUpperCase).distinct().toList();
        if (!PAYMENT_METHODS.containsAll(methods)) {
            throw ApiException.invalid("Payment methods are CASH, CARD and QR");
        }
        Restaurant r = restaurants.findById(manager.restaurantId()).orElseThrow();
        r.updateProfile(name.trim(), address, phone, logoUrl, primaryColor, language, String.join(",", methods), receiptFooter);
        audit.ok(manager.restaurantId(), "SETTINGS_UPDATE", "restaurant", r.getId(), null);
        return r;
    }
}
