package com.horeca.pos.notification;

import com.horeca.pos.common.ApiException;
import com.horeca.pos.common.ErrorCode;
import com.horeca.pos.identity.AccessGuard;
import com.horeca.pos.identity.Actor;
import com.horeca.pos.identity.Permission;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

/**
 * Notification history and read state (NOT-02). Open to every restaurant account; managers also
 * see manager-only alerts. Requires the NOTIFICATIONS feature of the subscription.
 */
@RestController
@RequestMapping("/api/notifications")
public class NotificationController {

    /** Subscription feature that enables notifications. */
    static final String FEATURE = "NOTIFICATIONS";

    public record Page(int unread, List<NotificationService.View> items) {}

    private final AccessGuard guard;
    private final NotificationService service;

    public NotificationController(AccessGuard guard, NotificationService service) {
        this.guard = guard;
        this.service = service;
    }

    @GetMapping
    public Page list(@RequestParam(defaultValue = "false") boolean unread, @RequestParam(defaultValue = "50") int limit) {
        Actor a = user();
        return new Page(service.unread(a), service.list(a, unread, limit));
    }

    @PostMapping("/{id}/read")
    public ResponseEntity<Void> read(@PathVariable UUID id) {
        service.markRead(user(), id);
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/read-all")
    public Map<String, Integer> readAll() {
        return Map.of("marked", service.markAllRead(user()));
    }

    /** Any restaurant account, provided the restaurant subscribed to notifications. */
    private Actor user() {
        Actor a = guard.restaurantAny(Permission.ORDER_TAKE, Permission.CASH_OPERATE, Permission.BACK_OFFICE);
        if (!guard.isFeatureActive(a.restaurantId(), FEATURE, LocalDate.now(ZoneId.of("Africa/Algiers")))) {
            throw new ApiException(ErrorCode.FEATURE_UNAVAILABLE, "Feature not included: " + FEATURE);
        }
        return a;
    }
}
