package com.horeca.pos;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Instant;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.*;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/** Module 7: back office (ACH, INV, STK-05..08, PLT-03..05, FIN-01, ESP-06). */
class BackOfficeAcceptanceTest extends ApiTestBase {

    String restaurantId;
    String manager;
    String server;
    String cashier;

    @BeforeEach
    void fixture() throws Exception {
        String[] a = activeRestaurant("Le Jardin", "manager.j");
        restaurantId = a[0];
        manager = a[1];
        server = staff(manager, "server.j", "SERVER");
        cashier = staff(manager, "cashier.j", "CASHIER");
    }

    @Test
    void purchasesFeedStockAndWeightedAverageCost() throws Exception {
        subscribe(restaurantId, "STOCK");
        String cheese = ingredient("Fromage", "G", "AUTOMATIC");
        String supplier = call("POST", "/api/suppliers", manager, Map.of("name", "Laiterie")).code();
        assertThat(supplier).isEqualTo("FEATURE_UNAVAILABLE");
        subscribe(restaurantId, "PURCHASES");
        supplier = call("POST", "/api/suppliers", manager, Map.of("name", "Laiterie", "phone", "0550")).str("id");

        Res first = purchase(supplier, cheese, 2, "KG", 4000);
        assertThat(first.status()).isEqualTo(201);
        assertThat(dec(m(l(first.body().get("lines")).get(0)).get("unitCost"))).isEqualByComparingTo("2");
        purchase(supplier, cheese, 1, "KG", 2600);
        // (2,000 g x 2 + 1,000 g x 2.6) / 3,000 g = 2.2 per gram
        assertThat(ingredientCost(cheese)).isEqualByComparingTo("2.2");
        assertThat(level(cheese)).isEqualByComparingTo("3000");
        assertThat(call("GET", "/api/ingredients/" + cheese + "/price-history", manager, null).list()).hasSize(2);
        assertThat(call("POST", "/api/suppliers", server, Map.of("name", "X")).code()).isEqualTo("ACCESS_DENIED");

        // Physical inventory: 100 g missing, valued at the average cost.
        String sugar = ingredient("Sucre", "G", "MANUAL");
        Res inv = call("POST", "/api/inventories", manager, Map.of("note", "fin de mois", "lines", List.of(
            Map.of("ingredientId", cheese, "quantity", "2.9", "unit", "KG", "reason", "écart"),
            Map.of("ingredientId", sugar, "state", "LOW"))));
        assertThat(inv.status()).isEqualTo(201);
        Map<String, Object> cheeseLine = l(inv.body().get("lines")).stream().map(ApiTestBase::m)
            .filter(x -> x.get("ingredientId").equals(cheese)).findFirst().orElseThrow();
        assertThat(dec(cheeseLine.get("difference"))).isEqualByComparingTo("-100");
        assertThat(dec(cheeseLine.get("value"))).isEqualByComparingTo("-220");
        assertThat(level(cheese)).isEqualByComparingTo("2900");
        List<Object> moves = call("GET", "/api/stock/movements?ingredientId=" + cheese, manager, null).list();
        assertThat(moves.stream().map(x -> m(x).get("kind")).toList()).containsExactly("INVENTORY_ADJUST", "RECEIPT", "RECEIPT");
    }

