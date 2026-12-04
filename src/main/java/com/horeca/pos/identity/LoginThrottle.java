package com.horeca.pos.identity;

import java.time.Duration;
import java.time.Instant;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.stereotype.Component;

/**
 * Locks a username after too many wrong passwords (NFR-P05, "limite de tentatives").
 *
 * <p>State is kept in memory, which is enough for the single backend instance of V1.
 * With several instances it must move to a shared store.
 */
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

    /** Whether the username is currently locked. */
    public boolean isLocked(String username) {
        State s = states.get(username);
        return s != null && s.lockedUntil() != null && Instant.now().isBefore(s.lockedUntil());
    }

    /** Counts a wrong password; the count restarts after an expired lock. */
    public void failed(String username) {
        states.compute(username, (k, s) -> {
            boolean fresh = s == null || (s.lockedUntil() != null && Instant.now().isAfter(s.lockedUntil()));
            int n = fresh ? 1 : s.failures() + 1;
            return new State(n, n >= maxFailures ? Instant.now().plus(lock) : null);
        });
    }

    /** Forgets past failures after a successful login. */
    public void succeeded(String username) {
        states.remove(username);
    }

    /** Clears every lock (tests and administrative reset). */
    public void clear() {
        states.clear();
    }
}
