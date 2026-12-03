package com.horeca.pos.identity;

import java.util.UUID;

/** The authenticated person behind a request, as checked against the database. */
public record Actor(UUID userId, String username, Role role, UUID restaurantId) {}