    @Test
    void manualChecksAndSubRecipeProduction() throws Exception {
        subscribe(restaurantId, "STOCK");
        String sugar = ingredient("Sucre", "G", "MANUAL");
        assertThat(call("PUT", "/api/ingredients/" + sugar + "/check-schedule", manager,
            Map.of("frequency", "DAILY", "mode", "STATE")).status()).isEqualTo(200);
        assertThat(call("GET", "/api/stock/checks/due", server, null).list()).hasSize(1);
        assertThat(call("POST", "/api/stock/checks", server, Map.of("ingredientId", sugar)).code()).isEqualTo("VALIDATION_FAILED");
        assertThat(call("POST", "/api/stock/checks", server, Map.of("ingredientId", sugar, "state", "OUT")).status()).isEqualTo(201);
        assertThat(call("GET", "/api/stock/checks/due", server, null).list()).isEmpty();

        // Dough: 1 kg of flour gives 1.5 kg of dough.
        String flour = ingredient("Farine", "G", "AUTOMATIC");
        Res dough = call("POST", "/api/ingredients", manager, Map.of("name", "Pâte", "baseUnit", "G", "tracking", "AUTOMATIC",
            "subRecipe", true));
        String doughId = dough.str("id");
        call("PUT", "/api/ingredients/" + doughId + "/recipe", manager, Map.of("yieldQuantity", 1500, "yieldUnit", "G",
            "lines", List.of(Map.of("ingredientId", flour, "quantity", 1000, "unit", "G"))));
        call("POST", "/api/stock/counts", manager, Map.of("ingredientId", flour, "quantity", 3, "unit", "KG"));

        Res produced = call("POST", "/api/productions", manager, Map.of("ingredientId", doughId, "quantity", 3, "unit", "KG"));
        assertThat(produced.status()).isEqualTo(201);
        assertThat(dec(produced.body().get("quantity"))).isEqualByComparingTo("3000");
        assertThat(level(flour)).isEqualByComparingTo("1000");
        assertThat(call("POST", "/api/productions", manager, Map.of("ingredientId", doughId, "quantity", 3, "unit", "KG")).code())
            .isEqualTo("STOCK_INSUFFICIENT");
        assertThat(call("POST", "/api/productions", manager, Map.of("ingredientId", flour, "quantity", 1)).code()).isEqualTo("CONFLICT");

        // A return to the supplier leaves the stock with its reason.
        Res returned = call("POST", "/api/stock/returns", manager, Map.of("ingredientId", flour, "quantity", 200, "reason", "humide"));
        assertThat(dec(returned.body().get("quantity"))).isEqualByComparingTo("800");
    }

    @Test
    void partnerStatementMatchesTheCdcExample() throws Exception {
        subscribe(restaurantId, "PARTNERS");
        String partner = call("POST", "/api/partners", manager, Map.of("name", "Yassir", "code", "YAS",
            "commissionKind", "PERCENT", "commissionValue", 20)).str("id");
        String cat = call("POST", "/api/categories", manager, Map.of("name", "Carte")).str("id");
        Res item = call("POST", "/api/items", manager, Map.of("categoryId", cat, "name", "Menu famille", "kind", "RECIPE",
            "variants", List.of(Map.of("name", "XL", "price", 5000))));
        String variant = m(l(item.body().get("variants")).get(0)).get("id").toString();
        Res bill = call("POST", "/api/orders", cashier, Map.of("requestId", UUID.randomUUID().toString(), "channel", "PLATFORM",
            "lines", List.of(Map.of("variantId", variant, "quantity", 1))));
        call("POST", "/api/bills/" + bill.str("id") + "/partner", cashier, Map.of("code", "YAS"));
        call("POST", "/api/bills/" + bill.str("id") + "/payments", cashier, Map.of("requestId", UUID.randomUUID().toString(),
            "method", "PLATFORM"));

        assertThat(call("POST", "/api/partner-payouts", manager, Map.of("partnerId", partner, "amount", 2500,
            "reference", "VIR-01")).status()).isEqualTo(201);
        LocalDate today = LocalDate.now(java.time.ZoneId.of("Africa/Algiers"));
        Map<String, Object> s = m(call("GET", "/api/partner-statements?from=" + today.minusDays(1) + "&to=" + today.plusDays(1),
            manager, null).list().get(0));
        assertThat(dec(s.get("grossSales"))).isEqualByComparingTo("5000");
        assertThat(dec(s.get("commission"))).isEqualByComparingTo("1000");
        assertThat(dec(s.get("netExpected"))).isEqualByComparingTo("4000");
        assertThat(dec(s.get("received"))).isEqualByComparingTo("2500");
        assertThat(dec(s.get("balance"))).isEqualByComparingTo("1500");
    }

