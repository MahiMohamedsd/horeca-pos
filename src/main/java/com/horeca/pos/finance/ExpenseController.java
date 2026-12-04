package com.horeca.pos.finance;

import com.horeca.pos.identity.AccessGuard;
import com.horeca.pos.identity.Permission;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

/** Expenses API, manager only (FIN-01). */
@RestController
@RequestMapping("/api/expenses")
public class ExpenseController {

    public record ExpenseRequest(LocalDate spentOn, @NotNull ExpenseService.Category category, @NotNull ExpenseService.Kind kind,
                                 @NotNull @DecimalMin(value = "0", inclusive = false) BigDecimal amount,
                                 @NotBlank @Size(max = 300) String description, @Size(max = 80) String reference) {}

    public record VoidRequest(@NotBlank @Size(max = 300) String reason) {}

    private final AccessGuard guard;
    private final ExpenseService service;

    public ExpenseController(AccessGuard guard, ExpenseService service) {
        this.guard = guard;
        this.service = service;
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public ExpenseService.Expense record(@Valid @RequestBody ExpenseRequest r) {
        return service.record(guard.restaurant(Permission.BACK_OFFICE), new ExpenseService.ExpenseData(r.spentOn(), r.category(),
            r.kind(), r.amount(), r.description(), r.reference()));
    }

    @GetMapping
    public List<ExpenseService.Expense> list(@RequestParam LocalDate from, @RequestParam LocalDate to) {
        return service.list(guard.restaurantAny(Permission.BACK_OFFICE, Permission.REPORTS_VIEW), from, to);
    }

    @PostMapping("/{id}/void")
    public ExpenseService.Expense voidExpense(@PathVariable UUID id, @Valid @RequestBody VoidRequest r) {
        return service.voidExpense(guard.restaurant(Permission.BACK_OFFICE), id, r.reason());
    }
}
