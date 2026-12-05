package com.horeca.pos.platform;

import com.horeca.pos.audit.AuditService;
import com.horeca.pos.common.ApiException;
import com.horeca.pos.common.Money;
import com.horeca.pos.identity.Actor;
import com.horeca.pos.identity.AppUser;
import com.horeca.pos.identity.AppUserRepository;
import com.horeca.pos.identity.Role;
import com.horeca.pos.licensing.*;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.UUID;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Evolvit IT's operations on restaurants, licences, activation codes and subscriptions.
 * Every change is written to the audit journal with the reason given.
 */
@Service
public class PlatformService {

    /** A restaurant with its commercial state, as shown in the Super Admin console. */
    public record Overview(Restaurant restaurant, Licence licence, List<Subscription> subscriptions) {}

    /** A newly issued activation code. The plain code exists only in this object. */
    public record IssuedCode(String code, Instant expiresAt) {}

    private final RestaurantRepository restaurants;
    private final LicenceRepository licences;
    private final ActivationCodeRepository codes;
    private final FeatureRepository features;
    private final SubscriptionRepository subscriptions;
    private final AppUserRepository users;
    private final PasswordEncoder encoder;
    private final AuditService audit;

    public PlatformService(RestaurantRepository restaurants, LicenceRepository licences,
                           ActivationCodeRepository codes, FeatureRepository features,
                           SubscriptionRepository subscriptions, AppUserRepository users,
                           PasswordEncoder encoder, AuditService audit) {
        this.restaurants = restaurants;
        this.licences = licences;
        this.codes = codes;
        this.features = features;
        this.subscriptions = subscriptions;
        this.users = users;
        this.encoder = encoder;
        this.audit = audit;
    }

    @Transactional(readOnly = true)
    public List<Overview> list() {
        return restaurants.findAllByOrderByCreatedAtDesc().stream().map(this::overview).toList();
    }

    @Transactional(readOnly = true)
    public Overview get(UUID restaurantId) {
        return overview(find(restaurantId));
    }

    /**
     * Creates a restaurant waiting for activation, its (not yet activated) licence and its
     * first manager account.
     */
    @Transactional
    public Overview create(String name, String address, String phone,
                           String managerUsername, String managerFullName, String managerPassword) {
        String username = managerUsername.toLowerCase();
        if (users.existsByUsername(username)) {
            throw ApiException.conflict("Username already taken");
        }
        Restaurant r = restaurants.save(new Restaurant(name.trim(), address, phone));
        licences.save(new Licence(r.getId()));
        users.save(new AppUser(r.getId(), username, managerFullName.trim(), encoder.encode(managerPassword), Role.MANAGER));
        audit.ok(r.getId(), "RESTAURANT_CREATE", "restaurant", r.getId(), null);
        return overview(r);
    }

    /** Suspends a restaurant: staff are refused, nothing is deleted. */
    @Transactional
    public Overview suspend(UUID restaurantId, String reason) {
        Restaurant r = find(restaurantId);
        r.setStatus(Restaurant.Status.SUSPENDED);
        audit.ok(restaurantId, "RESTAURANT_SUSPEND", "restaurant", restaurantId, reason);
        return overview(r);
    }

    /** Lifts a suspension; a restaurant that was never activated goes back to waiting for its code. */
    @Transactional
    public Overview reactivate(UUID restaurantId, String reason) {
        Restaurant r = find(restaurantId);
        boolean everActivated = licences.findByRestaurantId(restaurantId).map(l -> l.getActivatedAt() != null).orElse(false);
        r.setStatus(everActivated ? Restaurant.Status.ACTIVE : Restaurant.Status.PENDING_ACTIVATION);
        audit.ok(restaurantId, "RESTAURANT_REACTIVATE", "restaurant", restaurantId, reason);
        return overview(r);
    }

    /** Issues a new single-use code valid {@code validDays} days; older unused codes stop working. */
    @Transactional
    public IssuedCode issueCode(Actor admin, UUID restaurantId, int validDays) {
        find(restaurantId);
        codes.revokeIssued(restaurantId, ActivationCode.Status.ISSUED, ActivationCode.Status.REVOKED);
        String code = CodeGenerator.newCode();
        Instant expires = Instant.now().plus(validDays, ChronoUnit.DAYS);
        ActivationCode saved = codes.save(new ActivationCode(restaurantId, CodeGenerator.hash(code), expires, admin.userId()));
        audit.ok(restaurantId, "ACTIVATION_CODE_ISSUE", "activation_code", saved.getId(), null);
        return new IssuedCode(code, expires);
    }

