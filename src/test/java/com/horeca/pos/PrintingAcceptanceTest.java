package com.horeca.pos;

import static org.assertj.core.api.Assertions.assertThat;

import com.horeca.pos.printing.BridgeService;
import java.net.URI;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.*;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

/**
 * Module 4: printing (SRS FR-IMP-01 to FR-IMP-06).
 *
 * <p>Fixture: kitchen, bar and cash printers; pizzas routed to the kitchen, drinks to the bar.
 * The test plays the role of the print bridge through its HTTP API.
 */
class PrintingAcceptanceTest extends ApiTestBase {

    @Autowired BridgeService bridgeService;

    String manager;
    String server;
    String cashier;
    String table;
    String pizza;
    String soda;
    String kitchen;
    String bar;
    String cash;

    @BeforeEach
    void printersAndMenu() throws Exception {
        String[] a = activeRestaurant("Brasserie", "manager.b");
        manager = a[1];
        kitchen = printer("Cuisine", "KITCHEN", "10.0.0.11:9100");
        bar = printer("Bar", "BAR", "10.0.0.12:9100");
        cash = printer("Caisse", "CASH", "10.0.0.13:9100");
        String pizzas = call("POST", "/api/categories", manager, Map.of("name", "Pizzas", "printerId", kitchen)).str("id");
        String drinks = call("POST", "/api/categories", manager, Map.of("name", "Boissons", "printerId", bar)).str("id");
        pizza = variant(pizzas, "Margherita", 800);
        soda = variant(drinks, "Limonade", 150);
        String floor = call("POST", "/api/floors", manager, Map.of("name", "RDC")).str("id");
        String room = call("POST", "/api/rooms", manager, Map.of("floorId", floor, "name", "Salle")).str("id");
        table = call("POST", "/api/tables", manager, Map.of("roomId", room, "number", "7", "capacity", 4)).str("id");
        server = staff(manager, "server.p", "SERVER");
        cashier = staff(manager, "cashier.p", "CASHIER");
    }

    @Test
    void orderTicketsAreSplitByStationAndPrintedByTheBridge() throws Exception {
        Res bill = order(Map.of("variantId", pizza, "quantity", 2, "note", "sans piment"), Map.of("variantId", soda, "quantity", 3));
        assertThat(bill.status()).isEqualTo(201);

        // No token, no jobs.
        assertThat(bridge("GET", "/api/bridge/jobs", null, null).status()).isEqualTo(401);
        String token = call("POST", "/api/print-bridge/token", manager, null).str("token");
        assertThat(call("POST", "/api/print-bridge/token", server, null).code()).isEqualTo("ACCESS_DENIED");
        assertThat(call("GET", "/api/print-bridge", server, null).body().get("online")).isEqualTo(false);

        List<Map<String, Object>> jobs = claim(token);
        assertThat(jobs).hasSize(2);
        Map<String, Object> kitchenJob = jobs.stream().filter(j -> j.get("printerName").equals("Cuisine")).findFirst().orElseThrow();
        Map<String, Object> barJob = jobs.stream().filter(j -> j.get("printerName").equals("Bar")).findFirst().orElseThrow();
        assertThat(kitchenJob.get("printerAddress")).isEqualTo("10.0.0.11:9100");
        assertThat((String) kitchenJob.get("content")).contains("CUISINE", "Table 7", "2 x Margherita", "! sans piment", "server.p")
            .doesNotContain("Limonade");
        assertThat((String) barJob.get("content")).contains("BAR", "3 x Limonade").doesNotContain("Margherita");
        assertThat(claim(token)).isEmpty(); // already handed out
        assertThat(call("GET", "/api/print-bridge", server, null).body().get("online")).isEqualTo(true);

        assertThat(result(token, kitchenJob.get("id"), true, null)).isEqualTo(204);
        assertThat(result(token, barJob.get("id"), false, "Paper out")).isEqualTo(204);

        // The failure is shown to the staff and can be sent to another printer.
        List<Object> attention = call("GET", "/api/print-jobs/attention", server, null).list();
        assertThat(attention).hasSize(1);
        assertThat(m(attention.get(0)).get("error")).isEqualTo("Paper out");
        Res retried = call("POST", "/api/print-jobs/" + barJob.get("id") + "/retry", server, Map.of("printerId", cash));
        assertThat(retried.body().get("status")).isEqualTo("PENDING");
        assertThat(claim(token)).singleElement().satisfies(j -> assertThat(j.get("printerName")).isEqualTo("Caisse"));
        assertThat(call("POST", "/api/print-jobs/" + kitchenJob.get("id") + "/retry", server, null).code()).isEqualTo("CONFLICT");
    }

