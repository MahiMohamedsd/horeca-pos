package com.horeca.pos;

import static org.assertj.core.api.Assertions.assertThat;

import com.horeca.pos.identity.AppUser;
import com.horeca.pos.identity.Permission;
import com.horeca.pos.identity.Role;
import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;

/** Module 2: settings, spaces and tables, catalogue, recipes and costs (SRS B1 to B3). */
class RestaurantSetupTest extends ApiTestBase {

    @SuppressWarnings("unchecked")
    static Map<String, Object> m(Object o) { return (Map<String, Object>) o; }
    @SuppressWarnings("unchecked")
    static List<Object> l(Object o) { return (List<Object>) o; }
    static BigDecimal dec(Object o) { return new BigDecimal(String.valueOf(o)); }

    @Test
    void spacesTablesCapacitiesAndPermanentQr() throws Exception {
        String[] a = activeRestaurant("A", "manager.a");
        String floor = call("POST", "/api/floors", a[1], Map.of("name", "Rez-de-chaussée")).str("id");
        String hall = call("POST", "/api/rooms", a[1], Map.of("floorId", floor, "name", "Salle")).str("id");
        String terrace = call("POST", "/api/rooms", a[1], Map.of("floorId", floor, "name", "Terrasse")).str("id");
        Res t1 = call("POST", "/api/tables", a[1], Map.of("roomId", hall, "number", "1", "capacity", 4));
        Res t2 = call("POST", "/api/tables", a[1], Map.of("roomId", hall, "number", "2", "capacity", 6));
        assertThat(t1.status()).isEqualTo(201);
        assertThat(call("POST", "/api/tables", a[1], Map.of("roomId", hall, "number", "1", "capacity", 2)).code()).isEqualTo("CONFLICT");

        Res layout = call("GET", "/api/layout", a[1], null);
        assertThat(layout.body().get("capacity")).isEqualTo(10);   // FR-ESP-02: 4 + 6

        String qr1 = call("GET", "/api/tables/" + t1.str("id") + "/qr", a[1], null).str("content");
        String qr2 = call("GET", "/api/tables/" + t2.str("id") + "/qr", a[1], null).str("content");
        assertThat(qr1).contains("/t/").isNotEqualTo(qr2);
        assertThat(qr1).doesNotContain(t1.str("id"));

        // Moving a table keeps its id and its QR (FR-ESP-01, 03)
        Res moved = call("PATCH", "/api/tables/" + t1.str("id"), a[1], Map.of("roomId", terrace));
        assertThat(moved.str("id")).isEqualTo(t1.str("id"));
        assertThat(call("GET", "/api/tables/" + t1.str("id") + "/qr", a[1], null).str("content")).isEqualTo(qr1);
        List<Object> rooms = l(m(l(call("GET", "/api/layout", a[1], null).body().get("floors")).get(0)).get("rooms"));
        assertThat(rooms).extracting(r -> m(r).get("name") + "=" + m(r).get("capacity")).containsExactly("Salle=6", "Terrasse=4");

        // Deactivated tables don't count
        call("PATCH", "/api/tables/" + t2.str("id"), a[1], Map.of("active", false));
        assertThat(call("GET", "/api/layout", a[1], null).body().get("capacity")).isEqualTo(4);

        // Another restaurant can't touch these tables
        String[] b = activeRestaurant("B", "manager.b");
        assertThat(call("PATCH", "/api/tables/" + t1.str("id"), b[1], Map.of("capacity", 2)).status()).isEqualTo(404);
        assertThat(call("GET", "/api/tables/" + t1.str("id") + "/qr", b[1], null).status()).isEqualTo(404);
    }

