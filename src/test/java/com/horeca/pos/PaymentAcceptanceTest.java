package com.horeca.pos;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/**
 * Module 5: payments and the cash register (CDC sections 10, 11, 12, 15; AT-05, AT-06, AT-07
 * at the till, AT-09 without payouts, AT-11).
 *
 * <p>Fixture: pizza 800, soda 150, tray 4,500; one table; a server, two cashiers.
 */
class PaymentAcceptanceTest extends ApiTestBase {

    String restaurantId;
    String manager;
    String server;
    String cashier;
    String cashier2;
    String table;
    String pizza;
    String soda;
    String tray;

    @BeforeEach
    void fixture() throws Exception {
        String[] a = activeRestaurant("Le Port", "manager.l");
        restaurantId = a[0];
        manager = a[1];
        String cat = call("POST", "/api/categories", manager, Map.of("name", "Carte")).str("id");
        pizza = variant(cat, "Pizza", 800);
        soda = variant(cat, "Soda", 150);
        tray = variant(cat, "Plateau royal", 4500);
        String floor = call("POST", "/api/floors", manager, Map.of("name", "RDC")).str("id");
        String room = call("POST", "/api/rooms", manager, Map.of("floorId", floor, "name", "Salle")).str("id");
        table = call("POST", "/api/tables", manager, Map.of("roomId", room, "number", "5", "capacity", 6)).str("id");
        server = staff(manager, "server.l", "SERVER");
        cashier = staff(manager, "cashier.l", "CASHIER");
        cashier2 = staff(manager, "cashier.m", "CASHIER");
    }

    @Test
    void at05_mixedSplitPaymentsLeaveTheTableOccupied() throws Exception {
        openRegister(cashier, Map.of("100", 5));
        Res bill = order(table, Map.of("variantId", pizza, "quantity", 10)); // 8,000
        String billId = bill.str("id");

        Res cash = pay(cashier, billId, Map.of("method", "CASH", "mode", "AMOUNT", "amount", 2500,
            "received", Map.of("2000", 1, "500", 1)));
        assertThat(cash.status()).isEqualTo(201);
        assertThat(dec(m(cash.body().get("bill")).get("balance"))).isEqualByComparingTo("5500");

        pay(cashier, billId, Map.of("method", "CARD", "mode", "AMOUNT", "amount", 2000, "reference", "TPE-0001"));
        String line = firstLine(bill);
        Res items = pay(cashier, billId, Map.of("method", "CARD", "mode", "ITEMS", "items", List.of(Map.of("lineId", line, "units", 2))));
        assertThat(dec(m(items.body().get("payment")).get("amount"))).isEqualByComparingTo("1600");
        Map<String, Object> after = m(items.body().get("bill"));
        assertThat(dec(after.get("paid"))).isEqualByComparingTo("6100");
        assertThat(dec(after.get("balance"))).isEqualByComparingTo("1900");
        assertThat(call("GET", "/api/bills/" + billId + "/payments", server, null).list()).hasSize(3);

        // Last payment in cash: 2,000 received, 100 given back from the drawer.
        Res last = pay(cashier, billId, Map.of("method", "CASH", "mode", "BALANCE", "received", Map.of("2000", 1)));
        assertThat(m(last.body().get("cash")).get("giveBack")).isEqualTo(Map.of("100", 1));
        assertThat(m(last.body().get("bill")).get("settled")).isEqualTo(true);

        // Receipts: one per transaction, each with the balance left (PAY-05).
        String lastId = m(last.body().get("payment")).get("id").toString();
        Res receipt = call("GET", "/api/payments/" + lastId + "/receipt", cashier, null);
        assertThat(dec(receipt.body().get("balanceAfter"))).isEqualByComparingTo("0");
        assertThat(dec(receipt.body().get("change"))).isEqualByComparingTo("100");
        assertThat(jdbc.queryForObject("select count(*) from print_job where kind = 'RECEIPT'", Integer.class)).isEqualTo(4);

        // PAY-07: paid but not freed; no new order until a person frees it (ESP-07).
        assertThat(tableState(server)).isEqualTo("PAID");
        assertThat(order(table, Map.of("variantId", soda, "quantity", 1)).code()).isEqualTo("CONFLICT");
        assertThat(pay(cashier, billId, Map.of("method", "CARD")).code()).isEqualTo("PAYMENT_CONFLICT"); // nothing left to pay
        assertThat(call("POST", "/api/bills/" + billId + "/free", server, Map.of()).body().get("status")).isEqualTo("CLOSED");
        assertThat(tableState(server)).isEqualTo("FREE");
    }

