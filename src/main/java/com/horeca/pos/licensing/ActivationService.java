package com.horeca.pos.licensing;

import com.horeca.pos.audit.AuditService;
import com.horeca.pos.common.ApiException;
import com.horeca.pos.common.ErrorCode;
import com.horeca.pos.identity.Actor;
import com.horeca.pos.platform.Restaurant;
import com.horeca.pos.platform.RestaurantRepository;
import java.time.Instant;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Activation of a restaurant's licence with the code Evolvit IT gave the manager
 * (UC-01, AT-15, AT-17).
 */
@Service
public class ActivationService {

    private final ActivationCodeRepository codes;
    private final LicenceRepository licences;
    private final RestaurantRepository restaurants;
    private final AuditService audit;

    public ActivationService(ActivationCodeRepository codes, LicenceRepository licences,
                             RestaurantRepository restaurants, AuditService audit) {
        this.codes = codes;
        this.licences = licences;
        this.restaurants = restaurants;
        this.audit = audit;
    }

    /**
     * Consumes the code and activates the licence. The code must be unused, unexpired and
     * issued for the manager's own restaurant. Every refusal gets the same answer, so codes
     * cannot be probed, and is logged with its real cause.
     */
    @Transactional
    public Licence activate(Actor manager, String code) {
        String hash = CodeGenerator.hash(code);
        Instant now = Instant.now();
        int consumed = codes.consume(hash, manager.restaurantId(), manager.userId(), now,
            ActivationCode.Status.ISSUED, ActivationCode.Status.USED);
        if (consumed != 1) {
            audit.refused(manager.restaurantId(), "LICENCE_ACTIVATE", "activation_code", null,
                refusalCause(hash, manager, now));
            throw new ApiException(ErrorCode.LICENSE_INVALID, "Invalid or already used activation code");
        }
        Licence licence = licences.findByRestaurantId(manager.restaurantId()).orElseThrow();
        licence.setStatus(Licence.Status.ACTIVE);
        licence.setActivatedAt(now);
        Restaurant restaurant = restaurants.findById(manager.restaurantId()).orElseThrow();
        if (restaurant.getStatus() == Restaurant.Status.PENDING_ACTIVATION) {
            // A suspended restaurant stays suspended: only Evolvit IT lifts a suspension.
            restaurant.setStatus(Restaurant.Status.ACTIVE);
        }
        audit.ok(manager.restaurantId(), "LICENCE_ACTIVATE", "licence", licence.getId(), null);
        return licence;
    }

    /** The real reason a code was refused, for the audit journal only. */
    private String refusalCause(String hash, Actor manager, Instant now) {
        return codes.findByCodeHash(hash).map(c -> {
            if (!c.getRestaurantId().equals(manager.restaurantId())) {
                return "code of another restaurant";
            }
            if (c.getStatus() != ActivationCode.Status.ISSUED) {
                return "code " + c.getStatus().name().toLowerCase();
            }
            if (c.getExpiresAt() != null && !c.getExpiresAt().isAfter(now)) {
                return "code expired";
            }
            return "concurrent use";
        }).orElse("unknown code");
    }
}
