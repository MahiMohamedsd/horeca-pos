package com.horeca.pos.restaurant;

import com.horeca.pos.audit.AuditService;
import com.horeca.pos.common.ApiException;
import com.horeca.pos.common.ErrorCode;
import com.horeca.pos.identity.Actor;
import com.horeca.pos.identity.AppUser;
import com.horeca.pos.identity.AppUserRepository;
import com.horeca.pos.identity.Role;
import java.util.List;
import java.util.UUID;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Staff accounts of one restaurant (FR-ADM-03, FR-ADM-04, FR-ADM-07). Accounts are
 * deactivated, never deleted, so historical orders keep their author.
 */
@Service
public class StaffService {

    private final AppUserRepository users;
    private final PasswordEncoder encoder;
    private final AuditService audit;

    public StaffService(AppUserRepository users, PasswordEncoder encoder, AuditService audit) {
        this.users = users;
        this.encoder = encoder;
        this.audit = audit;
    }

    @Transactional(readOnly = true)
    public List<AppUser> list(Actor manager) {
        return users.findByRestaurantIdOrderByCreatedAt(manager.restaurantId());
    }

    /** One account of the manager's restaurant; another restaurant's account answers "not found". */
    @Transactional(readOnly = true)
    public AppUser get(Actor manager, UUID id) {
        return users.findByIdAndRestaurantId(id, manager.restaurantId()).orElseThrow(ApiException::notFound);
    }

    /** Creates a manager, cashier or server account in the manager's restaurant. */
    @Transactional
    public AppUser create(Actor manager, String username, String fullName, String password, Role role) {
        if (role.isPlatform()) {
            throw new ApiException(ErrorCode.ACCESS_DENIED, "Not allowed");
        }
        String login = username.toLowerCase();
        if (users.existsByUsername(login)) {
            throw ApiException.conflict("Username already taken");
        }
        AppUser u = users.save(new AppUser(manager.restaurantId(), login, fullName.trim(), encoder.encode(password), role));
        audit.ok(manager.restaurantId(), "USER_CREATE", "user", u.getId(), role.name());
        return u;
    }

    /** Deactivates an account; it is refused at its next request. A manager cannot lock themself out. */
    @Transactional
    public AppUser deactivate(Actor manager, UUID id) {
        AppUser u = get(manager, id);
        if (u.getId().equals(manager.userId())) {
            throw ApiException.conflict("You can't deactivate your own account");
        }
        u.setActive(false);
        audit.ok(manager.restaurantId(), "USER_DEACTIVATE", "user", u.getId(), null);
        return u;
    }

    /** Adds or removes the cashier role on a manager account (FR-ADM-04). */
    @Transactional
    public AppUser setCashierRole(Actor manager, UUID id, boolean canCash) {
        AppUser u = get(manager, id);
        if (u.getRole() != Role.MANAGER) {
            throw ApiException.invalid("Only a manager account can add the cashier role");
        }
        u.setCanCash(canCash);
        audit.ok(manager.restaurantId(), "USER_CASHIER_ROLE", "user", u.getId(), String.valueOf(canCash));
        return u;
    }
}