    @Test
    void at06_cashChangeDrawerAndClosingGap() throws Exception {
        openRegister(cashier, Map.of("500", 1));
        assertThat(call("POST", "/api/register/open", cashier2, Map.of("counts", Map.of())).code()).isEqualTo("CONFLICT");

        Res first = order(null, Map.of("variantId", tray, "quantity", 1));
        Res paid = pay(cashier, first.str("id"), Map.of("method", "CASH", "received", Map.of("2000", 1, "1000", 3)));
        Map<String, Object> cash = m(paid.body().get("cash"));
        assertThat(dec(cash.get("received"))).isEqualByComparingTo("5000");
        assertThat(dec(cash.get("change"))).isEqualByComparingTo("500");
        assertThat(cash.get("giveBack")).isEqualTo(Map.of("500", 1));
        assertThat(m(call("GET", "/api/register", cashier, null).body().get("drawer"))).isEqualTo(Map.of("2000", 1, "1000", 3));

        // Another cashier cannot use this drawer.
        Res second = order(null, Map.of("variantId", tray, "quantity", 1));
        assertThat(pay(cashier2, second.str("id"), Map.of("method", "CASH", "received", Map.of("2000", 3))).code())
            .isEqualTo("CONFLICT");

        // No 500 left: exact change impossible, the manager must step in (CAI-04).
        Res refused = pay(cashier, second.str("id"), Map.of("method", "CASH", "received", Map.of("2000", 2, "1000", 1)));
        assertThat(refused.code()).isEqualTo("CHANGE_UNAVAILABLE");
        Map<String, Object> wrong = new HashMap<>(Map.of("method", "CASH", "received", Map.of("2000", 2, "1000", 1),
            "managerApproval", Map.of("username", "manager.l", "password", "nope")));
        assertThat(pay(cashier, second.str("id"), wrong).code()).isEqualTo("ACCESS_DENIED");
        Map<String, Object> approved = new HashMap<>(Map.of("method", "CASH", "received", Map.of("2000", 2, "1000", 1),
            "managerApproval", Map.of("username", "manager.l", "password", "manager-pass")));
        Res withApproval = pay(cashier, second.str("id"), approved);
        assertThat(withApproval.status()).isEqualTo(201);
        assertThat(dec(m(withApproval.body().get("cash")).get("changeShortfall"))).isEqualByComparingTo("500");
        assertThat(auditActions(restaurantId)).contains("CHANGE_OVERRIDE:OK", "CHANGE_OVERRIDE:REFUSED");

        // Closing: one 1,000 note is missing from the recount.
        Res report = call("POST", "/api/register/close", cashier, Map.of("counts", Map.of("2000", 3, "1000", 3)));
        assertThat(report.status()).isEqualTo(200);
        assertThat(dec(report.body().get("expectedTotal"))).isEqualByComparingTo("10000");
        assertThat(dec(report.body().get("countedTotal"))).isEqualByComparingTo("9000");
        assertThat(dec(report.body().get("difference"))).isEqualByComparingTo("-1000");
        Map<String, Object> cashLine = l(report.body().get("payments")).stream().map(ApiTestBase::m)
            .filter(x -> x.get("method").equals("CASH")).findFirst().orElseThrow();
        assertThat(dec(cashLine.get("amount"))).isEqualByComparingTo("9000");
        Map<String, Object> thousands = l(report.body().get("denominations")).stream().map(ApiTestBase::m)
            .filter(x -> x.get("value").equals("1000")).findFirst().orElseThrow();
        assertThat(thousands.get("difference")).isEqualTo(-1);
    }

