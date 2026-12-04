package com.horeca.pos;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigDecimal;
import java.net.URI;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.*;
import java.util.concurrent.*;
import java.util.stream.Stream;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/**
 * Module 3: orders and stock (SRS UC-02, UC-03; acceptance tests AT-01 to AT-04 and AT-08).
 *
 * <p>Fixture: one restaurant with the STOCK feature, two tables, a pizza at 800 DA that uses
 * 100 g of cheese (cost 2,000 DA/kg, so 200 DA per pizza), two servers and a cashier.
 */
class OrderingAcceptanceTest extends ApiTestBase {

    String restaurantId;
    String manager;
    String serverA;
    String serverB;
    String cashier;
    String table1;
    String table2;
    String cheese;
    String pizza;

    @BeforeEach
    void menuAndStaff() throws Exception {
        String[] a = activeRestaurant("Pizzeria", "manager.p");
        restaurantId = a[0];
        manager = a[1];
        subscribe(restaurantId, "STOCK");
        String floor = call("POST", "/api/floors", manager, Map.of("name", "RDC")).str("id");
        String room = call("POST", "/api/rooms", manager, Map.of("floorId", floor, "name", "Salle")).str("id");
        table1 = call("POST", "/api/tables", manager, Map.of("roomId", room, "number", "1", "capacity", 4)).str("id");
        table2 = call("POST", "/api/tables", manager, Map.of("roomId", room, "number", "2", "capacity", 4)).str("id");

        cheese = call("POST", "/api/ingredients", manager, Map.of("name", "Fromage", "baseUnit", "G",
            "tracking", "AUTOMATIC", "cost", Map.of("amount", 2000, "per", "KG"))).str("id");
        String category = call("POST", "/api/categories", manager, Map.of("name", "Pizzas")).str("id");
        Res item = call("POST", "/api/items", manager, Map.of("categoryId", category, "name", "Margherita",
            "kind", "RECIPE", "variants", List.of(Map.of("name", "Moyenne", "price", 800))));
        pizza = m(l(item.body().get("variants")).get(0)).get("id").toString();
        assertThat(call("PUT", "/api/variants/" + pizza + "/recipe", manager, Map.of("lines",
            List.of(Map.of("ingredientId", cheese, "quantity", 100, "unit", "G")))).status()).isEqualTo(200);

        serverA = staff(manager, "server.a", "SERVER");
        serverB = staff(manager, "server.b", "SERVER");
        cashier = staff(manager, "cashier.c", "CASHIER");
        setCheese(250);
    }

    @Test
    void at01_submitDeductsStockOnceAndRetryIsIdempotent() throws Exception {
        Map<String, Object> body = tableOrder(table1, 2, UUID.randomUUID());
        Res first = call("POST", "/api/orders", serverA, body);
        assertThat(first.status()).isEqualTo(201);
        assertThat(dec(first.body().get("total"))).isEqualByComparingTo("1600");
        assertThat(first.body().get("table")).isEqualTo("1");
        assertThat(cheeseLeft()).isEqualByComparingTo("50");

        // Same request again (network retry): same bill, one order, stock untouched.
        Res retry = call("POST", "/api/orders", serverA, body);
        assertThat(retry.status()).isEqualTo(200);
        assertThat(retry.body().get("id")).isEqualTo(first.body().get("id"));
        assertThat(l(retry.body().get("orders"))).hasSize(1);
        assertThat(cheeseLeft()).isEqualByComparingTo("50");

        // A second order on the same table joins the same bill (after a delivery, counted at 150 g).
        setCheese(150);
        Res second = call("POST", "/api/orders", serverA, Map.of("requestId", UUID.randomUUID().toString(), "tableId", table1,
            "lines", List.of(Map.of("variantId", pizza, "quantity", 1, "note", "bien cuite"))));
        assertThat(second.status()).as(second.toString()).isEqualTo(201);
        assertThat(second.body().get("id")).isEqualTo(first.body().get("id"));
        assertThat(dec(second.body().get("total"))).isEqualByComparingTo("2400");
        assertThat(cheeseLeft()).isEqualByComparingTo("50");

        Map<String, Object> t1 = tableStatus(serverA, table1);
        assertThat(t1.get("state")).isEqualTo("OCCUPIED");
        assertThat(t1.get("server")).isEqualTo("server.a");
        assertThat(tableStatus(serverA, table2).get("state")).isEqualTo("FREE");
    }

