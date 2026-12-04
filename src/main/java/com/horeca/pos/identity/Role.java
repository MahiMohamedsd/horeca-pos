package com.horeca.pos.identity;

/**
 * The role of an account. Platform roles belong to Evolvit IT staff and are attached to no
 * restaurant; the other roles are always attached to exactly one restaurant.
 */
public enum Role {
    /** Evolvit IT: manages restaurants, licences, activation codes and subscriptions. */
    SUPER_ADMIN,
    /** Evolvit IT: read-only view of the platform, for support. */
    PLATFORM_SUPPORT,
    /** The restaurant's administrator ("Admin / gérant" in the CDC). */
    MANAGER,
    /** Works the till: payments, cash, losses. */
    CASHIER,
    /** Takes orders from the server app. */
    SERVER;

    /** True for Evolvit IT roles, which act on the platform and never inside a restaurant. */
    public boolean isPlatform() {
        return this == SUPER_ADMIN || this == PLATFORM_SUPPORT;
    }
}
