package com.horeca.pos;

import static org.assertj.core.api.Assertions.assertThat;

import java.net.URI;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.*;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/** Module 6: the customer's table QR page (QRP-01..04, PRO-02, PAY-04, AT-07). */
class QrPaymentAcceptanceTest extends ApiTestBase {

    String restaurantId;
    String manager;
    String server;
    String cashier;
    String table;
    String qrToken;
    String pizza;

    @BeforeEach
    void fixture() throws Exception {
        String[] a = activeRestaurant("Chez Nadia", "manager.n");
        restaurantId = a[0];
        manager = a[1];
        String cat = call("POST", "/api/categories", manager, Map.of("name", "Carte")).str("id");
        Res item = call("POST", "/api/items", manager, Map.of("categoryId", cat, "name", "Pizza", "kind", "RECIPE",
            "variants", List.of(Map.of("name", "Normale", "price", 800))));
        pizza = m(l(item.body().get("variants")).get(0)).get("id").toString();
        String floor = call("POST", "/api/floors", manager, Map.of("name", "RDC")).str("id");
        String room = call("POST", "/api/rooms", manager, Map.of("floorId", floor, "name", "Salle")).str("id");
        table = call("POST", "/api/tables", manager, Map.of("roomId", room, "number", "9", "capacity", 4)).str("id");
        String content = call("GET", "/api/tables/" + table + "/qr", manager, null).str("content");
        qrToken = content.substring(content.lastIndexOf('/') + 1);
        server = staff(manager, "server.n", "SERVER");
        cashier = staff(manager, "cashier.n", "CASHIER");
    }

    @Test
    void customerPaysSelectedItemsAndTheSameItemIsNeverPaidTwice() throws Exception {
        assertThat(call("GET", "/api/public/tables/" + qrToken, null, null).body().get("session")).isNull(); // free table
        assertThat(call("GET", "/api/public/tables/unknown", null, null).status()).isEqualTo(404);

        order(3); // 2,400
        String session = call("GET", "/api/public/tables/" + qrToken, null, null).str("session");
        Res bill = call("GET", "/api/public/sessions/" + session + "/bill", null, null);
        assertThat(bill.body().get("table")).isEqualTo("9");
        assertThat(m(bill.body().get("restaurant")).get("name")).isEqualTo("Chez Nadia");
        assertThat(bill.body().get("canPayOnline")).isEqualTo(false);
        String line = m(l(bill.body().get("lines")).get(0)).get("id").toString();
        assertThat(payItems(session, line, 1).code()).isEqualTo("FEATURE_UNAVAILABLE");

        subscribe(restaurantId, "QR_PAYMENT");
        Res phoneA = payItems(session, line, 2);
        assertThat(phoneA.status()).isEqualTo(201);
        // While A is on the provider's page, B cannot take the same pizzas (AT-07).
        Res phoneB = payItems(session, line, 2);
        assertThat(phoneB.code()).isEqualTo("PAYMENT_CONFLICT");
        Map<String, Object> during = call("GET", "/api/public/sessions/" + session + "/bill", null, null).body();
        assertThat(dec(during.get("pending"))).isEqualByComparingTo("1600");
        assertThat(m(l(during.get("lines")).get(0)).get("payable")).isEqualTo(1);

        // A forged confirmation is ignored.
        assertThat(raw("POST", "/api/public/payments/callback/simulator",
            "{\"reference\":\"x\",\"status\":\"PAID\"}", Map.of("x-simulator-signature", "00")).statusCode()).isEqualTo(401);

        // The provider page confirms; the receipt is available to the customer (QRP-03).
        String path = URI.create(phoneA.str("redirectUrl")).getPath();
        assertThat(raw("GET", path, null, Map.of()).body()).contains("Payment simulator", "1600");
        var back = raw("POST", path + "/pay", null, Map.of());
        // Back to this table's page, told which payment to follow (the server builds this address).
        assertThat(back.statusCode()).isEqualTo(303);
        assertThat(back.headers().firstValue("Location").orElseThrow())
            .endsWith("/t/" + qrToken + "?payment=" + phoneA.str("paymentId"));
        assertThat(raw("POST", path + "/pay", null, Map.of()).statusCode()).isEqualTo(410); // used once
        Res status = call("GET", "/api/public/sessions/" + session + "/payments/" + phoneA.str("paymentId"), null, null);
        assertThat(status.body().get("status")).isEqualTo("CONFIRMED");
        assertThat(dec(m(status.body().get("receipt")).get("balanceAfter"))).isEqualByComparingTo("800");

        // B pays the rest and declines on the provider page: the pizza becomes payable again.
        Res rest = call("POST", "/api/public/sessions/" + session + "/payments", null,
            Map.of("requestId", UUID.randomUUID().toString(), "mode", "BALANCE"));
        raw("POST", URI.create(rest.str("redirectUrl")).getPath() + "/decline", null, Map.of());
        Map<String, Object> after = call("GET", "/api/public/sessions/" + session + "/bill", null, null).body();
        assertThat(dec(after.get("paid"))).isEqualByComparingTo("1600");
        assertThat(dec(after.get("pending"))).isEqualByComparingTo("0");
        assertThat(dec(after.get("balance"))).isEqualByComparingTo("800");
        assertThat(l(after.get("payments"))).hasSize(1);
        // Staff see the online payment at the till.
        assertThat(call("GET", "/api/bills/" + order(0).str("id") + "/payments", cashier, null).list()).hasSize(2);
    }