    @Test
    void recipesSubRecipesCostsAndVersions() throws Exception {
        String[] a = activeRestaurant("A", "manager.a");
        String kitchen = call("POST", "/api/printers", a[1], Map.of("name", "Cuisine", "station", "KITCHEN", "address", "192.168.1.50:9100")).str("id");
        String pizzas = call("POST", "/api/categories", a[1], Map.of("name", "Pizzas", "printerId", kitchen)).str("id");

        String flour = ingredient(a[1], "Farine", "G", Map.of("amount", 120, "per", "KG"));     // 0.12 / g
        String water = ingredient(a[1], "Eau", "ML", Map.of("amount", 0, "per", "L"));
        String cheese = ingredient(a[1], "Fromage", "G", Map.of("amount", 1500, "per", "KG"));  // 1.5 / g
        Res dough = call("POST", "/api/ingredients", a[1], Map.of("name", "Pâte", "baseUnit", "G", "tracking", "AUTOMATIC", "subRecipe", true));
        String doughId = dough.str("id");

        // 1 kg of flour + 600 ml water makes 1.6 kg of dough -> 120 DA / 1600 g = 0.075 / g
        Res sub = call("PUT", "/api/ingredients/" + doughId + "/recipe", a[1], Map.of(
            "yieldQuantity", 1.6, "yieldUnit", "KG",
            "lines", List.of(Map.of("ingredientId", flour, "quantity", 1, "unit", "KG"),
                             Map.of("ingredientId", water, "quantity", 60, "unit", "CL"))));
        assertThat(sub.status()).isEqualTo(200);
        assertThat(dec(sub.body().get("unitCost"))).isEqualByComparingTo("0.075");

        // A sub-recipe can't use itself, directly or not
        assertThat(call("PUT", "/api/ingredients/" + doughId + "/recipe", a[1], Map.of("yieldQuantity", 1,
            "lines", List.of(Map.of("ingredientId", doughId, "quantity", 10)))).code()).isEqualTo("VALIDATION_FAILED");

        Res pizza = call("POST", "/api/items", a[1], Map.of("categoryId", pizzas, "name", "Margherita", "kind", "RECIPE",
            "variants", List.of(Map.of("name", "Moyenne", "price", 900), Map.of("name", "Grande", "price", 1200))));
        assertThat(pizza.status()).isEqualTo(201);
        String medium = m(l(pizza.body().get("variants")).get(0)).get("id").toString();

        // Wrong unit family is refused (STK-01)
        assertThat(call("PUT", "/api/variants/" + medium + "/recipe", a[1], Map.of("lines",
            List.of(Map.of("ingredientId", cheese, "quantity", 100, "unit", "ML")))).code()).isEqualTo("VALIDATION_FAILED");

        // 250 g dough (18.75) + 100 g cheese (150) = 168.75; margin 900 - 168.75 = 731.25
        Res withRecipe = call("PUT", "/api/variants/" + medium + "/recipe", a[1], Map.of("lines", List.of(
            Map.of("ingredientId", doughId, "quantity", 250, "unit", "G"),
            Map.of("ingredientId", cheese, "quantity", 100, "unit", "G", "removable", true))));
        Map<String, Object> v1 = m(l(withRecipe.body().get("variants")).get(0));
        assertThat(dec(v1.get("cost"))).isEqualByComparingTo("168.75");
        assertThat(dec(v1.get("margin"))).isEqualByComparingTo("731.25");
        assertThat(v1.get("recipeVersion")).isEqualTo(1);

        // Purchase price changes the current cost (FR-CAT-07)
        call("PATCH", "/api/ingredients/" + cheese, a[1], Map.of("cost", Map.of("amount", 2000, "per", "KG")));
        Map<String, Object> afterCost = m(l(m(m(l(call("GET", "/api/menu", a[1], null).list()).get(0)).get("items") instanceof List<?> li ? li.get(0) : null).get("variants")).get(0));
        assertThat(dec(afterCost.get("cost"))).isEqualByComparingTo("218.75");

        // Changing the recipe creates version 2; version 1 stays as it was
        Res v2 = call("PUT", "/api/variants/" + medium + "/recipe", a[1], Map.of("lines", List.of(
            Map.of("ingredientId", doughId, "quantity", 250), Map.of("ingredientId", cheese, "quantity", 120))));
        assertThat(m(l(v2.body().get("variants")).get(0)).get("recipeVersion")).isEqualTo(2);
        assertThat(jdbc.queryForObject("select count(*) from recipe_line rl join recipe_version rv on rv.id = rl.recipe_version_id where rv.variant_id = ?::uuid and rv.version = 1", Integer.class, medium)).isEqualTo(2);

        // Extra cheese and "no cheese"
        Res opt = call("POST", "/api/items/" + pizza.str("id") + "/options", a[1], Map.of("name", "Supplément fromage", "kind", "ADD", "ingredientId", cheese, "quantity", 50, "unit", "G", "priceDelta", 150));
        assertThat(l(opt.body().get("options"))).hasSize(1);
        assertThat(call("POST", "/api/items/" + pizza.str("id") + "/options", a[1], Map.of("name", "Sans fromage", "kind", "REMOVE", "ingredientId", cheese)).status()).isEqualTo(201);

        // Category routes to the kitchen printer (FR-CAT-04)
        assertThat(m(call("GET", "/api/menu", a[1], null).list().get(0)).get("printerId")).isEqualTo(kitchen);
    }

