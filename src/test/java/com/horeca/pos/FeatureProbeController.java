package com.horeca.pos;

import com.horeca.pos.identity.AccessGuard;
import com.horeca.pos.identity.Permission;
import java.util.Map;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RestController;

/** Test-only endpoint standing in for a feature-gated operation (stock, QR payment...). */
@RestController
class FeatureProbeController {
    private final AccessGuard guard;

    FeatureProbeController(AccessGuard guard) {
        this.guard = guard;
    }

    @GetMapping("/api/test/feature/{code}")
    Map<String, String> probe(@PathVariable String code) {
        guard.restaurant(Permission.RESTAURANT_VIEW, code);
        return Map.of("ok", code);
    }
}
