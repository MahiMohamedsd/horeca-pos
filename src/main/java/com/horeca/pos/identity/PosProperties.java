package com.horeca.pos.identity;

import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Application settings under the {@code pos.} prefix (see application.yml).
 *
 * @param jwt       token signing settings
 * @param login     failed-login lock settings
 * @param bootstrap first-start settings
 * @param publicUrl base URL of the customer QR page, printed into table QR codes
 */
@ConfigurationProperties(prefix = "pos")
public record PosProperties(Jwt jwt, Login login, Bootstrap bootstrap, String publicUrl) {

    /**
     * @param secret   HMAC key, at least 32 bytes; required
     * @param ttlHours token lifetime, one working shift by default
     */
    public record Jwt(String secret, int ttlHours) {}

    /**
     * @param maxFailures wrong passwords allowed before the lock
     * @param lockMinutes how long the lock lasts
     */
    public record Login(int maxFailures, int lockMinutes) {}

    /** @param superAdminPassword when set and no Super Admin exists, one is created at start-up */
    public record Bootstrap(String superAdminPassword) {}
}
