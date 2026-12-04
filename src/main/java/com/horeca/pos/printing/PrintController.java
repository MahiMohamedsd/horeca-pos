package com.horeca.pos.printing;

import com.horeca.pos.identity.AccessGuard;
import com.horeca.pos.identity.Actor;
import com.horeca.pos.identity.Permission;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

/**
 * Printing API: staff side ({@code /api/...}, signed in) and bridge side
 * ({@code /api/bridge/...}, authenticated by the bridge token in {@code X-Bridge-Token}).
 */
@RestController
@RequestMapping("/api")
public class PrintController {

    /** Header carrying the bridge token. */
    public static final String BRIDGE_HEADER = "X-Bridge-Token";

    public record JobView(UUID id, PrintJob.Kind kind, PrintJob.Status status, UUID printerId, String refType, UUID refId,
                          int copyNumber, int attempts, String error, Instant createdAt, String content) {}

    public record RetryRequest(UUID printerId) {}
    public record TokenView(String token) {}
    public record ResultRequest(@NotNull Boolean printed, @Size(max = 1000) String error) {}

    private final AccessGuard guard;
    private final PrintService printing;
    private final BridgeService bridge;

    public PrintController(AccessGuard guard, PrintService printing, BridgeService bridge) {
        this.guard = guard;
        this.printing = printing;
        this.bridge = bridge;
    }

    // ---- staff

    /** Prints the bill on the cash printer; reprints are marked DUPLICATA. */
    @PostMapping("/bills/{id}/print")
    @ResponseStatus(HttpStatus.CREATED)
    public JobView printBill(@PathVariable UUID id) {
        return view(printing.printBill(staffReader(), id));
    }

    /** Failed and uncertain jobs, for the alert banner. */
    @GetMapping("/print-jobs/attention")
    public List<JobView> attention() {
        return printing.attention(staffReader()).stream().map(PrintController::view).toList();
    }

    /** Jobs about an order or a bill. */
    @GetMapping("/print-jobs")
    public List<JobView> forReference(@RequestParam UUID refId) {
        return printing.forReference(staffReader(), refId).stream().map(PrintController::view).toList();
    }

    @PostMapping("/print-jobs/{id}/retry")
    public JobView retry(@PathVariable UUID id, @RequestBody(required = false) RetryRequest req) {
        return view(printing.retry(staffReader(), id, req == null ? null : req.printerId()));
    }

    @GetMapping("/print-bridge")
    public BridgeService.BridgeStatus bridgeStatus() {
        return bridge.status(staffReader().restaurantId());
    }

    /** Issues a new bridge token (shown once). The manager pastes it into the bridge settings. */
    @PostMapping("/print-bridge/token")
    @ResponseStatus(HttpStatus.CREATED)
    public TokenView newBridgeToken() {
        return new TokenView(bridge.issueToken(guard.restaurant(Permission.SETUP_MANAGE)));
    }

    // ---- bridge

    /** Claims pending jobs. The bridge calls this every few seconds; it doubles as a heartbeat. */
    @GetMapping("/bridge/jobs")
    public List<BridgeService.ClaimedJob> claim(@RequestHeader(value = BRIDGE_HEADER, required = false) String token,
                                                @RequestParam(defaultValue = "10") int max) {
        return bridge.claim(bridge.authenticate(token), max);
    }

    @PostMapping("/bridge/jobs/{id}/result")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void result(@RequestHeader(value = BRIDGE_HEADER, required = false) String token, @PathVariable UUID id,
                       @Valid @RequestBody ResultRequest req) {
        bridge.report(bridge.authenticate(token), id, req.printed(), req.error());
    }

    private Actor staffReader() {
        return guard.restaurantAny(Permission.ORDER_TAKE, Permission.CASH_OPERATE, Permission.SETUP_MANAGE);
    }

    private static JobView view(PrintJob j) {
        return new JobView(j.getId(), j.getKind(), j.getStatus(), j.getPrinterId(), j.getRefType(), j.getRefId(),
            j.getCopyNumber(), j.getAttempts(), j.getError(), j.getCreatedAt(), j.getContent());
    }
}
