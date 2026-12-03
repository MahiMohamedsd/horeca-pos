package com.horeca.pos.identity;

import java.time.Duration;
import java.time.Instant;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.stereotype.Component;

/** Limits wrong passwords per username (NFR-P05). In memory: one backend instance in V1. */
@Component
public class LoginThrottle {
    private record State(int failures, Instant lockedUntil) {}

    private final ConcurrentHashMap<String, State> states = new ConcurrentHashMap<>();
    private final int maxFailures;
    private final Duration lock;

    public LoginThrottle(PosProperties props) {
        this.maxFailures = props.login() == null ? 5 : props.login().maxFailures();
        this.lock = Duration.ofMinutes(props.login() == null ? 15 : props.login().lockMinutes());
    }

    public boolean isLocked(String username) {
        State s = states.get(username);
        return s != null && s.lockedUntil() != null && Instant.now().isBefore(s.lockedUntil());
    }

    public void failed(String username) {
        states.compute(username, (k, s) -> {
            int n = (s == null || (s.lockedUntil() != null && Instant.now().isAfter(s.lockedUntil()))) ? 1 : s.failures() + 1;
            return new State(n, n >= maxFailures ? Instant.now().plus(lock) : null);
        });
    }

    public void succeeded(String username) {
        states.remove(username);
    }

    public void clear() {
        states.clear();
    }
}