    @Test
    void at07_aUnitIsPaidOnlyOnceAndRetriesAreIdempotent() throws Exception {
        Res bill = order(table, Map.of("variantId", pizza, "quantity", 1));
        String line = firstLine(bill);
        Map<String, Object> body = Map.of("requestId", UUID.randomUUID().toString(), "method", "CARD", "mode", "ITEMS",
            "items", List.of(Map.of("lineId", line, "units", 1)));
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            Future<Res> a = pool.submit(() -> pay(cashier, bill.str("id"), Map.of("method", "CARD", "mode", "ITEMS",
                "items", List.of(Map.of("lineId", line, "units", 1)))));
            Future<Res> b = pool.submit(() -> call("POST", "/api/bills/" + bill.str("id") + "/payments", cashier2, body));
            assertThat(List.of(a.get(), b.get())).extracting(Res::status).containsExactlyInAnyOrder(201, 409);
        } finally {
            pool.shutdown();
        }
        assertThat(call("GET", "/api/bills/" + bill.str("id") + "/payments", cashier, null).list()).hasSize(1);
        // Paid units cannot be cancelled (ANN-02).
        Map<String, Object> o = m(l(call("GET", "/api/bills/" + bill.str("id"), server, null).body().get("orders")).get(0));
        assertThat(call("POST", "/api/orders/" + o.get("id") + "/lines/" + line + "/cancel", server,
            Map.of("quantity", 1, "prepared", false, "expectedVersion", o.get("version"))).code()).isEqualTo("CONFLICT");

