package com.horeca.pos;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.ByteArrayInputStream;
import java.net.URI;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.*;
import org.apache.poi.ss.usermodel.Sheet;
import org.apache.poi.ss.usermodel.Workbook;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/**
 * Module 8: reports and notifications (RAP-01 to RAP-03, FIN-02, FIN-03, NOT-01, NOT-02; AT-12).
 *
 * <p>Fixture: cheese at 2,000 DA/kg with an alert at 150 g and 400 g in stock; a pizza sold
 * 800 DA uses 100 g of cheese, so it costs 200 DA in material.
 */
class ReportingAcceptanceTest extends ApiTestBase {

    String restaurantId;
    String manager;
    String server;
    String cashier;
    String pizza;

    @BeforeEach
    void fixture() throws Exception {
        String[] a = activeRestaurant("Bistro", "manager.r");
        restaurantId = a[0];
        manager = a[1];
        for (String f : List.of("STOCK", "REPORTS_PLUS", "NOTIFICATIONS")) {
            subscribe(restaurantId, f);
        }
        String cheese = call("POST", "/api/ingredients", manager, Map.of("name", "Fromage", "baseUnit", "G",
            "tracking", "AUTOMATIC", "cost", Map.of("amount", 2000, "per", "KG"), "lowThreshold", 150)).str("id");
        String category = call("POST", "/api/categories", manager, Map.of("name", "Pizzas")).str("id");
        Res item = call("POST", "/api/items", manager, Map.of("categoryId", category, "name", "Margherita",
            "kind", "RECIPE", "variants", List.of(Map.of("name", "Moyenne", "price", 800))));
        pizza = m(l(item.body().get("variants")).get(0)).get("id").toString();
        call("PUT", "/api/variants/" + pizza + "/recipe", manager, Map.of("lines",
            List.of(Map.of("ingredientId", cheese, "quantity", 100, "unit", "G"))));
        call("POST", "/api/stock/counts", manager, Map.of("ingredientId", cheese, "quantity", 400, "unit", "G"));
        server = staff(manager, "server.r", "SERVER");
        cashier = staff(manager, "cashier.r", "CASHIER");
    }

    /**
     * AT-12: the dashboard, the PDF and the Excel file agree with the source transactions, and
     * revenue, cash flow and material cost are kept apart (FIN-03).
     */
    @Test
    void at12_reportsMatchTheTransactionsInEveryFormat() throws Exception {
        assertThat(call("POST", "/api/register/open", cashier, Map.of("counts", Map.of())).status()).isEqualTo(201);

        // Two pizzas paid in cash (1,600), one paid by card (800); 300 g of cheese used.
        Res first = order(2);
        Res cash = pay(first.str("id"), Map.of("method", "CASH", "received", Map.of("1000", 1, "500", 1, "100", 1)));
        assertThat(cash.status()).isEqualTo(201);
        assertThat(pay(order(1).str("id"), Map.of("method", "CARD", "reference", "TPE-42")).status()).isEqualTo(201);

        // A cash refund of 100 and a rent of 1,000.
        String cashPayment = m(cash.body().get("payment")).get("id").toString();
        assertThat(call("POST", "/api/payments/" + cashPayment + "/refunds", cashier, Map.of("requestId", UUID.randomUUID().toString(),
            "amount", 100, "reason", "boisson offerte")).status()).isEqualTo(201);
        assertThat(call("POST", "/api/expenses", manager, Map.of("category", "RENT", "kind", "FIXED", "amount", 1000,
            "description", "Loyer décembre")).status()).isEqualTo(201);

        // Financial dashboard: 2,400 net − 100 refunds − 600 material − 1,000 expenses = 700.
        Res finance = call("GET", "/api/reports/finance?period=DAY", manager, null);
        assertThat(finance.status()).isEqualTo(200);
        List<Object> indicators = l(m(l(finance.body().get("tables")).get(0)).get("rows"));
        assertThat(value(indicators, 0)).isEqualByComparingTo("2400"); // gross
        assertThat(value(indicators, 3)).isEqualByComparingTo("100");  // refunds
        assertThat(value(indicators, 4)).isEqualByComparingTo("600");  // material cost
        assertThat(value(indicators, 5)).isEqualByComparingTo("1800"); // margin
        assertThat(value(indicators, 9)).isEqualByComparingTo("1000"); // expenses
        assertThat(value(indicators, 10)).isEqualByComparingTo("700"); // result
        List<Object> flow = l(m(l(finance.body().get("tables")).get(1)).get("rows"));
        assertThat(value(flow, 0)).isEqualByComparingTo("2400");       // money received
        assertThat(value(flow, 5)).isEqualByComparingTo("1300");       // net cash flow

        // Sales by payment method.
        Res sales = call("GET", "/api/reports/sales?period=MONTH&lang=en", manager, null);
        Map<String, Object> byMethod = m(l(sales.body().get("tables")).get(2));
        assertThat(byMethod.get("title")).isEqualTo("Payments by method");
        assertThat(l(byMethod.get("rows"))).containsExactly(List.of("Card", 1, 800.0), List.of("Cash", 1, 1600.0));
        // Stored codes are shown in the report's language, never as raw codes.
        Map<String, Object> byChannelAr = m(l(call("GET", "/api/reports/sales?period=MONTH&lang=ar", manager, null).body().get("tables")).get(1));
        assertThat(l(l(byChannelAr.get("rows")).get(0)).get(0)).isEqualTo("سفري");

        // Item margins.
        Map<String, Object> items = m(l(call("GET", "/api/reports/items?period=DAY", manager, null).body().get("tables")).get(0));
        List<Object> row = l(l(items.get("rows")).get(0));
        assertThat(row.get(2)).isEqualTo(3);
        assertThat(dec(row.get(5))).isEqualByComparingTo("1800");
        assertThat(dec(row.get(6))).isEqualByComparingTo("75.0");

        // The PDF (French and Arabic) and the Excel file are produced from the same figures.
        HttpResponse<byte[]> pdf = bytes("/api/reports/finance?period=DAY&format=pdf", manager);
        assertThat(pdf.statusCode()).isEqualTo(200);
        assertThat(pdf.headers().firstValue("Content-Type")).hasValue("application/pdf");
        assertThat(new String(pdf.body(), 0, 5)).isEqualTo("%PDF-");
        assertThat(bytes("/api/reports/sales?period=DAY&format=pdf&lang=ar", manager).statusCode()).isEqualTo(200);

        HttpResponse<byte[]> xlsx = bytes("/api/reports/finance?period=DAY&format=xlsx", manager);
        assertThat(xlsx.statusCode()).isEqualTo(200);
        try (Workbook wb = new XSSFWorkbook(new ByteArrayInputStream(xlsx.body()))) {
            Sheet sheet = wb.getSheetAt(0);
            // Title, period, blank line and header take rows 0 to 3; the result is the 11th indicator.
            assertThat(sheet.getRow(4 + 10).getCell(1).getNumericCellValue()).isEqualTo(700.0);
            assertThat(wb.getSheetAt(1).getRow(4 + 5).getCell(1).getNumericCellValue()).isEqualTo(1300.0);
        }

        // Reports are for managers only.
        assertThat(call("GET", "/api/reports/sales", cashier, null).code()).isEqualTo("ACCESS_DENIED");
        assertThat(call("GET", "/api/reports/nonsense", manager, null).status()).isEqualTo(404);
    }