    @Test
    void unansweredJobBecomesUnknownAndIsReprintedWithABanner() throws Exception {
        order(Map.of("variantId", pizza, "quantity", 1));
        String token = call("POST", "/api/print-bridge/token", manager, null).str("token");
        Map<String, Object> job = claim(token).get(0);

        // The bridge crashed while printing: after the timeout the outcome is unknown.
        jdbc.update("update print_job set claimed_at = now() - interval '5 minutes' where id = ?::uuid", job.get("id"));
        bridgeService.expireClaims();
        Map<String, Object> unknown = m(call("GET", "/api/print-jobs/attention", server, null).list().get(0));
        assertThat(unknown.get("status")).isEqualTo("UNKNOWN");

        call("POST", "/api/print-jobs/" + job.get("id") + "/retry", server, null);
        assertThat((String) claim(token).get(0).get("content")).startsWith("*** REIMPRESSION ***");
    }

    @Test
    void cancellationTicketGoesToTheSameStation() throws Exception {
        Res bill = order(Map.of("variantId", pizza, "quantity", 2));
        Map<String, Object> o = m(l(bill.body().get("orders")).get(0));
        String line = m(l(o.get("lines")).get(0)).get("id").toString();
        call("POST", "/api/orders/" + o.get("id") + "/lines/" + line + "/cancel", server,
            Map.of("quantity", 1, "prepared", false, "reason", "erreur de saisie", "expectedVersion", o.get("version")));

        List<Object> jobs = call("GET", "/api/print-jobs?refId=" + o.get("id"), server, null).list();
        assertThat(jobs).hasSize(2);
        Map<String, Object> cancel = m(jobs.get(1));
        assertThat(cancel.get("kind")).isEqualTo("CANCELLATION");
        assertThat(cancel.get("printerId")).isEqualTo(kitchen);
        assertThat((String) cancel.get("content")).contains("ANNULATION", "ANNULER 1 x Margherita", "erreur de saisie");
    }

    @Test
    void billReprintsAreMarkedDuplicata() throws Exception {
        Res bill = order(Map.of("variantId", pizza, "quantity", 2), Map.of("variantId", soda, "quantity", 1));
        Res first = call("POST", "/api/bills/" + bill.str("id") + "/print", cashier, null);
        assertThat(first.status()).isEqualTo(201);
        assertThat(first.body().get("printerId")).isEqualTo(cash);
        assertThat((String) first.body().get("content")).contains("Brasserie", "2 x Margherita", "1 600,00", "TOTAL", "1 750,00")
            .doesNotContain("DUPLICATA");

        Res second = call("POST", "/api/bills/" + bill.str("id") + "/print", server, null);
        assertThat(second.body().get("copyNumber")).isEqualTo(1);
        assertThat((String) second.body().get("content")).contains("*** DUPLICATA 1 ***");
    }

    @Test
    void ticketWithoutPrinterIsFlaggedNotLost() throws Exception {
        call("PATCH", "/api/printers/" + kitchen, manager, Map.of("active", false));
        order(Map.of("variantId", pizza, "quantity", 1));
        Map<String, Object> job = m(call("GET", "/api/print-jobs/attention", server, null).list().get(0));
        assertThat(job.get("status")).isEqualTo("ERROR");
        assertThat(job.get("printerId")).isNull();
    }

    // ------------------------------------------------------------------ helpers

    @SafeVarargs
    private Res order(Map<String, Object>... lines) throws Exception {
        return call("POST", "/api/orders", server, Map.of("requestId", UUID.randomUUID().toString(), "tableId", table,
            "lines", List.of(lines)));
    }

    private String printer(String name, String station, String address) throws Exception {
        return call("POST", "/api/printers", manager, Map.of("name", name, "station", station, "address", address)).str("id");
    }

    private String variant(String category, String name, int price) throws Exception {
        Res item = call("POST", "/api/items", manager, Map.of("categoryId", category, "name", name, "kind", "RECIPE",
            "variants", List.of(Map.of("name", "Normale", "price", price))));
        return m(l(item.body().get("variants")).get(0)).get("id").toString();
    }

    private List<Map<String, Object>> claim(String token) throws Exception {
        return bridge("GET", "/api/bridge/jobs", token, null).list().stream().map(ApiTestBase::m).toList();
    }

    private int result(String token, Object jobId, boolean printed, String error) throws Exception {
        Map<String, Object> body = new HashMap<>();
        body.put("printed", printed);
        body.put("error", error);
        return bridge("POST", "/api/bridge/jobs/" + jobId + "/result", token, body).status();
    }

    @SuppressWarnings("unchecked")
    private Res bridge(String method, String path, String token, Object body) throws Exception {
        var b = HttpRequest.newBuilder(URI.create("http://localhost:" + port + path)).header("Content-Type", "application/json");
        if (token != null) b.header("X-Bridge-Token", token);
        b.method(method, body == null ? HttpRequest.BodyPublishers.noBody()
            : HttpRequest.BodyPublishers.ofString(JSON.writeValueAsString(body)));
        HttpResponse<String> resp = HTTP.send(b.build(), HttpResponse.BodyHandlers.ofString());
        String text = resp.body();
        if (text == null || text.isBlank()) return new Res(resp.statusCode(), null, null);
        return text.startsWith("[") ? new Res(resp.statusCode(), null, JSON.readValue(text, List.class))
            : new Res(resp.statusCode(), JSON.readValue(text, Map.class), null);
    }
}
