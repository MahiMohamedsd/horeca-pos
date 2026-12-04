package com.horeca.pos.reporting;

import com.horeca.pos.reporting.ReportDocument.Column;
import com.horeca.pos.reporting.ReportDocument.Table;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.math.BigDecimal;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import org.apache.poi.ss.usermodel.*;
import org.apache.poi.ss.util.WorkbookUtil;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.springframework.stereotype.Component;

/**
 * Writes a report as an Excel workbook: one sheet per table (RAP-03).
 *
 * <p>Numbers are written as real numbers with a cell format, never as text, so the manager can
 * sum and filter them in Excel. Arabic reports get right-to-left sheets.
 */
@Component
public class XlsxRenderer {

    public byte[] render(ReportDocument doc) {
        try (Workbook wb = new XSSFWorkbook(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            Styles st = new Styles(wb);
            Set<String> names = new HashSet<>();
            for (Table t : doc.tables()) {
                Sheet sheet = wb.createSheet(uniqueName(t.title(), names));
                sheet.setRightToLeft("ar".equals(doc.language()));
                int r = 0;
                cell(sheet.createRow(r++), 0, doc.title() + " · " + doc.restaurant(), st.title);
                cell(sheet.createRow(r++), 0, doc.period() + " · " + doc.currency(), st.plain);
                r++;
                Row head = sheet.createRow(r++);
                for (int c = 0; c < t.columns().size(); c++) {
                    cell(head, c, t.columns().get(c).label(), st.header);
                }
                for (List<Object> row : t.rows()) {
                    write(sheet.createRow(r++), t.columns(), row, st, false);
                }
                if (t.totals() != null) {
                    write(sheet.createRow(r++), t.columns(), t.totals(), st, true);
                }
                if (!doc.notes().isEmpty() && t == doc.tables().get(doc.tables().size() - 1)) {
                    r++;
                    for (String note : doc.notes()) {
                        cell(sheet.createRow(r++), 0, note, st.plain);
                    }
                }
                sheet.createFreezePane(0, 4);
                for (int c = 0; c < t.columns().size(); c++) {
                    sheet.autoSizeColumn(c);
                    // Arabic glyphs are measured narrow by POI: leave some room.
                    sheet.setColumnWidth(c, Math.min(255 * 256, sheet.getColumnWidth(c) + 3 * 256));
                }
            }
            wb.write(out);
            return out.toByteArray();
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    private static void write(Row row, List<Column> columns, List<Object> values, Styles st, boolean total) {
        for (int c = 0; c < columns.size() && c < values.size(); c++) {
            Object v = values.get(c);
            if (v == null) {
                continue;
            }
            Cell cell = row.createCell(c);
            if (v instanceof Integer || v instanceof Long) {
                cell.setCellValue(((Number) v).doubleValue());
                cell.setCellStyle(total ? st.intTotal : st.integer);
            } else if (v instanceof BigDecimal n) {
                cell.setCellValue(n.doubleValue());
                cell.setCellStyle(switch (columns.get(c).type()) {
                    case QUANTITY -> total ? st.qtyTotal : st.quantity;
                    case PERCENT -> total ? st.pctTotal : st.percent;
                    case INTEGER -> total ? st.intTotal : st.integer;
                    default -> total ? st.moneyTotal : st.money;
                });
            } else {
                cell.setCellValue(v.toString());
                cell.setCellStyle(total ? st.textTotal : st.plain);
            }
        }
    }

    private static void cell(Row row, int c, String value, CellStyle style) {
        Cell cell = row.createCell(c);
        cell.setCellValue(value);
        cell.setCellStyle(style);
    }

    /** Excel sheet names: at most 31 characters, no []:*?/\ and unique in the workbook. */
    private static String uniqueName(String title, Set<String> used) {
        String base = WorkbookUtil.createSafeSheetName(title);
        String name = base;
        for (int i = 2; !used.add(name.toLowerCase()); i++) {
            String suffix = " (" + i + ")";
            name = base.substring(0, Math.min(base.length(), 31 - suffix.length())) + suffix;
        }
        return name;
    }

    /** Cell styles, created once per workbook (Excel limits their number). */
    private static final class Styles {
        final CellStyle title, header, plain, textTotal, money, moneyTotal, quantity, qtyTotal, integer, intTotal, percent, pctTotal;

        Styles(Workbook wb) {
            DataFormat fmt = wb.createDataFormat();
            Font bold = wb.createFont();
            bold.setBold(true);
            Font big = wb.createFont();
            big.setBold(true);
            big.setFontHeightInPoints((short) 14);
            title = wb.createCellStyle();
            title.setFont(big);
            plain = wb.createCellStyle();
            header = wb.createCellStyle();
            header.setFont(bold);
            header.setFillForegroundColor(IndexedColors.GREY_25_PERCENT.getIndex());
            header.setFillPattern(FillPatternType.SOLID_FOREGROUND);
            header.setBorderBottom(BorderStyle.THIN);
            textTotal = totalOf(wb, plain, bold);
            money = numeric(wb, fmt, "#,##0.00");
            quantity = numeric(wb, fmt, "#,##0.###");
            integer = numeric(wb, fmt, "#,##0");
            percent = numeric(wb, fmt, "0.0\" %\"");
            moneyTotal = totalOf(wb, money, bold);
            qtyTotal = totalOf(wb, quantity, bold);
            intTotal = totalOf(wb, integer, bold);
            pctTotal = totalOf(wb, percent, bold);
        }

        private static CellStyle numeric(Workbook wb, DataFormat fmt, String pattern) {
            CellStyle s = wb.createCellStyle();
            s.setDataFormat(fmt.getFormat(pattern));
            return s;
        }

        private static CellStyle totalOf(Workbook wb, CellStyle base, Font bold) {
            CellStyle s = wb.createCellStyle();
            s.cloneStyleFrom(base);
            s.setFont(bold);
            s.setBorderTop(BorderStyle.THIN);
            return s;
        }
    }
}
