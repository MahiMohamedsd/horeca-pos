package com.horeca.pos.identity;

import com.nimbusds.jose.jwk.source.ImmutableSecret;
import java.nio.charset.StandardCharsets;
import javax.crypto.SecretKey;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.config.Customizer;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.crypto.factory.PasswordEncoderFactories;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.oauth2.jose.jws.MacAlgorithm;
import jakarta.servlet.DispatcherType;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.server.resource.web.BearerTokenResolver;
import org.springframework.security.oauth2.server.resource.web.DefaultBearerTokenResolver;
import org.springframework.security.oauth2.jwt.JwtEncoder;
import org.springframework.security.oauth2.jwt.NimbusJwtDecoder;
import org.springframework.security.oauth2.jwt.NimbusJwtEncoder;
import org.springframework.security.web.SecurityFilterChain;

/**
 * HTTP security: stateless bearer tokens (HS256 JWT) for staff, and a handful of public
 * endpoints (login, health, the customer QR page API and the print bridge, which carry their
 * own secret tokens).
 *
 * <p>Authentication only proves who the caller is. What they may do is decided per operation
 * by {@link AccessGuard}, which reads the current state from the database.
 */
@Configuration
public class SecurityConfig {

    @Bean
    SecurityFilterChain api(HttpSecurity http) throws Exception {
        http.csrf(c -> c.disable()) // bearer tokens, no cookies: CSRF does not apply
            .sessionManagement(s -> s.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
            .authorizeHttpRequests(a -> a
                // The second (async) dispatch of a live stream was already authorised on the first one.
                .dispatcherTypeMatchers(DispatcherType.ASYNC).permitAll()
                .requestMatchers("/api/auth/login", "/actuator/health").permitAll()
                .requestMatchers("/api/public/**").permitAll()
                .requestMatchers("/api/bridge/**").permitAll()
                .requestMatchers("/api/**").authenticated()
                .anyRequest().permitAll())
            .oauth2ResourceServer(o -> o
                .bearerTokenResolver(tokenResolver())
                .jwt(Customizer.withDefaults()));
        return http.build();
    }

    /**
     * Reads the token from the Authorization header everywhere, and also from the
     * {@code access_token} query parameter on the live-update stream only: browsers cannot set
     * headers on an EventSource. Limiting it to that path keeps tokens out of other URLs and logs.
     */
    static BearerTokenResolver tokenResolver() {
        DefaultBearerTokenResolver headerOnly = new DefaultBearerTokenResolver();
        DefaultBearerTokenResolver withQuery = new DefaultBearerTokenResolver();
        withQuery.setAllowUriQueryParameter(true);
        return request -> EVENTS_PATH.equals(request.getRequestURI())
            ? withQuery.resolve(request)
            : headerOnly.resolve(request);
    }

    /** Path of the live-update stream (see {@code realtime.RealtimeController}). */
    public static final String EVENTS_PATH = "/api/events";

    /** The token signing key. Start-up fails if it is missing or too short. */
    @Bean
    SecretKey jwtKey(PosProperties props) {
        String secret = props.jwt() == null ? null : props.jwt().secret();
        if (secret == null || secret.getBytes(StandardCharsets.UTF_8).length < 32) {
            throw new IllegalStateException("POS_JWT_SECRET must be set to at least 32 bytes");
        }
        return new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "HmacSHA256");
    }

    @Bean
    JwtDecoder jwtDecoder(SecretKey key) {
        return NimbusJwtDecoder.withSecretKey(key).macAlgorithm(MacAlgorithm.HS256).build();
    }

    @Bean
    JwtEncoder jwtEncoder(SecretKey key) {
        return new NimbusJwtEncoder(new ImmutableSecret<>(key));
    }

    /** Hashes passwords and PINs; the stored value names its algorithm, so it can evolve. */
    @Bean
    PasswordEncoder passwordEncoder() {
        return PasswordEncoderFactories.createDelegatingPasswordEncoder();
    }
}