    @Test
    void at02_otherServerReadsButCannotChange() throws Exception {
        Res bill = call("POST", "/api/orders", serverA, tableOrder(table1, 2, UUID.randomUUID()));
        Map<String, Object> order = m(l(bill.body().get("orders")).get(0));
        String line = m(l(order.get("lines")).get(0)).get("id").toString();

        Res seenByB = call("GET", "/api/bills/" + bill.str("id"), serverB, null);
        assertThat(seenByB.status()).isEqualTo(200);
        assertThat(m(l(seenByB.body().get("orders")).get(0)).get("canModify")).isEqualTo(false);
        assertThat(cancel(serverB, order, line, 1, false).code()).isEqualTo("ACCESS_DENIED");

        // The cashier may correct any order.
        assertThat(m(l(call("GET", "/api/bills/" + bill.str("id"), cashier, null).body().get("orders")).get(0)).get("canModify")).isEqualTo(true);
        assertThat(cancel(cashier, order, line, 1, false).status()).isEqualTo(200);
    }

    @Test
    void at03_twoServersRaceForTheLastPortion() throws Exception {
        setCheese(100); // exactly one pizza left
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            Future<Res> a = pool.submit(() -> call("POST", "/api/orders", serverA, tableOrder(table1, 1, UUID.randomUUID())));
            Future<Res> b = pool.submit(() -> call("POST", "/api/orders", serverB, tableOrder(table2, 1, UUID.randomUUID())));
            List<Res> results = List.of(a.get(), b.get());
            assertThat(results).extracting(Res::status).containsExactlyInAnyOrder(201, 409);
            Res refused = results.stream().filter(r -> r.status() == 409).findFirst().orElseThrow();
            assertThat(refused.code()).isEqualTo("STOCK_INSUFFICIENT");
            Map<String, Object> shortage = m(l(m(refused.body().get("details")).get("shortages")).get(0));
            assertThat(shortage.get("ingredient")).isEqualTo("Fromage");
        } finally {
            pool.shutdown();
        }
        assertThat(cheeseLeft()).isEqualByComparingTo("0");
        // The refused order left nothing behind: one table occupied, the other still free.
        assertThat(Stream.of(table1, table2).map(t -> {
            try { return tableStatus(serverA, t).get("state"); } catch (Exception e) { throw new IllegalStateException(e); }
        }).toList()).containsExactlyInAnyOrder("OCCUPIED", "FREE");
    }

    @Test
    void at04_cancellationBeforeAndAfterPreparation() throws Exception {
        Res bill = call("POST", "/api/orders", serverA, tableOrder(table1, 2, UUID.randomUUID()));
        Map<String, Object> order = m(l(bill.body().get("orders")).get(0));
        String line = m(l(order.get("lines")).get(0)).get("id").toString();
        assertThat(cheeseLeft()).isEqualByComparingTo("50");

        // Not prepared yet: the cheese goes back.
        Res afterFirst = call("POST", "/api/orders/" + order.get("id") + "/lines/" + line + "/cancel", serverA,
            Map.of("quantity", 1, "prepared", false, "reason", "client changed his mind", "expectedVersion", order.get("version")));
        assertThat(afterFirst.status()).isEqualTo(200);
        assertThat(dec(afterFirst.body().get("total"))).isEqualByComparingTo("800");
        assertThat(cheeseLeft()).isEqualByComparingTo("150");

        // A screen still showing the old version is refused.
        assertThat(cancel(serverA, order, line, 1, true).code()).isEqualTo("ORDER_CONFLICT");

        // Already prepared: stock stays out and a loss waits for the cashier.
        Map<String, Object> fresh = m(l(afterFirst.body().get("orders")).get(0));
        Res afterSecond = cancel(serverA, fresh, line, 1, true);
        assertThat(afterSecond.status()).isEqualTo(200);
        assertThat(dec(afterSecond.body().get("total"))).isEqualByComparingTo("0");
        assertThat(m(l(afterSecond.body().get("orders")).get(0)).get("status")).isEqualTo("CANCELLED");
        assertThat(cheeseLeft()).isEqualByComparingTo("150");

        assertThat(call("GET", "/api/losses/pending", serverA, null).code()).isEqualTo("ACCESS_DENIED");
        List<Object> pending = call("GET", "/api/losses/pending", cashier, null).list();
        assertThat(pending).hasSize(1);
        Map<String, Object> loss = m(pending.get(0));
        assertThat(dec(loss.get("value"))).isEqualByComparingTo("200");
        assertThat(call("POST", "/api/losses/" + loss.get("id") + "/confirm", cashier, null).body().get("status")).isEqualTo("CONFIRMED");
        assertThat(call("GET", "/api/losses/pending", cashier, null).list()).isEmpty();
        // Confirming a dish loss moves no stock: the cheese already left with the order.
        assertThat(cheeseLeft()).isEqualByComparingTo("150");
    }

    @Test
    void at04_paidUnitsCannotBeCancelled() throws Exception {
        Res bill = call("POST", "/api/orders", serverA, tableOrder(table1, 2, UUID.randomUUID()));
        Map<String, Object> order = m(l(bill.body().get("orders")).get(0));
        String line = m(l(order.get("lines")).get(0)).get("id").toString();
        // Stand-in for a payment of one unit until the payment module records it itself.
        jdbc.update("update order_line set paid_qty = 1 where id = ?::uuid", line);

        assertThat(cancel(serverA, order, line, 2, false).code()).isEqualTo("CONFLICT");
        assertThat(cancel(serverA, order, line, 1, false).status()).isEqualTo(200);
    }

    @Test
    void at08_ordersWithoutTable() throws Exception {
        Res takeaway = call("POST", "/api/orders", cashier, Map.of("requestId", UUID.randomUUID().toString(),
            "channel", "PHONE", "lines", List.of(Map.of("variantId", pizza, "quantity", 1))));
        assertThat(takeaway.status()).isEqualTo(201);
        assertThat(takeaway.body().get("channel")).isEqualTo("PHONE");
        assertThat(takeaway.body().get("tableId")).isNull();

        // More items on the same takeaway bill.
        Res more = call("POST", "/api/orders", cashier, Map.of("requestId", UUID.randomUUID().toString(),
            "billId", takeaway.str("id"), "lines", List.of(Map.of("variantId", pizza, "quantity", 1))));
        assertThat(more.body().get("id")).isEqualTo(takeaway.body().get("id"));
        assertThat(l(more.body().get("orders"))).hasSize(2);

        assertThat(call("GET", "/api/bills", cashier, null).list()).hasSize(1);
        assertThat(call("POST", "/api/orders", cashier, Map.of("requestId", UUID.randomUUID().toString(),
            "channel", "DINE_IN", "lines", List.of(Map.of("variantId", pizza, "quantity", 1)))).code()).isEqualTo("VALIDATION_FAILED");
    }

    @Test
    void transferAndMergeBeforePayment() throws Exception {
        Res bill = call("POST", "/api/orders", serverA, tableOrder(table1, 1, UUID.randomUUID()));
        assertThat(call("POST", "/api/bills/" + bill.str("id") + "/transfer", serverA, Map.of("toTableId", table2)).code())
            .isEqualTo("ACCESS_DENIED");
        Res moved = call("POST", "/api/bills/" + bill.str("id") + "/transfer", cashier, Map.of("toTableId", table2));
        assertThat(moved.status()).isEqualTo(200);
        assertThat(moved.body().get("table")).isEqualTo("2");
        assertThat(moved.body().get("number")).isEqualTo(bill.body().get("number"));
        assertThat(tableStatus(cashier, table1).get("state")).isEqualTo("FREE");

        Res other = call("POST", "/api/orders", serverB, tableOrder(table1, 1, UUID.randomUUID()));
        Res merged = call("POST", "/api/bills/" + moved.str("id") + "/merge", cashier, Map.of("sourceBillId", other.str("id")));
        assertThat(dec(merged.body().get("total"))).isEqualByComparingTo("1600");
        assertThat(l(merged.body().get("orders"))).hasSize(2);
        assertThat(tableStatus(cashier, table1).get("state")).isEqualTo("FREE");
        assertThat(call("GET", "/api/bills", cashier, null).list()).hasSize(1);

        // Once a payment exists, the bill stays where it is (DEC-07 default).
        jdbc.update("update bill set paid_amount = 100 where id = ?::uuid", merged.str("id"));
        assertThat(call("POST", "/api/bills/" + merged.str("id") + "/transfer", cashier, Map.of("toTableId", table1)).code())
            .isEqualTo("CONFLICT");
    }

    @Test
    void liveStreamNotifiesAfterCommit() throws Exception {
        // The query-string token is accepted on the stream only.
        assertThat(call("GET", "/api/floor?access_token=" + serverA, null, null).status()).isEqualTo(401);

        HttpRequest req = HttpRequest.newBuilder(URI.create("http://localhost:" + port + "/api/events?access_token=" + serverB))
            .header("Accept", "text/event-stream").build();
        BlockingQueue<String> received = new LinkedBlockingQueue<>();
        CompletableFuture<HttpResponse<Stream<String>>> stream = HTTP.sendAsync(req, HttpResponse.BodyHandlers.ofLines());
        stream.thenAccept(r -> r.body().forEach(received::add));

        assertThat(waitFor(received, "event:ready")).isTrue();
        call("POST", "/api/orders", serverA, tableOrder(table1, 1, UUID.randomUUID()));
        assertThat(waitFor(received, "event:bill")).isTrue();
        stream.cancel(true);
    }

    // ------------------------------------------------------------------ helpers

    private Map<String, Object> tableOrder(String table, int quantity, UUID requestId) {
        return Map.of("requestId", requestId.toString(), "tableId", table,
            "lines", List.of(Map.of("variantId", pizza, "quantity", quantity)));
    }

    private Res cancel(String token, Map<String, Object> order, String line, int qty, boolean prepared) throws Exception {
        return call("POST", "/api/orders/" + order.get("id") + "/lines/" + line + "/cancel", token,
            Map.of("quantity", qty, "prepared", prepared, "expectedVersion", order.get("version")));
    }

    private void setCheese(int grams) throws Exception {
        Res r = call("POST", "/api/stock/counts", manager, Map.of("ingredientId", cheese, "quantity", grams, "unit", "G"));
        if (r.status() != 200) throw new AssertionError(r.toString());
    }

    private BigDecimal cheeseLeft() throws Exception {
        return call("GET", "/api/stock", manager, null).list().stream().map(ApiTestBase::m)
            .filter(x -> x.get("ingredientId").equals(cheese)).map(x -> dec(x.get("quantity"))).findFirst().orElseThrow();
    }

    private Map<String, Object> tableStatus(String token, String table) throws Exception {
        return call("GET", "/api/floor", token, null).list().stream().map(ApiTestBase::m)
            .filter(x -> x.get("tableId").equals(table)).findFirst().orElseThrow();
    }

    private static boolean waitFor(BlockingQueue<String> lines, String prefix) throws InterruptedException {
        long deadline = System.currentTimeMillis() + 5000;
        while (System.currentTimeMillis() < deadline) {
            String line = lines.poll(200, TimeUnit.MILLISECONDS);
            if (line != null && line.replace(" ", "").startsWith(prefix)) {
                return true;
            }
        }
        return false;
    }
}