    @Test
    void resoldItemsUseOneStockUnitAndStaffDontSeeCosts() throws Exception {
        String[] a = activeRestaurant("A", "manager.a");
        String drinks = call("POST", "/api/categories", a[1], Map.of("name", "Boissons")).str("id");
        String bottle = ingredient(a[1], "Eau 50cl", "UNIT", Map.of("amount", 25, "per", "UNIT"));
        Res water = call("POST", "/api/items", a[1], Map.of("categoryId", drinks, "name", "Eau minérale", "kind", "DIRECT",
            "directIngredientId", bottle, "variants", List.of(Map.of("name", "50 cl", "price", 60))));
        Map<String, Object> v = m(l(water.body().get("variants")).get(0));
        assertThat(dec(v.get("cost"))).isEqualByComparingTo("25");
        assertThat(dec(m(l(v.get("recipe")).get(0)).get("quantity"))).isEqualByComparingTo("1");

        String flour = ingredient(a[1], "Farine", "G", Map.of("amount", 120, "per", "KG"));
        assertThat(call("POST", "/api/items", a[1], Map.of("categoryId", drinks, "name", "X", "kind", "DIRECT",
            "directIngredientId", flour, "variants", List.of(Map.of("name", "x", "price", 1)))).code()).isEqualTo("VALIDATION_FAILED");

        call("POST", "/api/users", a[1], Map.of("username", "server.a", "fullName", "S", "password", "server-pass", "role", "SERVER"));
        String server = login("server.a", "server-pass");
        Map<String, Object> seen = m(l(m(l(m(call("GET", "/api/menu", server, null).list().get(0)).get("items")).get(0)).get("variants")).get(0));
        assertThat(seen.get("price")).isNotNull();
        assertThat(seen.get("cost")).isNull();
        assertThat(seen.get("margin")).isNull();

        assertThat(call("POST", "/api/categories", server, Map.of("name", "Hack")).code()).isEqualTo("ACCESS_DENIED");
        assertThat(call("GET", "/api/ingredients", server, null).code()).isEqualTo("ACCESS_DENIED");

        // Another restaurant can't use A's ingredients
        String[] b = activeRestaurant("B", "manager.b");
        String bCat = call("POST", "/api/categories", b[1], Map.of("name", "Boissons")).str("id");
        assertThat(call("POST", "/api/items", b[1], Map.of("categoryId", bCat, "name", "Eau", "kind", "DIRECT",
            "directIngredientId", bottle, "variants", List.of(Map.of("name", "x", "price", 1)))).status()).isEqualTo(404);
    }

    @Test
    void settingsAndCashierRole() throws Exception {
        String[] a = activeRestaurant("A", "manager.a");
        Res put = call("PUT", "/api/restaurant/settings", a[1], Map.of("name", "Le Kiosque", "defaultLanguage", "ar",
            "primaryColor", "#C8A24B", "paymentMethods", List.of("cash", "QR")));
        assertThat(put.status()).isEqualTo(200);
        assertThat(put.str("currency")).isEqualTo("DZD");
        assertThat(l(put.body().get("paymentMethods"))).containsExactly("CASH", "QR");
        assertThat(call("PUT", "/api/restaurant/settings", a[1], Map.of("name", "X", "defaultLanguage", "de",
            "paymentMethods", List.of("CASH"))).code()).isEqualTo("VALIDATION_FAILED");

        call("POST", "/api/users", a[1], Map.of("username", "server.a", "fullName", "S", "password", "server-pass", "role", "SERVER"));
        String server = login("server.a", "server-pass");
        assertThat(call("GET", "/api/restaurant/settings", server, null).str("defaultLanguage")).isEqualTo("ar");
        assertThat(call("PUT", "/api/restaurant/settings", server, Map.of("name", "X", "defaultLanguage", "fr",
            "paymentMethods", List.of("CASH"))).status()).isEqualTo(403);

        String managerId = call("GET", "/api/me", a[1], null).str("userId");
        assertThat(call("PUT", "/api/users/" + managerId + "/cashier", a[1], Map.of("canCash", true)).body().get("canCash")).isEqualTo(true);
    }

    @Test
    void adminAloneCannotCashButAdminPlusCashierCan() {
        AppUser manager = new AppUser(UUID.randomUUID(), "m", "M", "x", Role.MANAGER);
        assertThat(Permission.CASH_OPERATE.grantedTo(manager)).isFalse();
        manager.setCanCash(true);
        assertThat(Permission.CASH_OPERATE.grantedTo(manager)).isTrue();
        assertThat(Permission.SETUP_MANAGE.grantedTo(manager)).isTrue();
        AppUser server = new AppUser(UUID.randomUUID(), "s", "S", "x", Role.SERVER);
        server.setCanCash(true);
        assertThat(Permission.CASH_OPERATE.grantedTo(server)).isFalse();
    }

    private String ingredient(String token, String name, String unit, Map<String, Object> cost) throws Exception {
        Res r = call("POST", "/api/ingredients", token, Map.of("name", name, "baseUnit", unit, "tracking", "AUTOMATIC", "cost", cost));
        if (r.status() != 201) throw new AssertionError(r.toString());
        return r.str("id");
    }
}
