package com.horeca.pos.reporting;

import com.horeca.pos.reporting.ReportDocument.Column;
import com.horeca.pos.reporting.ReportDocument.Table;
import com.horeca.pos.reporting.ReportDocument.Type;
import java.awt.Color;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.util.List;
import com.lowagie.text.*;
import com.lowagie.text.pdf.BaseFont;
import com.lowagie.text.pdf.PdfPCell;
import com.lowagie.text.pdf.PdfPTable;
import com.lowagie.text.pdf.PdfWriter;
import org.springframework.stereotype.Component;

/**
 * Writes a report as a printable A4 PDF (RAP-03).
 *
 * <p>The DejaVu Sans font is embedded so French accents and Arabic letters print the same on
 * every computer. For Arabic, tables run right to left; OpenPDF shapes and joins Arabic letters
 * itself when the run direction is RTL.
 */
@Component
public class PdfRenderer {

    private static final Color HEADER_BG = new Color(235, 235, 235);
    private final BaseFont regular;
    private final BaseFont bold;

    public PdfRenderer() {
        this.regular = font("/fonts/DejaVuSans.ttf");
        this.bold = font("/fonts/DejaVuSans-Bold.ttf");
    }

    public byte[] render(ReportDocument doc) {
        boolean rtl = "ar".equals(doc.language());
        int direction = rtl ? PdfWriter.RUN_DIRECTION_RTL : PdfWriter.RUN_DIRECTION_LTR;
        Font titleFont = new Font(bold, 15);
        Font headFont = new Font(bold, 8.5f);
        Font cellFont = new Font(regular, 8.5f);
        Font totalFont = new Font(bold, 8.5f);
        Font small = new Font(regular, 8, Font.NORMAL, Color.DARK_GRAY);

        ByteArrayOutputStream out = new ByteArrayOutputStream();
        Document pdf = new Document(widest(doc) > 6 ? PageSize.A4.rotate() : PageSize.A4, 32, 32, 36, 36);
        PdfWriter.getInstance(pdf, out);
        pdf.addTitle(doc.title() + " - " + doc.restaurant());
        pdf.open();
        try {
            // Header block: a one-column table, so Arabic text gets the right direction too.
            PdfPTable header = new PdfPTable(1);
            header.setWidthPercentage(100);
            header.setRunDirection(direction);
            header.addCell(plain(doc.title() + " · " + doc.restaurant(), titleFont, rtl));
            header.addCell(plain(doc.period() + " · " + doc.currency() + " · " + Formats.GENERATED.format(doc.generatedAt()), small, rtl));
            pdf.add(header);

            for (Table t : doc.tables()) {
                PdfPTable caption = new PdfPTable(1);
                caption.setWidthPercentage(100);
                caption.setRunDirection(direction);
                caption.setSpacingBefore(14);
                caption.addCell(plain(t.title(), new Font(bold, 11), rtl));
                pdf.add(caption);

                PdfPTable table = new PdfPTable(t.columns().size());
                table.setWidthPercentage(100);
                table.setRunDirection(direction);
                table.setHeaderRows(1);
                table.setWidths(widths(t.columns()));
                for (Column c : t.columns()) {
                    PdfPCell cell = cell(c.label(), headFont, Element.ALIGN_CENTER);
                    cell.setBackgroundColor(HEADER_BG);
                    table.addCell(cell);
                }
                for (List<Object> row : t.rows()) {
                    addRow(table, t.columns(), row, cellFont);
                }
                if (t.totals() != null) {
                    addRow(table, t.columns(), t.totals(), totalFont);
                }
                if (t.rows().isEmpty() && t.totals() == null) {
                    PdfPCell empty = cell("—", cellFont, Element.ALIGN_CENTER);
                    empty.setColspan(t.columns().size());
                    table.addCell(empty);
                }
                pdf.add(table);
            }

            if (!doc.notes().isEmpty()) {
                PdfPTable notes = new PdfPTable(1);
                notes.setWidthPercentage(100);
                notes.setRunDirection(direction);
                notes.setSpacingBefore(14);
                doc.notes().forEach(n -> notes.addCell(plain("• " + n, small, rtl)));
                pdf.add(notes);
            }
        } finally {
            pdf.close();
        }
        return out.toByteArray();
    }

    private static void addRow(PdfPTable table, List<Column> columns, List<Object> values, Font font) {
        for (int c = 0; c < columns.size(); c++) {
            Object v = c < values.size() ? values.get(c) : null;
            Type type = columns.get(c).type();
            boolean numeric = v instanceof Number && type != Type.TEXT;
            PdfPCell cell = cell(Formats.text(v, type), font, numeric ? Element.ALIGN_RIGHT : Element.ALIGN_LEFT);
            if (numeric) {
                // Figures always read left to right. Without this, the bidirectional algorithm of
                // an Arabic table would reorder the digit groups around the spaces ("400,00 2").
                cell.setRunDirection(PdfWriter.RUN_DIRECTION_LTR);
            }
            table.addCell(cell);
        }
    }

    /** A bordered table cell; figures are aligned right, text follows the table's direction. */
    private static PdfPCell cell(String text, Font font, int align) {
        PdfPCell cell = new PdfPCell(new Phrase(text, font));
        cell.setHorizontalAlignment(align);
        cell.setPadding(3.5f);
        cell.setBorderColor(Color.LIGHT_GRAY);
        return cell;
    }

    private static PdfPCell plain(String text, Font font, boolean rtl) {
        PdfPCell cell = new PdfPCell(new Phrase(text, font));
        cell.setBorder(Rectangle.NO_BORDER);
        cell.setHorizontalAlignment(rtl ? Element.ALIGN_RIGHT : Element.ALIGN_LEFT);
        cell.setPaddingBottom(4);
        return cell;
    }

    /** Text columns get twice the width of figure columns. */
    private static float[] widths(List<Column> columns) {
        float[] w = new float[columns.size()];
        for (int i = 0; i < w.length; i++) {
            w[i] = columns.get(i).type() == Type.TEXT ? 2f : 1f;
        }
        return w;
    }

    private static int widest(ReportDocument doc) {
        return doc.tables().stream().mapToInt(t -> t.columns().size()).max().orElse(1);
    }

    private static BaseFont font(String path) {
        try (InputStream in = PdfRenderer.class.getResourceAsStream(path)) {
            if (in == null) {
                throw new IllegalStateException("Missing font " + path);
            }
            return BaseFont.createFont(path, BaseFont.IDENTITY_H, BaseFont.EMBEDDED, true, in.readAllBytes(), null);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }
}
