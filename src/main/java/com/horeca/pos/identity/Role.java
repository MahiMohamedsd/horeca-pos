package com.horeca.pos.identity;

public enum Role {
    /** Evolvit IT: full platform rights. */
    SUPER_ADMIN,
    /** Evolvit IT: read-only platform view (support). */
    PLATFORM_SUPPORT,
    MANAGER,
    CASHIER,
    SERVER;

    public boolean isPlatform() {
        return this == SUPER_ADMIN || this == PLATFORM_SUPPORT;
    }
}
