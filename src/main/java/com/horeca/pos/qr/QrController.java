package com.horeca.pos.qr;

import com.horeca.pos.payment.Payment;
import com.horeca.pos.payment.PaymentService;
import com.horeca.pos.realtime.RealtimeHub;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

/**
 * Public API of the table QR page. No sign-in: access comes from the table's permanent token
 * (scan) and then from the current occupation's secret.
 */
@RestController
@RequestMapping("/api/public")
public class QrController {

    public record ItemRequest(@NotNull UUID lineId, @Min(1) int units) {}

    /** {@code mode}: ITEMS with {@code items}, or BALANCE for everything left. */
    /** The return address is built by the server (see QrService), not sent by the page. */
    public record PayRequest(@NotNull UUID requestId, @NotNull Payment.Mode mode, List<@Valid ItemRequest> items) {}

    public record CodeRequest(@NotBlank @Size(max = 40) String code) {}

    private final QrService qr;
    private final RealtimeHub hub;

    public QrController(QrService qr, RealtimeHub hub) {
        this.qr = qr;
        this.hub = hub;
    }

    @GetMapping("/tables/{qrToken}")
    public QrService.TableAccess scan(@PathVariable String qrToken) {
        return qr.scan(qrToken);
    }

    @GetMapping("/sessions/{session}/bill")
    public QrService.CustomerBill bill(@PathVariable String session) {
        return qr.bill(session);
    }

    @PostMapping("/sessions/{session}/payments")
    @ResponseStatus(HttpStatus.CREATED)
    public QrService.Started pay(@PathVariable String session, @Valid @RequestBody PayRequest req) {
        return qr.pay(session, req.requestId(), req.mode(), req.items() == null ? null
            : req.items().stream().map(i -> new PaymentService.ItemSelection(i.lineId(), i.units())).toList());
    }

    @GetMapping("/sessions/{session}/payments/{paymentId}")
    public QrService.PaymentStatus payment(@PathVariable String session, @PathVariable UUID paymentId) {
        return qr.payment(session, paymentId);
    }

    @PostMapping("/sessions/{session}/promo")
    public QrService.CustomerBill promo(@PathVariable String session, @Valid @RequestBody CodeRequest req) {
        qr.applyPromo(session, req.code());
        return qr.bill(session);
    }

    /** Live updates of this bill only: the page reloads it when told (QRP-03). */
    @GetMapping(path = "/sessions/{session}/events", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    public SseEmitter events(@PathVariable String session) {
        return hub.openForBill(qr.billOf(session));
    }
}
