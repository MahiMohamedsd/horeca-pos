package com.horeca.pos.realtime;

import com.horeca.pos.identity.AccessGuard;
import com.horeca.pos.identity.Actor;
import com.horeca.pos.identity.Permission;
import com.horeca.pos.identity.SecurityConfig;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

/**
 * The live-update stream. Browsers connect with
 * {@code new EventSource("/api/events?access_token=...")}; see {@link SecurityConfig#tokenResolver()}.
 */
@RestController
public class RealtimeController {

    private final AccessGuard guard;
    private final RealtimeHub hub;

    public RealtimeController(AccessGuard guard, RealtimeHub hub) {
        this.guard = guard;
        this.hub = hub;
    }

    @GetMapping(path = SecurityConfig.EVENTS_PATH, produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    public SseEmitter events() {
        Actor staff = guard.restaurantAny(Permission.ORDER_TAKE, Permission.CASH_OPERATE, Permission.BACK_OFFICE);
        return hub.open(staff.restaurantId());
    }
}