    @Test
    void expensesAreVoidedNeverDeleted() throws Exception {
        Res rent = call("POST", "/api/expenses", manager, Map.of("category", "RENT", "kind", "FIXED", "amount", 80000,
            "description", "Loyer décembre"));
        assertThat(rent.status()).isEqualTo(201);
        assertThat(call("POST", "/api/expenses", cashier, Map.of("category", "RENT", "kind", "FIXED", "amount", 1,
            "description", "x")).code()).isEqualTo("ACCESS_DENIED");
        Res voided = call("POST", "/api/expenses/" + rent.str("id") + "/void", manager, Map.of("reason", "doublon"));
        assertThat(voided.body().get("voidReason")).isEqualTo("doublon");
        assertThat(call("POST", "/api/expenses/" + rent.str("id") + "/void", manager, Map.of("reason", "x")).code())
            .isEqualTo("CONFLICT");
        LocalDate today = LocalDate.now();
        assertThat(call("GET", "/api/expenses?from=" + today.minusDays(1) + "&to=" + today.plusDays(1), manager, null).list())
            .hasSize(1);
    }

    @Test
    void reservationsPreventOverlapsAndOvercapacity() throws Exception {
        String floor = call("POST", "/api/floors", manager, Map.of("name", "RDC")).str("id");
        String room = call("POST", "/api/rooms", manager, Map.of("floorId", floor, "name", "Salle")).str("id");
        String t1 = call("POST", "/api/tables", manager, Map.of("roomId", room, "number", "1", "capacity", 4)).str("id");
        String t2 = call("POST", "/api/tables", manager, Map.of("roomId", room, "number", "2", "capacity", 4)).str("id");
        Instant evening = Instant.now().plus(1, ChronoUnit.DAYS).truncatedTo(ChronoUnit.HOURS);

        Res booked = call("POST", "/api/reservations", server, Map.of("customerName", "Famille B.", "partySize", 4,
            "startsAt", evening.toString(), "tableIds", List.of(t1)));
        assertThat(booked.status()).isEqualTo(201);
        assertThat(booked.body().get("endsAt")).isEqualTo(evening.plus(2, ChronoUnit.HOURS).toString());

        Res overlap = call("POST", "/api/reservations", server, Map.of("customerName", "M. K", "partySize", 2,
            "startsAt", evening.plus(1, ChronoUnit.HOURS).toString(), "tableIds", List.of(t1)));
        assertThat(overlap.code()).isEqualTo("CONFLICT");
        assertThat(call("POST", "/api/reservations", server, Map.of("customerName", "Groupe", "partySize", 9,
            "startsAt", evening.plus(3, ChronoUnit.HOURS).toString(), "tableIds", List.of(t1, t2))).code()).isEqualTo("VALIDATION_FAILED");
        assertThat(call("POST", "/api/reservations", server, Map.of("customerName", "Groupe", "partySize", 8,
            "startsAt", evening.plus(2, ChronoUnit.HOURS).toString(), "tableIds", List.of(t1, t2))).status()).isEqualTo(201);

        call("POST", "/api/reservations/" + booked.str("id") + "/status", server, Map.of("status", "CANCELLED"));
        assertThat(call("POST", "/api/reservations", server, Map.of("customerName", "M. K", "partySize", 2,
            "startsAt", evening.plus(1, ChronoUnit.HOURS).toString(), "endsAt", evening.plus(2, ChronoUnit.HOURS).toString(),
            "tableIds", List.of(t1))).status()).isEqualTo(201);
        assertThat(call("GET", "/api/reservations?from=" + evening + "&to=" + evening.plus(6, ChronoUnit.HOURS), server, null)
            .list()).hasSize(3);
    }

    // ------------------------------------------------------------------ helpers

    private String ingredient(String name, String unit, String tracking) throws Exception {
        return call("POST", "/api/ingredients", manager, Map.of("name", name, "baseUnit", unit, "tracking", tracking)).str("id");
    }

    private Res purchase(String supplier, String ingredient, Object qty, String unit, Object total) throws Exception {
        return call("POST", "/api/purchases", manager, Map.of("supplierId", supplier, "reference", "F-" + total,
            "lines", List.of(Map.of("ingredientId", ingredient, "quantity", qty, "unit", unit, "total", total))));
    }

    private java.math.BigDecimal level(String ingredient) throws Exception {
        return call("GET", "/api/stock", manager, null).list().stream().map(ApiTestBase::m)
            .filter(x -> x.get("ingredientId").equals(ingredient)).map(x -> dec(x.get("quantity"))).findFirst().orElseThrow();
    }

    private java.math.BigDecimal ingredientCost(String ingredient) {
        return jdbc.queryForObject("select unit_cost from ingredient where id = ?::uuid", java.math.BigDecimal.class, ingredient);
    }
}
