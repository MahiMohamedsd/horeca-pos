package com.horeca.pos.stock;

import com.horeca.pos.catalog.Ingredient;
import com.horeca.pos.catalog.Unit;
import com.horeca.pos.identity.AccessGuard;
import com.horeca.pos.identity.Actor;
import com.horeca.pos.identity.Permission;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.web.bind.annotation.*;

/**
 * Back-office stock API (optional STOCK feature): inventories, manual checks, production,
 * supplier returns and the movement journal. Manual checks can be recorded by any staff member;
 * everything else is the manager's.
 */
@RestController
@RequestMapping("/api")
public class BackOfficeStockController {

    public record ObservationRequest(@NotNull UUID ingredientId, @DecimalMin("0") BigDecimal quantity, Unit unit,
                                     BackOfficeStockService.State state, @Size(max = 300) String reason) {}

    public record InventoryRequest(@Size(max = 300) String note, @NotEmpty @Size(max = 500) List<@Valid ObservationRequest> lines) {}

    public record ScheduleRequest(Ingredient.CheckFrequency frequency, Ingredient.CheckMode mode) {}

    public record CheckRequest(@NotNull UUID ingredientId, BackOfficeStockService.State state, @DecimalMin("0") BigDecimal quantity,
                               Unit unit, @Size(max = 300) String note) {}

    public record QuantityRequest(@NotNull UUID ingredientId, @NotNull @DecimalMin(value = "0", inclusive = false) BigDecimal quantity,
                                  Unit unit, @Size(max = 300) String reason) {}

    public record LevelView(UUID ingredientId, BigDecimal quantity) {}

    public record Movement(long id, UUID ingredientId, String ingredient, String kind, BigDecimal quantity, BigDecimal unitCost,
                           String refType, String refId, String note, Instant at) {}

    private final AccessGuard guard;
    private final BackOfficeStockService service;
    private final JdbcClient jdbc;

    public BackOfficeStockController(AccessGuard guard, BackOfficeStockService service, JdbcClient jdbc) {
        this.guard = guard;
        this.service = service;
        this.jdbc = jdbc;
    }

    @PostMapping("/inventories")
    @ResponseStatus(HttpStatus.CREATED)
    public BackOfficeStockService.InventoryResult inventory(@Valid @RequestBody InventoryRequest r) {
        return service.inventory(manager(), r.note(), r.lines().stream()
            .map(l -> new BackOfficeStockService.Observation(l.ingredientId(), l.quantity(), l.unit(), l.state(), l.reason()))
            .toList());
    }

    @PutMapping("/ingredients/{id}/check-schedule")
    public ScheduleRequest schedule(@PathVariable UUID id, @RequestBody ScheduleRequest r) {
        Ingredient i = service.schedule(manager(), id, r.frequency(), r.mode());
        return new ScheduleRequest(i.getCheckFrequency(), i.getCheckMode());
    }

    @PostMapping("/stock/checks")
    @ResponseStatus(HttpStatus.CREATED)
    public void check(@Valid @RequestBody CheckRequest r) {
        service.check(staff(), r.ingredientId(), r.state(), r.quantity(), r.unit(), r.note());
    }

    @GetMapping("/stock/checks/due")
    public List<BackOfficeStockService.DueCheck> due() {
        return service.due(staff());
    }

    @PostMapping("/productions")
    @ResponseStatus(HttpStatus.CREATED)
    public LevelView produce(@Valid @RequestBody QuantityRequest r) {
        return new LevelView(r.ingredientId(), service.produce(manager(), r.ingredientId(), r.quantity(), r.unit(), r.reason()));
    }

    @PostMapping("/stock/returns")
    @ResponseStatus(HttpStatus.CREATED)
    public LevelView supplierReturn(@Valid @RequestBody QuantityRequest r) {
        return new LevelView(r.ingredientId(), service.returnToSupplier(manager(), r.ingredientId(), r.quantity(), r.unit(), r.reason()));
    }

    /** The movement journal (STK-07), newest first, optionally for one ingredient and period. */
    @GetMapping("/stock/movements")
    public List<Movement> movements(@RequestParam(required = false) UUID ingredientId,
                                    @RequestParam(required = false) LocalDate from, @RequestParam(required = false) LocalDate to,
                                    @RequestParam(defaultValue = "200") int limit) {
        Actor m = manager();
        ZoneId zone = ZoneId.of("Africa/Algiers");
        Instant start = (from == null ? LocalDate.of(2000, 1, 1) : from).atStartOfDay(zone).toInstant();
        Instant end = (to == null ? LocalDate.of(2999, 12, 31) : to).plusDays(1).atStartOfDay(zone).toInstant();
        return jdbc.sql("""
                select m.id, m.ingredient_id, i.name, m.kind, m.quantity, m.unit_cost, m.ref_type, m.ref_id, m.note, m.at
                from stock_movement m join ingredient i on i.id = m.ingredient_id
                where m.restaurant_id = :rid and (cast(:iid as uuid) is null or m.ingredient_id = :iid)
                  and m.at >= :start and m.at < :end
                order by m.at desc, m.id desc limit :limit""")
            .param("rid", m.restaurantId()).param("iid", ingredientId)
            .param("start", java.sql.Timestamp.from(start)).param("end", java.sql.Timestamp.from(end))
            .param("limit", Math.clamp(limit, 1, 2000))
            .query((rs, n) -> new Movement(rs.getLong(1), rs.getObject(2, UUID.class), rs.getString(3), rs.getString(4),
                rs.getBigDecimal(5), rs.getBigDecimal(6), rs.getString(7), rs.getString(8), rs.getString(9),
                rs.getTimestamp(10).toInstant()))
            .list();
    }

    private Actor manager() {
        return guard.restaurant(Permission.BACK_OFFICE, StockController.FEATURE);
    }

    private Actor staff() {
        Actor a = guard.restaurantAny(Permission.ORDER_TAKE, Permission.CASH_OPERATE, Permission.BACK_OFFICE);
        if (!guard.isFeatureActive(a.restaurantId(), StockController.FEATURE, LocalDate.now())) {
            throw new com.horeca.pos.common.ApiException(com.horeca.pos.common.ErrorCode.FEATURE_UNAVAILABLE,
                "Feature not included: " + StockController.FEATURE);
        }
        return a;
    }
}