    @Test
    void oldSessionsCloseWhenTheTableIsFreed() throws Exception {
        Res bill = order(1);
        String first = call("GET", "/api/public/tables/" + qrToken, null, null).str("session");
        call("POST", "/api/bills/" + bill.str("id") + "/payments", cashier, Map.of("requestId", UUID.randomUUID().toString(),
            "method", "CARD"));
        call("POST", "/api/bills/" + bill.str("id") + "/free", server, Map.of());

        Res ended = call("GET", "/api/public/sessions/" + first + "/bill", null, null);
        assertThat(ended.status()).isEqualTo(404);
        order(1);
        String second = call("GET", "/api/public/tables/" + qrToken, null, null).str("session");
        assertThat(second).isNotEqualTo(first);
        assertThat(call("GET", "/api/public/sessions/" + first + "/bill", null, null).status()).isEqualTo(404);
        assertThat(l(call("GET", "/api/public/sessions/" + second + "/bill", null, null).body().get("payments"))).isEmpty();
    }

    @Test
    void customerAppliesAPromotionBeforePaying() throws Exception {
        call("POST", "/api/promo-codes", manager, Map.of("code", "ETE", "kind", "FIXED", "value", 300));
        order(2);
        String session = call("GET", "/api/public/tables/" + qrToken, null, null).str("session");
        Res coded = call("POST", "/api/public/sessions/" + session + "/promo", null, Map.of("code", "ete"));
        assertThat(dec(coded.body().get("net"))).isEqualByComparingTo("1300");
        assertThat(coded.body().get("canApplyCode")).isEqualTo(false);
    }

    // ------------------------------------------------------------------ helpers

    /** Adds {@code qty} pizzas to the table (0 just returns the current bill). */
    private Res order(int qty) throws Exception {
        if (qty == 0) {
            return call("POST", "/api/tables/" + table + "/open", server, null);
        }
        return call("POST", "/api/orders", server, Map.of("requestId", UUID.randomUUID().toString(), "tableId", table,
            "lines", List.of(Map.of("variantId", pizza, "quantity", qty))));
    }

    private Res payItems(String session, String line, int units) throws Exception {
        return call("POST", "/api/public/sessions/" + session + "/payments", null, Map.of("requestId", UUID.randomUUID().toString(),
            "mode", "ITEMS", "items", List.of(Map.of("lineId", line, "units", units))));
    }

    private HttpResponse<String> raw(String method, String path, String body, Map<String, String> headers) throws Exception {
        var b = HttpRequest.newBuilder(URI.create("http://localhost:" + port + path)).header("Content-Type", "application/json");
        headers.forEach(b::header);
        b.method(method, body == null ? HttpRequest.BodyPublishers.noBody() : HttpRequest.BodyPublishers.ofString(body));
        return HTTP.send(b.build(), HttpResponse.BodyHandlers.ofString());
    }
}
