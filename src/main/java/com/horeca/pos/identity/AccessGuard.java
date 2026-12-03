package com.horeca.pos.identity;

import com.horeca.pos.common.ApiException;
import com.horeca.pos.common.ErrorCode;
import com.horeca.pos.licensing.LicenceRepository;
import com.horeca.pos.licensing.SubscriptionRepository;
import com.horeca.pos.licensing.Licence;
import com.horeca.pos.licensing.Subscription;
import com.horeca.pos.platform.Restaurant;
import com.horeca.pos.platform.RestaurantRepository;
import java.time.LocalDate;
import java.util.UUID;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.stereotype.Component;

/**
 * The backend rights check, in the order the CDC fixes:
 * 1. who you are and which restaurant you belong to (tenant),
 * 2. the restaurant and its base licence are active,
 * 3. the optional feature is subscribed, when the operation needs one,
 * 4. your role has the permission.
 * The state is read from the database on every call, so a suspension applies at once,
 * not when the token expires.
 */
@Component
public class AccessGuard {
    private final AppUserRepository users;
    private final RestaurantRepository restaurants;
    private final LicenceRepository licences;
    private final SubscriptionRepository subscriptions;

    public AccessGuard(AppUserRepository users, RestaurantRepository restaurants,
                       LicenceRepository licences, SubscriptionRepository subscriptions) {
        this.users = users;
        this.restaurants = restaurants;
        this.licences = licences;
        this.subscriptions = subscriptions;
    }

    public AppUser currentUser() {
        if (!(SecurityContextHolder.getContext().getAuthentication() instanceof JwtAuthenticationToken t)) {
            throw new ApiException(ErrorCode.UNAUTHENTICATED, "Not signed in");
        }
        return users.findById(UUID.fromString(t.getToken().getSubject()))
            .filter(AppUser::isActive)
            .orElseThrow(() -> new ApiException(ErrorCode.UNAUTHENTICATED, "Account disabled"));
    }

    /** Evolvit IT operations. */
    public Actor platform(Permission permission) {
        AppUser u = currentUser();
        if (!u.getRole().isPlatform() || !permission.grantedTo(u.getRole())) {
            throw new ApiException(ErrorCode.ACCESS_DENIED, "Not allowed");
        }
        return actor(u);
    }

    /** Restaurant operation that needs an active licence. */
    public Actor restaurant(Permission permission) {
        return restaurant(permission, null);
    }

    /** Restaurant operation that needs an active licence and, if given, an optional feature. */
    public Actor restaurant(Permission permission, String feature) {
        AppUser u = tenantUser();
        LocalDate today = LocalDate.now();
        Restaurant r = restaurants.findById(u.getRestaurantId()).orElseThrow(ApiException::notFound);
        boolean licensed = r.getStatus() == Restaurant.Status.ACTIVE
            && licences.findByRestaurantId(r.getId()).map(l -> l.isUsableOn(today)).orElse(false);
        if (!licensed) {
            throw new ApiException(ErrorCode.LICENSE_INVALID, "Licence not active for this restaurant");
        }
        if (feature != null && !subscriptions.findByRestaurantIdAndFeatureCode(r.getId(), feature)
                .map(s -> s.isUsableOn(today)).orElse(false)) {
            throw new ApiException(ErrorCode.FEATURE_UNAVAILABLE, "Feature not included: " + feature);
        }
        return requireRole(u, permission);
    }

    /** Restaurant operation allowed before the licence is active (activation itself). */
    public Actor restaurantWithoutLicence(Permission permission) {
        return requireRole(tenantUser(), permission);
    }

    private AppUser tenantUser() {
        AppUser u = currentUser();
        if (u.getRole().isPlatform() || u.getRestaurantId() == null) {
            // Evolvit IT staff do not act inside a restaurant (DEC-04 decides any support access).
            throw new ApiException(ErrorCode.ACCESS_DENIED, "Not allowed");
        }
        return u;
    }

    private static Actor requireRole(AppUser u, Permission permission) {
        if (!permission.grantedTo(u.getRole())) {
            throw new ApiException(ErrorCode.ACCESS_DENIED, "Not allowed");
        }
        return actor(u);
    }

    private static Actor actor(AppUser u) {
        return new Actor(u.getId(), u.getUsername(), u.getRole(), u.getRestaurantId());
    }
}
