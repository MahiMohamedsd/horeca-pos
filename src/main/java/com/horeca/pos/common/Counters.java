package com.horeca.pos.common;

import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/**
 * Per-restaurant sequences for numbers people read (order 42, bill 17, receipt 120).
 * One atomic upsert: concurrent callers always get distinct numbers.
 */
@Component
public class Counters {

    private final JdbcClient jdbc;

    public Counters(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /** The next value of the named counter for a restaurant, starting at 1. */
    @Transactional(propagation = Propagation.MANDATORY)
    public long next(UUID restaurantId, String name) {
        return jdbc.sql("""
                insert into restaurant_counter (restaurant_id, name, value) values (:rid, :name, 1)
                on conflict (restaurant_id, name) do update set value = restaurant_counter.value + 1
                returning value""")
            .param("rid", restaurantId).param("name", name)
            .query(Long.class).single();
    }
}
