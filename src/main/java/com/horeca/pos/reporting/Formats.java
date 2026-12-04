package com.horeca.pos.reporting;

import com.horeca.pos.reporting.ReportDocument.Type;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.text.DecimalFormat;
import java.text.DecimalFormatSymbols;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.Locale;

/**
 * Text formatting shared by the PDF renderer: one look for every amount, quantity and
 * percentage, whatever the report (RAP-02). Excel keeps real numbers and uses cell formats.
 */
final class Formats {

    private Formats() {}

    static final DateTimeFormatter GENERATED = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm").withZone(ZoneId.of("Africa/Algiers"));

    /** French-style grouping ("1 250,00"), also used in Arabic reports, as on the receipts. */
    private static DecimalFormat pattern(String p) {
        DecimalFormatSymbols s = new DecimalFormatSymbols(Locale.FRANCE);
        s.setGroupingSeparator(' ');
        s.setDecimalSeparator(',');
        DecimalFormat f = new DecimalFormat(p, s);
        f.setRoundingMode(RoundingMode.HALF_UP);
        return f;
    }

    /**
     * Formats one cell. The cell's own Java type wins over the column type for whole numbers,
     * so a count placed in a money column (the finance indicators) is not shown as "3,00".
     */
    static String text(Object value, Type type) {
        if (value == null) {
            return "";
        }
        if (value instanceof Integer || value instanceof Long) {
            return pattern("#,##0").format(value);
        }
        if (!(value instanceof BigDecimal n)) {
            return value.toString();
        }
        return switch (type) {
            case MONEY -> pattern("#,##0.00").format(n);
            case QUANTITY -> pattern("#,##0.###").format(n);
            case INTEGER -> pattern("#,##0").format(n);
            case PERCENT -> pattern("0.0").format(n) + " %";
            case TEXT -> n.toPlainString();
        };
    }
}