        // A retried request returns the first payment.
        Res next = order(null, Map.of("variantId", soda, "quantity", 1));
        Map<String, Object> retry = Map.of("requestId", UUID.randomUUID().toString(), "method", "CARD");
        Res r1 = call("POST", "/api/bills/" + next.str("id") + "/payments", cashier, retry);
        Res r2 = call("POST", "/api/bills/" + next.str("id") + "/payments", cashier, retry);
        assertThat(r1.status()).isEqualTo(201);
        assertThat(r2.status()).isEqualTo(200);
        assertThat(m(r2.body().get("payment")).get("id")).isEqualTo(m(r1.body().get("payment")).get("id"));
    }

    @Test
    void freeAmountPaysOldestLinesFirstAndLocksTouchedUnits() throws Exception {
        Res bill = order(table, Map.of("variantId", pizza, "quantity", 1));
        order(table, Map.of("variantId", soda, "quantity", 2));
        Res paid = pay(cashier, bill.str("id"), Map.of("method", "CARD", "mode", "AMOUNT", "amount", 500));
        assertThat(dec(m(paid.body().get("bill")).get("balance"))).isEqualByComparingTo("600");

        List<Object> orders = l(m(paid.body().get("bill")).get("orders"));
        Map<String, Object> first = m(orders.get(0));
        Map<String, Object> second = m(orders.get(1));
        Map<String, Object> pizzaLine = m(l(first.get("lines")).get(0));
        assertThat(pizzaLine.get("paid")).isEqualTo(1); // partly paid unit counts as paid
        assertThat(cancel(server, first, pizzaLine.get("id"), 1).code()).isEqualTo("CONFLICT");
        assertThat(cancel(server, second, m(l(second.get("lines")).get(0)).get("id"), 1).status()).isEqualTo(200);

        assertThat(pay(cashier, bill.str("id"), Map.of("method", "CARD", "mode", "AMOUNT", "amount", "10.5")).code())
            .isEqualTo("VALIDATION_FAILED");
        assertThat(pay(cashier, bill.str("id"), Map.of("method", "CARD", "mode", "AMOUNT", "amount", 1000)).code())
            .isEqualTo("PAYMENT_CONFLICT");
    }

    @Test
    void promotionLowersWhatIsPaidOneCodePerBill() throws Exception {
        assertThat(call("POST", "/api/promo-codes", manager, Map.of("code", "welcome10", "kind", "PERCENT", "value", 10)).status())
            .isEqualTo(201);
        call("POST", "/api/promo-codes", manager, Map.of("code", "OLD", "kind", "FIXED", "value", 100, "endsOn", "2020-01-01"));
        assertThat(call("POST", "/api/promo-codes", server, Map.of("code", "X", "kind", "FIXED", "value", 1)).code())
            .isEqualTo("ACCESS_DENIED");

        Res bill = order(table, Map.of("variantId", pizza, "quantity", 2)); // 1,600
        assertThat(call("POST", "/api/bills/" + bill.str("id") + "/promo", cashier, Map.of("code", "OLD")).code()).isEqualTo("CONFLICT");
        Res coded = call("POST", "/api/bills/" + bill.str("id") + "/promo", cashier, Map.of("code", " Welcome10 "));
        assertThat(dec(coded.body().get("discount"))).isEqualByComparingTo("160");
        assertThat(dec(coded.body().get("net"))).isEqualByComparingTo("1440");
        assertThat(call("POST", "/api/bills/" + bill.str("id") + "/promo", cashier, Map.of("code", "WELCOME10")).code())
            .isEqualTo("CONFLICT");

        Res one = pay(cashier, bill.str("id"), Map.of("method", "CARD", "mode", "ITEMS",
            "items", List.of(Map.of("lineId", firstLine(bill), "units", 1))));
        assertThat(dec(m(one.body().get("payment")).get("amount"))).isEqualByComparingTo("720");
        Res rest = pay(cashier, bill.str("id"), Map.of("method", "CARD"));
        assertThat(dec(m(rest.body().get("payment")).get("amount"))).isEqualByComparingTo("720");
        assertThat(m(rest.body().get("bill")).get("settled")).isEqualTo(true);
        assertThat(m(call("GET", "/api/promo-codes", manager, null).list().stream().map(ApiTestBase::m)
            .filter(p -> p.get("code").equals("WELCOME10")).findFirst().orElseThrow()).get("uses")).isEqualTo(1);
    }

    @Test
    void platformOrderIsDeclaredPaidWithoutCash() throws Exception {
        assertThat(call("POST", "/api/partners", manager, Map.of("name", "Yassir", "code", "YAS",
            "commissionKind", "PERCENT", "commissionValue", 15)).code()).isEqualTo("FEATURE_UNAVAILABLE");
        subscribe(restaurantId, "PARTNERS");
        assertThat(call("POST", "/api/partners", manager, Map.of("name", "Yassir", "code", "YAS",
            "commissionKind", "PERCENT", "commissionValue", 15)).status()).isEqualTo(201);
        openRegister(cashier, Map.of());

        Res bill = order(null, "PLATFORM", Map.of("variantId", pizza, "quantity", 2));
        assertThat(pay(cashier, bill.str("id"), Map.of("method", "PLATFORM")).code()).isEqualTo("CONFLICT");
        assertThat(call("POST", "/api/bills/" + bill.str("id") + "/partner", cashier, Map.of("code", "yas")).status()).isEqualTo(200);
        assertThat(call("POST", "/api/bills/" + bill.str("id") + "/promo", cashier, Map.of("code", "ANY")).code()).isEqualTo("CONFLICT");

        Res paid = pay(cashier, bill.str("id"), Map.of("method", "PLATFORM"));
        assertThat(paid.status()).isEqualTo(201);
        assertThat(dec(m(paid.body().get("payment")).get("amount"))).isEqualByComparingTo("1600"); // menu price kept
        assertThat(m(paid.body().get("bill")).get("status")).isEqualTo("CLOSED");
        assertThat(m(call("GET", "/api/register", cashier, null).body().get("drawer"))).isEmpty(); // no cash in the drawer
        assertThat(jdbc.queryForObject("select commission_value from bill where id = ?::uuid", java.math.BigDecimal.class,
            bill.str("id"))).isEqualByComparingTo("15");
    }

    @Test
    void cashRefundsAreCappedAndIdempotent() throws Exception {
        openRegister(cashier, Map.of("500", 4));
        Res bill = order(table, Map.of("variantId", pizza, "quantity", 2));
        Res paid = pay(cashier, bill.str("id"), Map.of("method", "CASH", "received", Map.of("1000", 1, "500", 1, "100", 1)));
        String paymentId = m(paid.body().get("payment")).get("id").toString();

        Map<String, Object> refund = Map.of("requestId", UUID.randomUUID().toString(), "amount", 500, "reason", "pizza froide");
        Res first = call("POST", "/api/payments/" + paymentId + "/refunds", cashier, refund);
        Res again = call("POST", "/api/payments/" + paymentId + "/refunds", cashier, refund);
        assertThat(first.status()).isEqualTo(201);
        assertThat(again.body().get("id")).isEqualTo(first.body().get("id"));
        assertThat(call("POST", "/api/payments/" + paymentId + "/refunds", cashier, Map.of("requestId", UUID.randomUUID().toString(),
            "amount", 1200, "reason", "x")).code()).isEqualTo("PAYMENT_CONFLICT");

        Map<String, Object> billNow = call("GET", "/api/bills/" + bill.str("id"), cashier, null).body();
        assertThat(dec(billNow.get("refunded"))).isEqualByComparingTo("500");
        assertThat(billNow.get("settled")).isEqualTo(true); // refunds never reopen the balance
        // Drawer: 2,000 at opening + 1,600 received exactly - 500 refunded.
        assertThat(dec(call("GET", "/api/register", cashier, null).body().get("drawerTotal"))).isEqualByComparingTo("3100");
    }

    @Test
    void at11_unpaidReleaseNeedsTheManager() throws Exception {
        Res bill = order(table, Map.of("variantId", pizza, "quantity", 3));
        pay(cashier, bill.str("id"), Map.of("method", "CARD", "mode", "AMOUNT", "amount", 800));
        assertThat(call("POST", "/api/bills/" + bill.str("id") + "/free", server, Map.of("reason", "client parti")).code())
            .isEqualTo("ACCESS_DENIED");
        Res freed = call("POST", "/api/bills/" + bill.str("id") + "/free", cashier, Map.of("reason", "client parti",
            "managerApproval", Map.of("username", "manager.l", "password", "manager-pass")));
        assertThat(freed.body().get("status")).isEqualTo("CLOSED");
        assertThat(jdbc.queryForObject("select unpaid_loss from bill where id = ?::uuid", java.math.BigDecimal.class,
            bill.str("id"))).isEqualByComparingTo("1600");
        assertThat(dec(freed.body().get("paid"))).isEqualByComparingTo("800"); // the sale and payments are kept
        assertThat(auditActions(restaurantId)).contains("UNPAID_RELEASE:OK");
        assertThat(tableState(server)).isEqualTo("FREE");
    }

    // ------------------------------------------------------------------ helpers

    private String variant(String category, String name, int price) throws Exception {
        Res item = call("POST", "/api/items", manager, Map.of("categoryId", category, "name", name, "kind", "RECIPE",
            "variants", List.of(Map.of("name", "Normal", "price", price))));
        return m(l(item.body().get("variants")).get(0)).get("id").toString();
    }

    private void openRegister(String token, Map<String, Integer> counts) throws Exception {
        Res r = call("POST", "/api/register/open", token, Map.of("counts", counts));
        if (r.status() != 201) throw new AssertionError(r.toString());
    }

    @SafeVarargs
    private Res order(String tableId, Map<String, Object>... lines) throws Exception {
        return order(tableId, "TAKEAWAY", lines);
    }

    @SafeVarargs
    private Res order(String tableId, String channel, Map<String, Object>... lines) throws Exception {
        Map<String, Object> body = new HashMap<>(Map.of("requestId", UUID.randomUUID().toString(), "lines", List.of(lines)));
        if (tableId != null) body.put("tableId", tableId);
        else body.put("channel", channel);
        return call("POST", "/api/orders", tableId != null ? server : cashier, body);
    }

    private Res pay(String token, String billId, Map<String, Object> body) throws Exception {
        Map<String, Object> b = new HashMap<>(body);
        b.putIfAbsent("requestId", UUID.randomUUID().toString());
        return call("POST", "/api/bills/" + billId + "/payments", token, b);
    }

    private Res cancel(String token, Map<String, Object> order, Object line, int qty) throws Exception {
        return call("POST", "/api/orders/" + order.get("id") + "/lines/" + line + "/cancel", token,
            Map.of("quantity", qty, "prepared", false, "expectedVersion", order.get("version")));
    }

    private static String firstLine(Res bill) {
        return m(l(m(l(bill.body().get("orders")).get(0)).get("lines")).get(0)).get("id").toString();
    }

    private String tableState(String token) throws Exception {
        return call("GET", "/api/floor", token, null).list().stream().map(ApiTestBase::m)
            .filter(x -> x.get("tableId").equals(table)).findFirst().orElseThrow().get("state").toString();
    }
}
