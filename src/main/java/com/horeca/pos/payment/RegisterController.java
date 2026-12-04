package com.horeca.pos.payment;

import com.horeca.pos.identity.AccessGuard;
import com.horeca.pos.identity.Actor;
import com.horeca.pos.identity.Permission;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

/** Cash register API (CDC section 11). Counts are maps of face value to quantity. */
@RestController
@RequestMapping("/api/register")
public class RegisterController {

    public record CountRequest(@NotNull Map<String, Integer> counts, @Size(max = 300) String note) {}
    public record AdjustRequest(@NotNull Map<String, Integer> counts, @NotBlank @Size(max = 300) String reason) {}

    public record SessionView(UUID id, UUID cashierId, RegisterSession.Status status, Instant openedAt, Instant closedAt,
                              BigDecimal openingTotal, BigDecimal drawerTotal, Map<String, Integer> drawer,
                              BigDecimal countedTotal, BigDecimal difference) {}

    /** Accepted notes and coins, largest first, for the till's count screens. */
    public record DenominationsView(List<String> values) {}

    private final AccessGuard guard;
    private final RegisterService register;

    public RegisterController(AccessGuard guard, RegisterService register) {
        this.guard = guard;
        this.register = register;
    }

    @GetMapping("/denominations")
    public DenominationsView denominations() {
        reader();
        return new DenominationsView(Denominations.DZD.stream().map(v -> v.stripTrailingZeros().toPlainString()).toList());
    }

    @PostMapping("/open")
    @ResponseStatus(HttpStatus.CREATED)
    public SessionView open(@Valid @RequestBody CountRequest req) {
        return view(register.open(guard.restaurant(Permission.CASH_OPERATE), req.counts()));
    }

    /** The open session with its drawer, or 204 when the till is closed. */
    @GetMapping
    public ResponseEntity<SessionView> current() {
        return register.current(reader()).map(s -> ResponseEntity.ok(view(s))).orElse(ResponseEntity.noContent().build());
    }

    @PostMapping("/cash-in")
    public SessionView cashIn(@Valid @RequestBody AdjustRequest req) {
        Actor cashier = guard.restaurant(Permission.CASH_OPERATE);
        register.adjust(cashier, true, req.counts(), req.reason());
        return view(register.current(cashier).orElseThrow());
    }

    @PostMapping("/cash-out")
    public SessionView cashOut(@Valid @RequestBody AdjustRequest req) {
        Actor cashier = guard.restaurant(Permission.CASH_OPERATE);
        register.adjust(cashier, false, req.counts(), req.reason());
        return view(register.current(cashier).orElseThrow());
    }

    /** Closes the till after a full recount; answers with the session report. */
    @PostMapping("/close")
    public RegisterService.Report close(@Valid @RequestBody CountRequest req) {
        Actor actor = guard.restaurantAny(Permission.CASH_OPERATE, Permission.BACK_OFFICE);
        RegisterSession s = register.close(actor, req.counts(), req.note());
        return register.report(actor, s.getId());
    }

    @GetMapping("/sessions")
    public List<SessionView> history() {
        return register.history(guard.restaurantAny(Permission.REPORTS_VIEW, Permission.CASH_OPERATE)).stream()
            .map(this::view).toList();
    }

    @GetMapping("/sessions/{id}/report")
    public RegisterService.Report report(@PathVariable UUID id) {
        return register.report(guard.restaurantAny(Permission.REPORTS_VIEW, Permission.CASH_OPERATE), id);
    }

    private Actor reader() {
        return guard.restaurantAny(Permission.CASH_OPERATE, Permission.REPORTS_VIEW);
    }

    private SessionView view(RegisterSession s) {
        Map<BigDecimal, Integer> drawer = register.drawer(s.getId());
        return new SessionView(s.getId(), s.getCashierId(), s.getStatus(), s.getOpenedAt(), s.getClosedAt(),
            s.getOpeningTotal(), Denominations.total(drawer), Denominations.format(drawer), s.getCountedTotal(),
            s.getDifference());
    }
}
