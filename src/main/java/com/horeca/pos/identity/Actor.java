package com.horeca.pos.identity;

import java.util.UUID;

/**
 * The person behind the current request, as verified against the database by
 * {@link AccessGuard}. Services receive it instead of reading the security context.
 *
 * @param userId       account id
 * @param username     login name
 * @param role         account role
 * @param canCash      whether a manager also holds the cashier role
 * @param restaurantId restaurant the account belongs to, null for Evolvit IT staff
 */
public record Actor(UUID userId, String username, Role role, boolean canCash, UUID restaurantId) {

    /** Whether this person holds the permission (cumulated cashier role included). */
    public boolean can(Permission permission) {
        return permission.grantedTo(role, canCash);
    }
}
