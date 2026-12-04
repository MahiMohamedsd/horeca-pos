package com.horeca.pos.restaurant;

import com.horeca.pos.identity.AccessGuard;
import com.horeca.pos.identity.AppUser;
import com.horeca.pos.identity.Permission;
import com.horeca.pos.identity.Role;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

/** Staff accounts, managed by the restaurant's manager. */
@RestController
@RequestMapping("/api/users")
public class StaffController {

    public record CreateUser(@NotBlank @Pattern(regexp = "[a-zA-Z0-9._-]{3,40}") String username,
                             @NotBlank @Size(max = 120) String fullName,
                             @NotBlank @Size(min = 8, max = 100) String password,
                             @NotNull Role role) {}

    public record CashierRole(@NotNull Boolean canCash) {}

    public record UserView(UUID id, String username, String fullName, Role role, boolean canCash,
                           boolean active, Instant createdAt) {}

    private final AccessGuard guard;
    private final StaffService staff;

    public StaffController(AccessGuard guard, StaffService staff) {
        this.guard = guard;
        this.staff = staff;
    }

    @GetMapping
    public List<UserView> list() {
        return staff.list(guard.restaurant(Permission.USERS_MANAGE)).stream().map(StaffController::view).toList();
    }

    @GetMapping("/{id}")
    public UserView get(@PathVariable UUID id) {
        return view(staff.get(guard.restaurant(Permission.USERS_MANAGE), id));
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public UserView create(@Valid @RequestBody CreateUser req) {
        return view(staff.create(guard.restaurant(Permission.USERS_MANAGE),
            req.username(), req.fullName(), req.password(), req.role()));
    }

    @PostMapping("/{id}/deactivate")
    public UserView deactivate(@PathVariable UUID id) {
        return view(staff.deactivate(guard.restaurant(Permission.USERS_MANAGE), id));
    }

    @PutMapping("/{id}/cashier")
    public UserView cashier(@PathVariable UUID id, @Valid @RequestBody CashierRole req) {
        return view(staff.setCashierRole(guard.restaurant(Permission.USERS_MANAGE), id, req.canCash()));
    }

    static UserView view(AppUser u) {
        return new UserView(u.getId(), u.getUsername(), u.getFullName(), u.getRole(), u.isCanCash(),
            u.isActive(), u.getCreatedAt());
    }
}
