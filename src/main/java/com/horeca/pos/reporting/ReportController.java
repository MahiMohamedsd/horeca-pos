package com.horeca.pos.reporting;

import com.horeca.pos.common.ApiException;
import com.horeca.pos.common.ErrorCode;
import com.horeca.pos.identity.AccessGuard;
import com.horeca.pos.identity.Actor;
import com.horeca.pos.identity.Permission;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

/**
 * Reports for the manager (RAP-01 to RAP-03, FIN-02, FIN-03).
 *
 * <p>{@code GET /api/reports/{kind}?period=DAY|MONTH|QUARTER|YEAR|CUSTOM&date=&from=&to=&format=json|pdf|xlsx&lang=fr|en|ar}.
 * The JSON, the PDF and the Excel file are rendered from the same {@link ReportDocument}, so
 * they always show the same figures. The financial dashboard and the PDF/Excel exports belong
 * to the "advanced reports" feature of the subscription.
 */
@RestController
@RequestMapping("/api/reports")
public class ReportController {

    /** Subscription feature: financial dashboard and exports. */
    static final String REPORTS_PLUS = "REPORTS_PLUS";

    private static final MediaType XLSX =
        MediaType.parseMediaType("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");

    private final AccessGuard guard;
    private final ReportService reports;
    private final PdfRenderer pdf;
    private final XlsxRenderer xlsx;

    public ReportController(AccessGuard guard, ReportService reports, PdfRenderer pdf, XlsxRenderer xlsx) {
        this.guard = guard;
        this.reports = reports;
        this.pdf = pdf;
        this.xlsx = xlsx;
    }

    /** The report kinds, for the reports menu. */
    @GetMapping
    public Map<String, List<String>> kinds() {
        guard.restaurant(Permission.REPORTS_VIEW);
        return Map.of("kinds", ReportService.KINDS);
    }

    @GetMapping("/{kind}")
    public ResponseEntity<?> report(@PathVariable String kind,
                                    @RequestParam(required = false) Period.Kind period,
                                    @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate date,
                                    @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
                                    @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to,
                                    @RequestParam(defaultValue = "json") String format,
                                    @RequestParam(defaultValue = "fr") String lang) {
        if (!ReportService.KINDS.contains(kind)) {
            throw ApiException.notFound();
        }
        boolean export = !"json".equals(format);
        Actor manager = "finance".equals(kind) || export
            ? guard.restaurant(Permission.REPORTS_VIEW, REPORTS_PLUS)
            : guard.restaurant(Permission.REPORTS_VIEW);
        ReportDocument doc = reports.build(manager, kind, Period.of(period, date, from, to), lang);
        return switch (format) {
            case "json" -> ResponseEntity.ok(doc);
            case "pdf" -> file(pdf.render(doc), MediaType.APPLICATION_PDF, doc, "pdf");
            case "xlsx" -> file(xlsx.render(doc), XLSX, doc, "xlsx");
            default -> throw new ApiException(ErrorCode.VALIDATION_FAILED, "format must be json, pdf or xlsx");
        };
    }

    /** A download named like "report-sales-2026-12-01_2026-12-31.pdf". */
    private static ResponseEntity<byte[]> file(byte[] body, MediaType type, ReportDocument doc, String ext) {
        String name = "report-" + doc.kind() + "-" + doc.period().replace(" → ", "_").replace(' ', '_') + "." + ext;
        return ResponseEntity.ok()
            .contentType(type)
            .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.attachment().filename(name).build().toString())
            .body(body);
    }
}
