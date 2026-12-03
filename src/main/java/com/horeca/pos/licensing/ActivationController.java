package com.horeca.pos.licensing;

import com.horeca.pos.audit.AuditService;
import com.horeca.pos.common.ApiException;
import com.horeca.pos.common.ErrorCode;
import com.horeca.pos.identity.AccessGuard;
import com.horeca.pos.identity.Actor;
import com.horeca.pos.identity.Permission;
import com.horeca.pos.platform.Restaurant;
import com.horeca.pos.platform.RestaurantRepository;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import java.time.Instant;
import java.time.LocalDate;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

/** The restaurant manager enters the code Evolvit IT gave them (AT-15, AT-17). */
@RestController
@RequestMapping("/api/activation")
public class ActivationController {

    public record ActivateRequest(@NotBlank String code) {}
    public record ActivateResponse(String licenceStatus, LocalDate validUntil, Instant activatedAt) {}

    private final AccessGuard guard;
    private final ActivationCodeRepository codes;
    private final LicenceRepository licences;
    private final RestaurantRepository restaurants;
    private final AuditService audit;

    public ActivationController(AccessGuard guard, ActivationCodeRepository codes, LicenceRepository licences,
                                RestaurantRepository restaurants, AuditService audit) {
        this.guard = guard;
        this.codes = codes;
        this.licences = licences;
        this.restaurants = restaurants;
        this.audit = audit;
    }

    @PostMapping
    @Transactional
    public ActivateResponse activate(@Valid @RequestBody ActivateRequest req) {
        Actor me = guard.restaurantWithoutLicence(Permission.LICENCE_ACTIVATE);
        String hash = CodeGenerator.hash(req.code());
        Instant now = Instant.now();
        int consumed = codes.consume(hash, me.restaurantId(), me.userId(), now,
            ActivationCode.Status.ISSUED, ActivationCode.Status.USED);
        if (consumed != 1) {
            audit.refused(me.restaurantId(), "LICENCE_ACTIVATE", "activation_code", null, whyRefused(hash, me, now));
            // Same answer whatever the reason, so codes can't be probed.
            throw new ApiException(ErrorCode.LICENSE_INVALID, "Invalid or already used activation code");
        }
        Licence licence = licences.findByRestaurantId(me.restaurantId()).orElseThrow();
        licence.setStatus(Licence.Status.ACTIVE);
        licence.setActivatedAt(now);
        Restaurant r = restaurants.findById(me.restaurantId()).orElseThrow();
        if (r.getStatus() == Restaurant.Status.PENDING_ACTIVATION) {
            r.setStatus(Restaurant.Status.ACTIVE);
        }
        audit.ok(me.restaurantId(), "LICENCE_ACTIVATE", "licence", licence.getId(), null);
        return new ActivateResponse(licence.getStatus().name(), licence.getValidUntil(), now);
    }

    private String whyRefused(String hash, Actor me, Instant now) {
        return codes.findByCodeHash(hash).map(c -> {
            if (!c.getRestaurantId().equals(me.restaurantId())) return "code of another restaurant";
            if (c.getStatus() != ActivationCode.Status.ISSUED) return "code " + c.getStatus().name().toLowerCase();
            if (c.getExpiresAt() != null && !c.getExpiresAt().isAfter(now)) return "code expired";
            return "concurrent use";
        }).orElse("unknown code");
    }
}
