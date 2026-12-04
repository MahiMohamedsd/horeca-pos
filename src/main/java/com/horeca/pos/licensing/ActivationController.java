package com.horeca.pos.licensing;

import com.horeca.pos.identity.AccessGuard;
import com.horeca.pos.identity.Permission;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import java.time.Instant;
import java.time.LocalDate;
import org.springframework.web.bind.annotation.*;

/** The manager enters the activation code; allowed before the licence is active. */
@RestController
@RequestMapping("/api/activation")
public class ActivationController {

    public record ActivateRequest(@NotBlank String code) {}

    public record ActivateResponse(String licenceStatus, LocalDate validUntil, Instant activatedAt) {}

    private final AccessGuard guard;
    private final ActivationService activation;

    public ActivationController(AccessGuard guard, ActivationService activation) {
        this.guard = guard;
        this.activation = activation;
    }

    @PostMapping
    public ActivateResponse activate(@Valid @RequestBody ActivateRequest req) {
        Licence l = activation.activate(guard.restaurantWithoutLicence(Permission.LICENCE_ACTIVATE), req.code());
        return new ActivateResponse(l.getStatus().name(), l.getValidUntil(), l.getActivatedAt());
    }
}
