package com.horeca.pos;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

/** Super Admin console: dashboard, restaurant sheet, licences, incidents, Evolvit accounts (SUP-03 to SUP-06, SUP-13, SUP-16). */
class PlatformConsoleTest extends ApiTestBase {

    @Test
    void dashboardCountsMatchTheRecordedStates() throws Exception {
        activeRestaurant("A", "manager.a");
        String[] b = newRestaurant("B", "manager.b");
        call("POST", "/api/platform/restaurants/" + b[0] + "/suspend", admin, Map.of("reason", "unpaid"));
        newRestaurant("C", "manager.c");

        Res d = call("GET", "/api/platform/dashboard", admin, null);
        assertThat(d.status()).isEqualTo(200);
        assertThat(d.body()).containsEntry("restaurants", 3).containsEntry("active", 1).containsEntry("suspended", 1)
            .containsEntry("pendingActivation", 1).containsEntry("newLast30Days", 3);
        assertThat(m(d.body().get("licences"))).containsEntry("ACTIVE", 1).containsEntry("PENDING", 2);
        // Activity is counted, never priced: no money field at all (DEC-04).
        assertThat(d.body().keySet()).noneMatch(k -> k.toLowerCase().contains("amount") || k.toLowerCase().contains("revenue"));
    }

    @Test
    void sheetShowsAccountsLastActivityAndMaskedCodesAndIsJournaled() throws Exception {
        String[] a = activeRestaurant("A", "manager.a");
        staff(a[1], "server.a", "SERVER");

        Res s = call("GET", "/api/platform/restaurants/" + a[0] + "/sheet", admin, null);
        assertThat(s.status()).isEqualTo(200);
        assertThat(s.body()).containsEntry("activeUsers", 2);
        assertThat(s.str("lastActivity")).isNotEqualTo("null");
        Map<String, Object> manager = m(l(s.body().get("users")).stream()
            .filter(u -> "manager.a".equals(m(u).get("username"))).findFirst().orElseThrow());
        assertThat(manager.get("lastLoginAt")).isNotNull();
        List<Object> codes = l(s.body().get("codes"));
        assertThat(codes).hasSize(1);
        assertThat(m(codes.get(0)).get("status")).isEqualTo("USED");
        assertThat((String) m(codes.get(0)).get("reference")).startsWith("••••-").hasSize(9);

        assertThat(auditActions(a[0])).contains("PLATFORM_SHEET_VIEW:OK");
        // A restaurant manager can't open it.
        assertThat(call("GET", "/api/platform/restaurants/" + a[0] + "/sheet", a[1], null).status()).isEqualTo(403);
    }

    @Test
    void licenceTermsAreRecordedAndTheLicenceListFilters() throws Exception {
        String[] a = activeRestaurant("Le Fennec", "manager.a");
        newRestaurant("Dar Yasmine", "manager.b");

        Res t = call("PUT", "/api/platform/restaurants/" + a[0] + "/licence/terms", admin,
            Map.of("kind", "premium", "price", 120000, "reason", "contract 2026-12"));
        assertThat(t.status()).isEqualTo(200);
        assertThat(t.str("licenceKind")).isEqualTo("PREMIUM");
        assertThat(dec(t.body().get("licencePrice"))).isEqualByComparingTo("120000");
        assertThat(auditActions(a[0])).contains("LICENCE_TERMS:OK");

        List<Object> active = call("GET", "/api/platform/licences?status=ACTIVE", admin, null).list();
        assertThat(active).hasSize(1);
        assertThat(m(active.get(0))).containsEntry("restaurantName", "Le Fennec").containsEntry("kind", "PREMIUM");
        assertThat((String) m(active.get(0)).get("reference")).startsWith("••••-");
        assertThat(call("GET", "/api/platform/licences?q=yasm", admin, null).list()).hasSize(1);
        assertThat(m(call("GET", "/api/platform/licences?q=yasm", admin, null).list().get(0))).containsEntry("status", "PENDING");

        Res sub = call("PUT", "/api/platform/restaurants/" + a[0] + "/subscriptions/STOCK", admin,
            Map.of("status", "ACTIVE", "price", 3000, "startsOn", "2026-12-01", "endsOn", "2027-11-30"));
        Map<String, Object> stock = m(l(sub.body().get("subscriptions")).stream()
            .filter(x -> "STOCK".equals(m(x).get("feature"))).findFirst().orElseThrow());
        assertThat(dec(stock.get("price"))).isEqualByComparingTo("3000");
        assertThat(stock.get("startsOn")).isEqualTo("2026-12-01");
    }

    @Test
    void incidentsListFailedTicketsByRestaurantAndPeriod() throws Exception {
        String[] a = activeRestaurant("A", "manager.a");
        activeRestaurant("B", "manager.b");
        jdbc.update("""
            insert into print_job (id, restaurant_id, kind, ref_type, ref_id, status, content, attempts, error, created_at)
            values (gen_random_uuid(), ?::uuid, 'ORDER', 'order', gen_random_uuid(), 'ERROR', 'x', 1, 'paper out', now())""", a[0]);

        List<Object> all = call("GET", "/api/platform/incidents", admin, null).list();
        assertThat(all).hasSize(1);
        assertThat(m(all.get(0))).containsEntry("type", "PRINT").containsEntry("restaurantName", "A").containsEntry("detail", "paper out");
        assertThat(call("GET", "/api/platform/incidents?restaurantId=" + a[0], admin, null).list()).hasSize(1);
        assertThat(call("GET", "/api/platform/incidents?from=2020-01-01&to=2020-01-31", admin, null).list()).isEmpty();
        assertThat(auditActions(a[0])).contains("PLATFORM_INCIDENTS_VIEW:OK");
    }

    @Test
    void superAdminManagesEvolvitAccountsAndSupportIsReadOnly() throws Exception {
        Res created = call("POST", "/api/platform/staff", admin, Map.of(
            "username", "support.amina", "fullName", "Amina", "password", "support-pass-1", "role", "PLATFORM_SUPPORT"));
        assertThat(created.status()).isEqualTo(201);
        assertThat(call("POST", "/api/platform/staff", admin, Map.of(
            "username", "x.manager", "fullName", "X", "password", "support-pass-1", "role", "MANAGER")).status()).isEqualTo(400);

        String support = login("support.amina", "support-pass-1");
        assertThat(call("GET", "/api/platform/dashboard", support, null).status()).isEqualTo(200);
        // An agent without global management rights is refused.
        assertThat(call("POST", "/api/platform/restaurants", support, Map.of(
            "name", "Z", "managerUsername", "z.manager", "managerFullName", "Z", "managerPassword", "manager-pass")).status())
            .isEqualTo(403);
        assertThat(call("GET", "/api/platform/staff", support, null).status()).isEqualTo(403);

        String supportId = created.str("id");
        assertThat(call("POST", "/api/platform/staff/" + supportId + "/deactivate", admin, Map.of("reason", "left")).str("active"))
            .isEqualTo("false");
        assertThat(call("POST", "/api/auth/login", null, Map.of("username", "support.amina", "password", "support-pass-1")).status())
            .isEqualTo(401);

        String adminId = m(l(call("GET", "/api/platform/staff", admin, null).list()).stream()
            .filter(u -> "superadmin".equals(m(u).get("username"))).findFirst().orElseThrow()).get("id").toString();
        assertThat(call("POST", "/api/platform/staff/" + adminId + "/deactivate", admin, Map.of("reason", "oops")).status())
            .isEqualTo(409);
    }
}
