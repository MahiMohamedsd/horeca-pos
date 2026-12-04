package com.horeca.pos.identity;

import static com.horeca.pos.identity.Role.*;

import java.util.EnumSet;
import java.util.Set;

/** What each role may do. Checked on the backend after tenant, licence and feature. */
public enum Permission {
    PLATFORM_READ(SUPER_ADMIN, PLATFORM_SUPPORT),
    PLATFORM_MANAGE(SUPER_ADMIN),
    LICENCE_ACTIVATE(MANAGER),
    RESTAURANT_VIEW(MANAGER, CASHIER, SERVER),
    USERS_MANAGE(MANAGER),
    SETUP_MANAGE(MANAGER),
    /** Till operations. A manager gets them only with the cashier role added (FR-ADM-04, FR-ADM-05). */
    CASH_OPERATE(CASHIER);

    private final Set<Role> roles;

    Permission(Role first, Role... rest) {
        this.roles = EnumSet.of(first, rest);
    }

    public boolean grantedTo(Role role) {
        return roles.contains(role);
    }

    public boolean grantedTo(AppUser user) {
        return roles.contains(user.getRole())
            || (user.getRole() == MANAGER && user.isCanCash() && roles.contains(CASHIER));
    }
}
