package com.horeca.pos.identity;

import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties(prefix = "pos")
public record PosProperties(Jwt jwt, Login login, Bootstrap bootstrap) {
    public record Jwt(String secret, int ttlHours) {}
    public record Login(int maxFailures, int lockMinutes) {}
    public record Bootstrap(String superAdminPassword) {}
}
