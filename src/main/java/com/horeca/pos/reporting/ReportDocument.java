package com.horeca.pos.reporting;

import java.time.Instant;
import java.util.List;

/**
 * A report as data: titled tables with typed columns and an optional totals row. Renderers
 * format values by column type, so money and quantities always look the same (RAP-02).
 */
public record ReportDocument(String kind, String title, String restaurant, String currency, String period,
                             Instant generatedAt, String language, List<Table> tables, List<String> notes) {

    public enum Type {
        TEXT,
        /** Amount in the restaurant's currency, two decimals. */
        MONEY,
        /** Quantity in a reference unit, up to three decimals. */
        QUANTITY,
        INTEGER,
        /** A ratio already multiplied by 100. */
        PERCENT
    }

    public record Column(String key, String label, Type type) {}

    /** {@code totals} is null when a total makes no sense; it has one cell per column otherwise. */
    public record Table(String title, List<Column> columns, List<List<Object>> rows, List<Object> totals) {}
}