    @Transactional
    public Overview suspendLicence(UUID restaurantId, String reason) {
        Licence l = licence(restaurantId);
        if (l.getStatus() != Licence.Status.ACTIVE) {
            throw ApiException.conflict("Only an active licence can be suspended");
        }
        l.setStatus(Licence.Status.SUSPENDED);
        audit.ok(restaurantId, "LICENCE_SUSPEND", "licence", l.getId(), reason);
        return overview(find(restaurantId));
    }

    @Transactional
    public Overview reactivateLicence(UUID restaurantId, String reason) {
        Licence l = licence(restaurantId);
        if (l.getStatus() != Licence.Status.SUSPENDED) {
            throw ApiException.conflict("Only a suspended licence can be reactivated");
        }
        l.setStatus(Licence.Status.ACTIVE);
        audit.ok(restaurantId, "LICENCE_REACTIVATE", "licence", l.getId(), reason);
        return overview(find(restaurantId));
    }

    /** Sets the licence's last valid day (null = no end date). */
    @Transactional
    public Overview setLicenceValidity(UUID restaurantId, LocalDate validUntil, String reason) {
        Licence l = licence(restaurantId);
        l.setValidUntil(validUntil);
        audit.okWithDetails(restaurantId, "LICENCE_VALIDITY", "licence", l.getId(), reason, String.valueOf(validUntil));
        return overview(find(restaurantId));
    }

    /** Records the licence's commercial type and sale price (SUP-13). */
    @Transactional
    public Overview setLicenceTerms(UUID restaurantId, String kind, BigDecimal price, String reason) {
        Licence l = licence(restaurantId);
        String before = l.getKind() + " " + l.getPrice();
        l.setKind(kind.trim().toUpperCase());
        l.setPrice(price == null ? null : Money.of(price));
        audit.okWithDetails(restaurantId, "LICENCE_TERMS", "licence", l.getId(), reason,
            before + " -> " + l.getKind() + " " + l.getPrice());
        return overview(find(restaurantId));
    }

    @Transactional(readOnly = true)
    public List<Feature> features() {
        return features.findAll();
    }

    /** Turns an optional feature on or off, or renews it. The base licence and data are untouched. */
    @Transactional
    public Overview setSubscription(UUID restaurantId, String featureCode, Subscription.Status status,
                                    LocalDate endsOn, String reason) {
        return setSubscription(restaurantId, featureCode, status, endsOn, null, null, reason);
    }

    /** Same, also recording the tariff and the start of the period when given (SUP-18). */
    @Transactional
    public Overview setSubscription(UUID restaurantId, String featureCode, Subscription.Status status,
                                    LocalDate endsOn, BigDecimal price, LocalDate startsOn, String reason) {
        find(restaurantId);
        features.findById(featureCode).orElseThrow(ApiException::notFound);
        Subscription s = subscriptions.findByRestaurantIdAndFeatureCode(restaurantId, featureCode)
            .orElseGet(() -> new Subscription(restaurantId, featureCode));
        s.change(status, endsOn);
        s.terms(price, startsOn);
        subscriptions.save(s);
        audit.okWithDetails(restaurantId, "SUBSCRIPTION_" + status, "subscription", featureCode, reason,
            "endsOn=" + endsOn + (price == null ? "" : ", price=" + price) + (startsOn == null ? "" : ", startsOn=" + startsOn));
        return overview(find(restaurantId));
    }

    private Restaurant find(UUID id) {
        return restaurants.findById(id).orElseThrow(ApiException::notFound);
    }

    private Licence licence(UUID restaurantId) {
        return licences.findByRestaurantId(restaurantId).orElseThrow(ApiException::notFound);
    }

    private Overview overview(Restaurant r) {
        return new Overview(r, licences.findByRestaurantId(r.getId()).orElse(null), subscriptions.findByRestaurantId(r.getId()));
    }
}