    /** NOT-01, NOT-02: low stock and stock-out alerts reach managers, with a personal read state. */
    @Test
    void stockAlertsAreNotifiedToManagersOnce() throws Exception {
        assertThat(order(2).status()).isEqualTo(201); // 400 → 200 g, still above 150 g
        assertThat(order(1).status()).isEqualTo(201); // 200 → 100 g: crosses the threshold
        assertThat(order(2).code()).isEqualTo("STOCK_INSUFFICIENT"); // refused, rolled back
        assertThat(order(2).code()).isEqualTo("STOCK_INSUFFICIENT"); // same day: no second alert

        // No printer is set up in this fixture, so tickets also raise printing incidents (staff alerts).
        List<Object> list = stockAlerts(manager);
        assertThat(list).extracting(n -> m(n).get("type")).containsExactly("STOCK_OUT", "LOW_STOCK");
        Map<String, Object> out = m(m(list.get(0)).get("params"));
        assertThat(out.get("ingredient")).isEqualTo("Fromage");
        assertThat(dec(out.get("available"))).isEqualByComparingTo("100");

        // Stock alerts are for managers; servers only get the staff alerts.
        assertThat(stockAlerts(server)).isEmpty();
        assertThat(l(call("GET", "/api/notifications", server, null).body().get("items")))
            .extracting(n -> m(n).get("type")).containsOnly("PRINT_INCIDENT");

        // Read state is personal and per notification.
        int unread = (Integer) call("GET", "/api/notifications", manager, null).body().get("unread");
        String id = m(list.get(0)).get("id").toString();
        assertThat(call("POST", "/api/notifications/" + id + "/read", manager, null).status()).isEqualTo(204);
        assertThat(call("GET", "/api/notifications?unread=true", manager, null).body().get("unread")).isEqualTo(unread - 1);
        assertThat(call("POST", "/api/notifications/" + id + "/read", server, null).status()).isEqualTo(404);
        assertThat(call("POST", "/api/notifications/read-all", manager, null).body().get("marked")).isEqualTo(unread - 1);
        assertThat(call("GET", "/api/notifications", manager, null).body().get("unread")).isEqualTo(0);
        assertThat((Integer) call("GET", "/api/notifications", server, null).body().get("unread")).isPositive();
    }

    private List<Object> stockAlerts(String token) throws Exception {
        return l(call("GET", "/api/notifications", token, null).body().get("items")).stream()
            .filter(n -> !"PRINT_INCIDENT".equals(m(n).get("type"))).toList();
    }

    private Res order(int pizzas) throws Exception {
        return call("POST", "/api/orders", cashier, Map.of("requestId", UUID.randomUUID().toString(), "channel", "TAKEAWAY",
            "lines", List.of(Map.of("variantId", pizza, "quantity", pizzas))));
    }

    private Res pay(String billId, Map<String, Object> body) throws Exception {
        Map<String, Object> b = new HashMap<>(body);
        b.put("requestId", UUID.randomUUID().toString());
        return call("POST", "/api/bills/" + billId + "/payments", cashier, b);
    }

    /** Amount of the n-th indicator row: [label, amount]. */
    private static java.math.BigDecimal value(List<Object> rows, int n) {
        return dec(l(rows.get(n)).get(1));
    }

    private HttpResponse<byte[]> bytes(String path, String token) throws Exception {
        return HTTP.send(HttpRequest.newBuilder(URI.create("http://localhost:" + port + path))
            .header("Authorization", "Bearer " + token).GET().build(), HttpResponse.BodyHandlers.ofByteArray());
    }
}
