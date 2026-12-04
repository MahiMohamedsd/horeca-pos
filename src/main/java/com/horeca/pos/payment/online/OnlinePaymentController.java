package com.horeca.pos.payment.online;

import com.horeca.pos.payment.PaymentService;
import java.net.URI;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.util.HtmlUtils;

/**
 * Provider callbacks and the simulator's checkout page. Both are public: callbacks are trusted
 * only after their signature is verified by the provider adapter.
 */
@RestController
@RequestMapping("/api/public")
public class OnlinePaymentController {

    private static final Logger log = LoggerFactory.getLogger(OnlinePaymentController.class);

    private final List<OnlinePaymentProvider> providers;
    private final PaymentService payments;

    public OnlinePaymentController(List<OnlinePaymentProvider> providers, PaymentService payments) {
        this.providers = providers;
        this.payments = payments;
    }

    /**
     * Receives a provider's notification. Unsigned or wrongly signed calls get 401 and change
     * nothing; repeated calls are harmless (PAY-06).
     */
    @PostMapping("/payments/callback/{provider}")
    public ResponseEntity<Void> callback(@PathVariable String provider, @RequestBody String body,
                                         @RequestHeader HttpHeaders headers) {
        OnlinePaymentProvider p = providers.stream().filter(x -> x.id().equals(provider)).findFirst().orElse(null);
        if (p == null) {
            return ResponseEntity.notFound().build();
        }
        Map<String, String> lower = new HashMap<>();
        headers.forEach((k, v) -> lower.put(k.toLowerCase(Locale.ROOT), v.isEmpty() ? null : v.get(0)));
        var outcome = p.verify(body, lower);
        if (outcome.isEmpty()) {
            log.warn("Rejected a {} callback with a bad signature", provider);
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).build();
        }
        apply(outcome.get());
        return ResponseEntity.noContent().build();
    }

    private void apply(OnlinePaymentProvider.Outcome o) {
        if (o.paid()) {
            payments.confirmOnline(o.reference(), o.amount());
        } else {
            payments.failOnline(o.reference(), o.reason());
        }
    }

    // ------------------------------------------------------------------ simulator

    /** The simulator's checkout page: amount and two buttons. */
    @GetMapping(path = "/pay-sim/{reference}", produces = MediaType.TEXT_HTML_VALUE)
    public ResponseEntity<String> simulatorPage(@PathVariable String reference) {
        SimulatorProvider sim = simulator();
        if (sim == null) {
            return ResponseEntity.notFound().build();
        }
        return sim.pending(reference).map(p -> ResponseEntity.ok(page(p))).orElse(ResponseEntity.status(HttpStatus.GONE)
            .body(page(null)));
    }

    /** A button on the simulator page: sends the signed callback, then returns to the shop. */
    @PostMapping("/pay-sim/{reference}/{decision}")
    public ResponseEntity<Void> simulatorDecision(@PathVariable String reference, @PathVariable String decision) {
        SimulatorProvider sim = simulator();
        if (sim == null) {
            return ResponseEntity.notFound().build();
        }
        String returnUrl = sim.pending(reference).map(SimulatorProvider.Pending::returnUrl).orElse(null);
        var signed = sim.decide(reference, "pay".equals(decision));
        if (signed.isEmpty()) {
            return ResponseEntity.status(HttpStatus.GONE).build();
        }
        // Go through the public verification path, exactly as the provider's own call would.
        HttpHeaders headers = new HttpHeaders();
        headers.add(SimulatorProvider.SIGNATURE_HEADER, signed.get().getValue());
        callback(sim.id(), signed.get().getKey(), headers);
        if (returnUrl == null || returnUrl.isBlank()) {
            return ResponseEntity.noContent().build();
        }
        return ResponseEntity.status(HttpStatus.SEE_OTHER).location(URI.create(returnUrl)).build();
    }

    private SimulatorProvider simulator() {
        return providers.stream().filter(SimulatorProvider.class::isInstance).map(SimulatorProvider.class::cast)
            .findFirst().orElse(null);
    }

    private static String page(SimulatorProvider.Pending p) {
        String content = p == null ? "<p>This checkout is no longer available.</p>" : """
            <h1>Payment simulator</h1>
            <p>%s</p>
            <p class="amount">%s %s</p>
            <form method="post" action="%s/pay"><button class="pay">Pay</button></form>
            <form method="post" action="%s/decline"><button class="decline">Decline</button></form>
            <p class="note">Test page: no real money moves.</p>
            """.formatted(HtmlUtils.htmlEscape(p.description()), p.amount().toPlainString(), HtmlUtils.htmlEscape(p.currency()),
            p.reference(), p.reference());
        return """
            <!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
            <title>Payment simulator</title>
            <style>body{font-family:system-ui,sans-serif;max-width:420px;margin:40px auto;padding:0 16px;color:#1d1d1f}
            .amount{font-size:2rem;font-weight:700}button{width:100%%;padding:14px;margin:6px 0;border:0;border-radius:10px;font-size:1rem}
            .pay{background:#0a7a3e;color:#fff}.decline{background:#eee}.note{color:#777;font-size:.85rem}</style>
            </head><body>%s</body></html>""".formatted(content);
    }
}
