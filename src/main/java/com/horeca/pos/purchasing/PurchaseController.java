package com.horeca.pos.purchasing;

import com.horeca.pos.catalog.Unit;
import com.horeca.pos.identity.AccessGuard;
import com.horeca.pos.identity.Actor;
import com.horeca.pos.identity.Permission;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

/** Suppliers and purchases API: manager only, optional PURCHASES feature. */
@RestController
@RequestMapping("/api")
public class PurchaseController {

    static final String FEATURE = "PURCHASES";

    public record SupplierRequest(@Size(min = 1, max = 120) String name, @Size(max = 40) String phone,
                                  @Size(max = 120) String email, @Size(max = 300) String address,
                                  @Size(max = 1000) String note, Boolean active) {}

    public record SupplierView(UUID id, String name, String phone, String email, String address, String note, boolean active) {}

    public record LineRequest(@NotNull UUID ingredientId, @NotNull @DecimalMin(value = "0", inclusive = false) BigDecimal quantity,
                              Unit unit, @NotNull @DecimalMin("0") BigDecimal total) {}

    public record PurchaseRequest(@NotNull UUID supplierId, LocalDate purchasedOn, @Size(max = 80) String reference,
                                  @Size(max = 1000) String note, @NotEmpty @Size(max = 200) List<@Valid LineRequest> lines) {}

    public record LineView(UUID ingredientId, BigDecimal quantity, BigDecimal enteredQty, Unit enteredUnit,
                           BigDecimal unitCost, BigDecimal total) {}

    public record PurchaseView(UUID id, long number, UUID supplierId, LocalDate purchasedOn, String reference,
                               BigDecimal total, String note, Instant createdAt, List<LineView> lines) {}

    private final AccessGuard guard;
    private final PurchaseService service;

    public PurchaseController(AccessGuard guard, PurchaseService service) {
        this.guard = guard;
        this.service = service;
    }

    @GetMapping("/suppliers")
    public List<SupplierView> suppliers() {
        return service.suppliers(manager()).stream().map(PurchaseController::view).toList();
    }

    @PostMapping("/suppliers")
    @ResponseStatus(HttpStatus.CREATED)
    public SupplierView createSupplier(@Valid @RequestBody SupplierRequest r) {
        return view(service.createSupplier(manager(), data(r)));
    }

    @PatchMapping("/suppliers/{id}")
    public SupplierView updateSupplier(@PathVariable UUID id, @Valid @RequestBody SupplierRequest r) {
        return view(service.updateSupplier(manager(), id, data(r)));
    }

    @PostMapping("/purchases")
    @ResponseStatus(HttpStatus.CREATED)
    public PurchaseView record(@Valid @RequestBody PurchaseRequest r) {
        Actor m = manager();
        Purchase p = service.record(m, new PurchaseService.PurchaseData(r.supplierId(), r.purchasedOn(), r.reference(), r.note(),
            r.lines().stream().map(l -> new PurchaseService.LineData(l.ingredientId(), l.quantity(), l.unit(), l.total())).toList()));
        return view(p, service.linesOf(m, p.getId()));
    }

    @GetMapping("/purchases")
    public List<PurchaseView> purchases(@RequestParam(required = false) LocalDate from, @RequestParam(required = false) LocalDate to) {
        return service.purchases(manager(), from, to).stream().map(p -> view(p, List.of())).toList();
    }

    @GetMapping("/purchases/{id}")
    public PurchaseView purchase(@PathVariable UUID id) {
        Actor m = manager();
        return view(service.purchase(m, id), service.linesOf(m, id));
    }

    @GetMapping("/ingredients/{id}/price-history")
    public List<PurchaseService.PricePoint> priceHistory(@PathVariable UUID id) {
        return service.priceHistory(manager(), id);
    }

    private Actor manager() {
        return guard.restaurant(Permission.BACK_OFFICE, FEATURE);
    }

    private static PurchaseService.SupplierData data(SupplierRequest r) {
        return new PurchaseService.SupplierData(r.name(), r.phone(), r.email(), r.address(), r.note(), r.active());
    }

    private static SupplierView view(Supplier s) {
        return new SupplierView(s.getId(), s.getName(), s.getPhone(), s.getEmail(), s.getAddress(), s.getNote(), s.isActive());
    }

    private static PurchaseView view(Purchase p, List<PurchaseLine> ls) {
        return new PurchaseView(p.getId(), p.getNumber(), p.getSupplierId(), p.getPurchasedOn(), p.getReference(), p.getTotal(),
            p.getNote(), p.getCreatedAt(), ls.stream().map(l -> new LineView(l.getIngredientId(), l.getQuantity(),
                l.getEnteredQty(), l.getEnteredUnit(), l.getUnitCost(), l.getLineTotal())).toList());
    }
}
