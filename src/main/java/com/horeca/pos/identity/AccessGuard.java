package com.horeca.pos.identity;

import com.horeca.pos.common.ApiException;
import com.horeca.pos.common.ErrorCode;
import com.horeca.pos.licensing.LicenceRepository;
import com.horeca.pos.licensing.SubscriptionRepository;
import com.horeca.pos.platform.Restaurant;
import com.horeca.pos.platform.RestaurantRepository;
import java.time.LocalDate;
import java.util.UUID;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.stereotype.Component;

/**
 * The backend rights check. Every protected operation calls one of its methods first, and
 * the checks run in the order fixed by the CDC:
 * <ol>
 *   <li><b>tenant</b>: who the caller is and which restaurant they belong to;</li>
 *   <li><b>licence</b>: the restaurant and its base licence are active and not expired;</li>
 *   <li><b>feature</b>: the optional feature is subscribed, when the operation needs one;</li>
 *   <li><b>role</b>: the caller's role holds the permission.</li>
 * </ol>
 * The account, restaurant, licence and subscription are read from the database on every
 * call, so a suspension or a deactivated account applies immediately, not when the token
 * expires (AT-18, AT-19).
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

    /** The signed-in account, refused if missing or deactivated. */
    public AppUser currentUser() {
        if (!(SecurityContextHolder.getContext().getAuthentication() instanceof JwtAuthenticationToken t)) {
            throw new ApiException(ErrorCode.UNAUTHENTICATED, "Not signed in");
        }
        return users.findById(UUID.fromString(t.getToken().getSubject()))
            .filter(AppUser::isActive)
            .orElseThrow(() -> new ApiException(ErrorCode.UNAUTHENTICATED, "Account disabled"));
    }

    /** Checks an Evolvit IT platform operation. */
    public Actor platform(Permission permission) {
        AppUser u = currentUser();
        if (!u.getRole().isPlatform() || !permission.grantedTo(u)) {
            throw new ApiException(ErrorCode.ACCESS_DENIED, "Not allowed");
        }
        return actor(u);
    }

    /** Checks a restaurant operation that needs an active licence. */
    public Actor restaurant(Permission permission) {
        return restaurant(permission, null);
    }

    /**
     * Checks a restaurant operation that needs an active licence and, when {@code feature}
     * is not null, an active subscription to that optional feature.
     */
    public Actor restaurant(Permission permission, String feature) {
        AppUser u = tenantUser();
        LocalDate today = LocalDate.now();
        Restaurant r = restaurants.findById(u.getRestaurantId()).orElseThrow(ApiException::notFound);
        if (!isOperating(r.getId())) {
            throw new ApiException(ErrorCode.LICENSE_INVALID, "Licence not active for this restaurant");
        }
        if (feature != null && !isFeatureActive(r.getId(), feature, today)) {
            throw new ApiException(ErrorCode.FEATURE_UNAVAILABLE, "Feature not included: " + feature);
        }
        return requirePermission(u, permission);
    }

    /**
     * Checks a restaurant operation open to holders of any of the given permissions, for
     * example the bill screens, used both by servers and by whoever runs the till.
     */
    public Actor restaurantAny(Permission... permissions) {
        Actor actor = null;
        ApiException refusal = null;
        for (Permission p : permissions) {
            try {
                actor = restaurant(p);
                break;
            } catch (ApiException e) {
                if (e.code != ErrorCode.ACCESS_DENIED) {
                    throw e; // licence or tenant problems are not hidden by the next permission
                }
                refusal = e;
            }
        }
        if (actor == null) {
            throw refusal != null ? refusal : new ApiException(ErrorCode.ACCESS_DENIED, "Not allowed");
        }
        return actor;
    }

    /** Checks a restaurant operation allowed before the licence is active: the activation itself. */
    public Actor restaurantWithoutLicence(Permission permission) {
        return requirePermission(tenantUser(), permission);
    }

    /**
     * Whether a restaurant may work today: active account and usable licence. Used by the
     * signed-in checks above and by the public pages (table QR), which have no user.
     */
    public boolean isOperating(UUID restaurantId) {
        LocalDate today = LocalDate.now();
        return restaurants.findById(restaurantId).filter(r -> r.getStatus() == Restaurant.Status.ACTIVE).isPresent()
            && licences.findByRestaurantId(restaurantId).map(l -> l.isUsableOn(today)).orElse(false);
    }

    /** Whether a restaurant currently has an optional feature; used to adapt behaviour, not to refuse. */
    public boolean isFeatureActive(UUID restaurantId, String feature, LocalDate day) {
        return subscriptions.findByRestaurantIdAndFeatureCode(restaurantId, feature)
            .map(s -> s.isUsableOn(day)).orElse(false);
    }

    private AppUser tenantUser() {
        AppUser u = currentUser();
        if (u.getRole().isPlatform() || u.getRestaurantId() == null) {
            // Evolvit IT staff do not act inside a restaurant; any support access is DEC-04.
            throw new ApiException(ErrorCode.ACCESS_DENIED, "Not allowed");
        }
        return u;
    }

    private static Actor requirePermission(AppUser u, Permission permission) {
        if (!permission.grantedTo(u)) {
            throw new ApiException(ErrorCode.ACCESS_DENIED, "Not allowed");
        }
        return actor(u);
    }

    private static Actor actor(AppUser u) {
        return new Actor(u.getId(), u.getUsername(), u.getRole(), u.isCanCash(), u.getRestaurantId());
    }
}
