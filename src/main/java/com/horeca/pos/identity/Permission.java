package com.horeca.pos.identity;

import static com.horeca.pos.identity.Role.*;

import java.util.EnumSet;
import java.util.Set;

/**
 * Operations a role may perform. Checked last by {@link AccessGuard}, after the tenant,
 * the licence and the optional feature.
 *
 * <p>Administrative and till operations are distinct even when one person does both
 * (FR-ADM-05): a manager gets till permissions only when the cashier role is added to the
 * account (FR-ADM-04).
 */
public enum Permission {
    /** Read the platform: restaurants, licences, audit. */
    PLATFORM_READ(SUPER_ADMIN, PLATFORM_SUPPORT),
    /** Change the platform: create and suspend restaurants, issue codes, subscriptions. */
    PLATFORM_MANAGE(SUPER_ADMIN),
    /** Enter the activation code received from Evolvit IT. */
    LICENCE_ACTIVATE(MANAGER),
    /** See the restaurant's layout, menu and settings. */
    RESTAURANT_VIEW(MANAGER, CASHIER, SERVER),
    /** Create and deactivate staff accounts. */
    USERS_MANAGE(MANAGER),
    /** Configure the restaurant: settings, spaces, printers, menu, recipes, partners. */
    SETUP_MANAGE(MANAGER),
    /** Take orders: open tables, submit, add, cancel own lines. */
    ORDER_TAKE(SERVER, CASHIER),
    /** Till: payments, cash register, losses, freeing tables, partner codes (needs the cashier role). */
    CASH_OPERATE(CASHIER),
    /** Back office: stock checks, purchases, inventory, expenses. */
    BACK_OFFICE(MANAGER),
    /** Reports and finance indicators. */
    REPORTS_VIEW(MANAGER);

    private final Set<Role> roles;

    Permission(Role first, Role... rest) {
        this.roles = EnumSet.of(first, rest);
    }

    /** Whether a bare role holds this permission (no cumulated cashier role considered). */
    public boolean grantedTo(Role role) {
        return roles.contains(role);
    }

    /**
     * Whether an account holds this permission, including a manager who also has the
     * cashier role (FR-ADM-04).
     */
    public boolean grantedTo(AppUser user) {
        return grantedTo(user.getRole(), user.isCanCash());
    }

    /** Same as {@link #grantedTo(AppUser)} from the role and the cashier flag. */
    public boolean grantedTo(Role role, boolean canCash) {
        return roles.contains(role) || (role == MANAGER && canCash && roles.contains(CASHIER));
    }
}
