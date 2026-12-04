package com.horeca.pos.reporting;

import com.horeca.pos.common.ApiException;
import java.time.*;
import java.time.temporal.IsoFields;
import java.time.temporal.TemporalAdjusters;

/**
 * A reporting period in the restaurant's local time (RAP-01): a day, a month, a quarter of
 * three months, a year, or custom dates. {@code to} is inclusive.
 */
public record Period(Kind kind, LocalDate from, LocalDate to) {

    public enum Kind { DAY, MONTH, QUARTER, YEAR, CUSTOM }

    /** V1 serves Algeria. */
    public static final ZoneId ZONE = ZoneId.of("Africa/Algiers");

    /** Maximum length of a custom period, to keep reports fast. */
    static final int MAX_DAYS = 3 * 366;

    /**
     * Resolves request parameters: {@code date} picks the day, month, quarter or year that
     * contains it (today by default); CUSTOM uses {@code from} and {@code to}.
     */
    public static Period of(Kind kind, LocalDate date, LocalDate from, LocalDate to) {
        LocalDate d = date == null ? LocalDate.now(ZONE) : date;
        Kind k = kind == null ? Kind.DAY : kind;
        return switch (k) {
            case DAY -> new Period(k, d, d);
            case MONTH -> new Period(k, d.withDayOfMonth(1), d.with(TemporalAdjusters.lastDayOfMonth()));
            case QUARTER -> {
                int q = d.get(IsoFields.QUARTER_OF_YEAR);
                LocalDate start = LocalDate.of(d.getYear(), (q - 1) * 3 + 1, 1);
                yield new Period(k, start, start.plusMonths(3).minusDays(1));
            }
            case YEAR -> new Period(k, d.withDayOfYear(1), d.with(TemporalAdjusters.lastDayOfYear()));
            case CUSTOM -> {
                if (from == null || to == null || to.isBefore(from)) {
                    throw ApiException.invalid("A custom period needs from and to, in order");
                }
                if (from.plusDays(MAX_DAYS).isBefore(to)) {
                    throw ApiException.invalid("A custom period is at most three years");
                }
                yield new Period(k, from, to);
            }
        };
    }

    /** First instant of the period. */
    public Instant start() {
        return from.atStartOfDay(ZONE).toInstant();
    }

    /** First instant after the period. */
    public Instant end() {
        return to.plusDays(1).atStartOfDay(ZONE).toInstant();
    }

    /** "2026-12-01 → 2026-12-31". */
    public String label() {
        return from.equals(to) ? from.toString() : from + " → " + to;
    }
}
