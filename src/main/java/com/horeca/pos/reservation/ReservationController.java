package com.horeca.pos.reservation;

import com.horeca.pos.identity.AccessGuard;
import com.horeca.pos.identity.Actor;
import com.horeca.pos.identity.Permission;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

/** Reservations API: any staff member of the restaurant (ESP-06). */
@RestController
@RequestMapping("/api/reservations")
public class ReservationController {

    public record ReservationRequest(@Size(min = 1, max = 120) String customerName, @Size(max = 40) String phone,
                                     @Min(0) @Max(500) Integer partySize, Instant startsAt, Instant endsAt,
                                     @Size(max = 20) List<UUID> tableIds, @Size(max = 500) String note) {}

    public record StatusRequest(@NotNull ReservationService.Status status) {}

    private final AccessGuard guard;
    private final ReservationService service;

    public ReservationController(AccessGuard guard, ReservationService service) {
        this.guard = guard;
        this.service = service;
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public ReservationService.Reservation book(@Valid @RequestBody ReservationRequest r) {
        return service.book(staff(), data(r));
    }

    @PatchMapping("/{id}")
    public ReservationService.Reservation change(@PathVariable UUID id, @Valid @RequestBody ReservationRequest r) {
        return service.change(staff(), id, data(r));
    }

    @PostMapping("/{id}/status")
    public ReservationService.Reservation status(@PathVariable UUID id, @Valid @RequestBody StatusRequest r) {
        return service.setStatus(staff(), id, r.status());
    }

    @GetMapping
    public List<ReservationService.Reservation> between(@RequestParam Instant from, @RequestParam Instant to) {
        return service.between(staff(), from, to);
    }

    private Actor staff() {
        return guard.restaurantAny(Permission.ORDER_TAKE, Permission.CASH_OPERATE, Permission.BACK_OFFICE);
    }

    private static ReservationService.ReservationData data(ReservationRequest r) {
        return new ReservationService.ReservationData(r.customerName(), r.phone(), r.partySize() == null ? 0 : r.partySize(),
            r.startsAt(), r.endsAt(), r.tableIds(), r.note());
    }
}
