package com.horeca.pos.payment.online;

import com.horeca.pos.identity.PosProperties;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * A stand-in for the real provider (DEC-05 default). It keeps checkouts in memory, shows a
 * small page where the tester pays or declines, and then calls back with a body signed by
 * HMAC-SHA256, through the same verification path a real provider's callback uses.
 *
 * <p>Enabled by {@code pos.payments.simulator.enabled} (on by default); turn it off in
 * production once a real provider is plugged in.
 */
@Component
@ConditionalOnProperty(name = "pos.payments.simulator.enabled", havingValue = "true", matchIfMissing = true)
public class SimulatorProvider implements OnlinePaymentProvider {

    /** Header carrying the hex HMAC of the callback body. */
    public static final String SIGNATURE_HEADER = "x-simulator-signature";

    /** A checkout waiting on the simulator page. */
    public record Pending(String reference, BigDecimal amount, String currency, String description, String returnUrl) {}

    private static final JsonMapper JSON = JsonMapper.builder().build();

    private final byte[] secret;
    private final String publicUrl;
    private final Map<String, Pending> pending = new ConcurrentHashMap<>();

    public SimulatorProvider(@Value("${pos.payments.simulator.secret:}") String configuredSecret, PosProperties props) {
        if (configuredSecret == null || configuredSecret.isBlank()) {
            // No secret configured: a random one per run is enough for a simulator.
            byte[] random = new byte[32];
            new SecureRandom().nextBytes(random);
            this.secret = random;
        } else {
            this.secret = configuredSecret.getBytes(StandardCharsets.UTF_8);
        }
        this.publicUrl = props.publicUrl();
    }

    @Override
    public String id() {
        return "simulator";
    }

    @Override
    public Checkout start(String paymentId, BigDecimal amount, String currency, String description, String returnUrl) {
        String reference = "sim_" + UUID.randomUUID().toString().replace("-", "");
        pending.put(reference, new Pending(reference, amount, currency, description, returnUrl));
        return new Checkout(reference, publicUrl + "/api/public/pay-sim/" + reference);
    }

    @Override
    public Optional<Outcome> verify(String body, Map<String, String> headers) {
        String given = headers.get(SIGNATURE_HEADER);
        if (given == null || !MessageDigest.isEqual(sign(body).getBytes(StandardCharsets.US_ASCII),
                given.getBytes(StandardCharsets.US_ASCII))) {
            return Optional.empty();
        }
        JsonNode n = JSON.readTree(body);
        boolean paid = "PAID".equals(n.path("status").asString());
        return Optional.of(new Outcome(n.path("reference").asString(), paid,
            n.hasNonNull("amount") ? new BigDecimal(n.path("amount").asString()) : null,
            paid ? null : n.path("reason").asString("Declined")));
    }

    /** The checkout shown on the simulator page, if it is still waiting. */
    public Optional<Pending> pending(String reference) {
        return Optional.ofNullable(pending.get(reference));
    }

    /**
     * What the provider would send when the tester clicks a button: a signed callback body.
     * The checkout is forgotten afterwards, so a page cannot be used twice.
     */
    public Optional<Map.Entry<String, String>> decide(String reference, boolean pay) {
        Pending p = pending.remove(reference);
        if (p == null) {
            return Optional.empty();
        }
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("reference", reference);
        body.put("status", pay ? "PAID" : "DECLINED");
        body.put("amount", p.amount().toPlainString());
        if (!pay) {
            body.put("reason", "Declined on the simulator");
        }
        String json = JSON.writeValueAsString(body);
        return Optional.of(Map.entry(json, sign(json)));
    }

    String sign(String body) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(secret, "HmacSHA256"));
            return HexFormat.of().formatHex(mac.doFinal(body.getBytes(StandardCharsets.UTF_8)));
        } catch (java.security.GeneralSecurityException e) {
            throw new IllegalStateException(e);
        }
    }
}
