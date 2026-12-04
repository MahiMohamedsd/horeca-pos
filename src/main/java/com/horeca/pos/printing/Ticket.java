package com.horeca.pos.printing;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.text.DecimalFormat;
import java.text.DecimalFormatSymbols;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * Builds the plain-text body of a ticket for a receipt printer.
 *
 * <p>Width is {@value #WIDTH} characters, which fits 80 mm printers in their normal font and
 * leaves a margin. The bridge adds the printer commands (initialise, cut); the cloud only
 * decides what is written. Amounts are printed as {@code 1 250,00}.
 */
final class Ticket {

    static final int WIDTH = 42;

    private final List<String> lines = new ArrayList<>();

    /** A line centred on the paper. */
    Ticket center(String text) {
        for (String part : wrap(text, WIDTH)) {
            int pad = Math.max(0, (WIDTH - part.length()) / 2);
            lines.add(" ".repeat(pad) + part);
        }
        return this;
    }

    /** A line as is, wrapped when too long. */
    Ticket text(String text) {
        lines.addAll(wrap(text, WIDTH));
        return this;
    }

    /** A line indented by {@code indent} spaces, wrapped under the indent. */
    Ticket indented(int indent, String text) {
        for (String part : wrap(text, WIDTH - indent)) {
            lines.add(" ".repeat(indent) + part);
        }
        return this;
    }

    /** Text on the left and a value aligned on the right, on one line when they fit. */
    Ticket leftRight(String left, String right) {
        int room = WIDTH - right.length() - 1;
        List<String> wrapped = wrap(left, Math.max(room, 10));
        for (int i = 0; i < wrapped.size() - 1; i++) {
            lines.add(wrapped.get(i));
        }
        String last = wrapped.get(wrapped.size() - 1);
        lines.add(last + " ".repeat(Math.max(1, WIDTH - last.length() - right.length())) + right);
        return this;
    }

    Ticket rule() {
        lines.add("-".repeat(WIDTH));
        return this;
    }

    Ticket blank() {
        lines.add("");
        return this;
    }

    String render() {
        return String.join("\n", lines) + "\n";
    }

    /** {@code 1250} becomes {@code 1 250,00}. */
    static String amount(BigDecimal value) {
        DecimalFormatSymbols symbols = new DecimalFormatSymbols(Locale.FRANCE);
        symbols.setGroupingSeparator(' ');
        symbols.setDecimalSeparator(',');
        return new DecimalFormat("#,##0.00", symbols).format(value.setScale(2, RoundingMode.HALF_UP));
    }

    /** Splits on spaces so no line exceeds {@code width}; very long words are cut. */
    static List<String> wrap(String text, int width) {
        List<String> out = new ArrayList<>();
        StringBuilder current = new StringBuilder();
        for (String word : (text == null ? "" : text.strip()).split("\\s+")) {
            while (word.length() > width) {
                if (!current.isEmpty()) {
                    out.add(current.toString());
                    current.setLength(0);
                }
                out.add(word.substring(0, width));
                word = word.substring(width);
            }
            if (current.isEmpty()) {
                current.append(word);
            } else if (current.length() + 1 + word.length() <= width) {
                current.append(' ').append(word);
            } else {
                out.add(current.toString());
                current.setLength(0);
                current.append(word);
            }
        }
        out.add(current.toString());
        return out;
    }
}
