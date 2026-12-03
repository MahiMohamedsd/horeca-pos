package com.horeca.pos;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.*;
import org.junit.jupiter.api.Test;

/** CDC acceptance tests AT-13 to AT-20: tenants, licences, subscriptions, rights. */
class SaasFoundationAcceptanceTest extends ApiTestBase {

    @Test
    void at13_superAdminListsCreatesSuspendsAndReactivates() throws Exception {
        String[] a = newRestaurant("Le Kiosque", "kiosque.manager");
        newRestaurant("Dar Yasmine", "yasmine.manager");

        Res list = call("GET", "/api/platform/restaurants", admin, null);
        assertThat(list.status()).isEqualTo(200);
        assertThat(list.list()).hasSize(2);

        Res s = call("POST", "/api/platform/restaurants/" + a[0] + "/suspend", admin, Map.of("reason", "unpaid"));
        assertThat(s.str("status")).isEqualTo("SUSPENDED");
        Res r = call("POST", "/api/platform/restaurants/" + a[0] + "/reactivate", admin, Map.of("reason", "paid"));
        assertThat(r.str("status")).isEqualTo("PENDING_ACTIVATION");

        assertThat(auditActions(a[0])).contains("RESTAURANT_CREATE:OK", "RESTAURANT_SUSPEND:OK", "RESTAURANT_REACTIVATE:OK");
    }

    @Test
    void at14_aManagerCannotSeeAnotherRestaurantAndOnlyEvolvitHasTheGlobalView() throws Exception {
        String[] a = activeRestaurant("A", "manager.a");
        String[] b = activeRestaurant("B", "manager.b");
        Res staffB = call("POST", "/api/users", b[1], Map.of(
            "username", "server.b", "fullName", "Server B", "password", "server-pass", "role", "SERVER"));
        assertThat(staffB.status()).isEqualTo(201);

        Res cross = call("GET", "/api/users/" + staffB.str("id"), a[1], null);
        assertThat(cross.status()).isEqualTo(404);
        Res missing = call("GET", "/api/users/" + java.util.UUID.randomUUID(), a[1], null);
        assertThat(cross.body()).isEqualTo(missing.body());   // nothing tells the two cases apart
        assertThat(call("GET", "/api/users", a[1], null).list()).hasSize(1);

        Res global = call("GET", "/api/platform/restaurants", a[1], null);
        assertThat(global.status()).isEqualTo(403);
        assertThat(global.code()).isEqualTo("ACCESS_DENIED");

        // Evolvit IT staff can't act inside a restaurant either
        assertThat(call("GET", "/api/restaurant", admin, null).status()).isEqualTo(403);
    }

    @Test
    void at15_validCodeActivatesInvalidCodeIsRefusedAndBothAreLogged() throws Exception {
        String[] a = newRestaurant("A", "manager.a");
        String[] b = newRestaurant("B", "manager.b");
        String codeA = issueCode(a[0]);

        assertThat(call("GET", "/api/restaurant", a[1], null).code()).isEqualTo("LICENSE_INVALID");

        Res wrong = call("POST", "/api/activation", a[1], Map.of("code", "AAAA-BBBB-CCCC-DDDD"));
        assertThat(wrong.status()).isEqualTo(403);
        assertThat(wrong.code()).isEqualTo("LICENSE_INVALID");

        Res otherRestaurant = call("POST", "/api/activation", b[1], Map.of("code", codeA));
        assertThat(otherRestaurant.code()).isEqualTo("LICENSE_INVALID");

        Res ok = call("POST", "/api/activation", a[1], Map.of("code", codeA.toLowerCase().replace("-", " ")));
        assertThat(ok.status()).isEqualTo(200);
        assertThat(ok.str("licenceStatus")).isEqualTo("ACTIVE");

        Res mine = call("GET", "/api/restaurant", a[1], null);
        assertThat(mine.status()).isEqualTo(200);
        assertThat(mine.str("status")).isEqualTo("ACTIVE");

        assertThat(auditActions(a[0])).contains("LICENCE_ACTIVATE:REFUSED", "LICENCE_ACTIVATE:OK");
        assertThat(auditActions(b[0])).contains("LICENCE_ACTIVATE:REFUSED");
    }

    @Test
    void at16_inactiveSubscriptionRefusesTheOptionButKeepsBaseLicenceAndData() throws Exception {
        String[] a = activeRestaurant("A", "manager.a");
        call("POST", "/api/users", a[1], Map.of("username", "cashier.a", "fullName", "C", "password", "cashier-pass", "role", "CASHIER"));

        Res none = call("GET", "/api/test/feature/STOCK", a[1], null);
        assertThat(none.status()).isEqualTo(403);
        assertThat(none.code()).isEqualTo("FEATURE_UNAVAILABLE");

        call("PUT", "/api/platform/restaurants/" + a[0] + "/subscriptions/STOCK", admin, Map.of("status", "ACTIVE"));
        assertThat(call("GET", "/api/test/feature/STOCK", a[1], null).status()).isEqualTo(200);
        assertThat(call("GET", "/api/test/feature/QR_PAYMENT", a[1], null).code()).isEqualTo("FEATURE_UNAVAILABLE");

        call("PUT", "/api/platform/restaurants/" + a[0] + "/subscriptions/STOCK", admin, Map.of("status", "SUSPENDED"));
        assertThat(call("GET", "/api/test/feature/STOCK", a[1], null).code()).isEqualTo("FEATURE_UNAVAILABLE");
        Res base = call("GET", "/api/restaurant", a[1], null);
        assertThat(base.status()).isEqualTo(200);
        assertThat(base.str("licenceStatus")).isEqualTo("ACTIVE");
        assertThat(call("GET", "/api/users", a[1], null).list()).hasSize(2);
    }

    @Test
    void at17_aCodeWorksOnceEvenUnderConcurrencyAndAReplacedCodeIsDead() throws Exception {
        String[] a = newRestaurant("A", "manager.a");
        String old = issueCode(a[0]);
        String fresh = issueCode(a[0]);   // replaces the first one

        assertThat(call("POST", "/api/activation", a[1], Map.of("code", old)).code()).isEqualTo("LICENSE_INVALID");

        ExecutorService pool = Executors.newFixedThreadPool(8);
        CountDownLatch start = new CountDownLatch(1);
        List<Future<Integer>> results = new ArrayList<>();
        for (int i = 0; i < 8; i++) {
            results.add(pool.submit(() -> {
                start.await();
                return call("POST", "/api/activation", a[1], Map.of("code", fresh)).status();
            }));
        }
        start.countDown();
        List<Integer> statuses = new ArrayList<>();
        for (Future<Integer> f : results) statuses.add(f.get(30, TimeUnit.SECONDS));
        pool.shutdown();

        assertThat(statuses.stream().filter(s -> s == 200).count()).isEqualTo(1);
        assertThat(statuses.stream().filter(s -> s == 403).count()).isEqualTo(7);
        assertThat(call("POST", "/api/activation", a[1], Map.of("code", fresh)).code()).isEqualTo("LICENSE_INVALID");
        assertThat(jdbc.queryForObject("select count(*) from activation_code where status = 'USED'", Integer.class)).isEqualTo(1);
    }

    @Test
    void at18_suspendAndReactivateALicenceWithoutLosingData() throws Exception {
        String[] a = activeRestaurant("A", "manager.a");
        call("POST", "/api/users", a[1], Map.of("username", "server.a", "fullName", "S", "password", "server-pass", "role", "SERVER"));

        Res s = call("POST", "/api/platform/restaurants/" + a[0] + "/licence/suspend", admin, Map.of("reason", "contract"));
        assertThat(s.str("licenceStatus")).isEqualTo("SUSPENDED");
        Res blocked = call("GET", "/api/users", a[1], null);
        assertThat(blocked.status()).isEqualTo(403);
        assertThat(blocked.code()).isEqualTo("LICENSE_INVALID");

        Res r = call("POST", "/api/platform/restaurants/" + a[0] + "/licence/reactivate", admin, Map.of("reason", "renewed"));
        assertThat(r.str("licenceStatus")).isEqualTo("ACTIVE");
        assertThat(call("GET", "/api/users", a[1], null).list()).hasSize(2);
        assertThat(auditActions(a[0])).contains("LICENCE_SUSPEND:OK", "LICENCE_REACTIVATE:OK");

        // An expired validity date blocks too
        call("PUT", "/api/platform/restaurants/" + a[0] + "/licence/validity", admin,
            Map.of("validUntil", LocalDate.now().minusDays(1).toString()));
        assertThat(call("GET", "/api/restaurant", a[1], null).code()).isEqualTo("LICENSE_INVALID");
    }

    @Test
    void at19_noRoleOrNoFeatureMeansNoAccessEvenByDirectCall() throws Exception {
        String[] a = activeRestaurant("A", "manager.a");
        call("POST", "/api/users", a[1], Map.of("username", "server.a", "fullName", "S", "password", "server-pass", "role", "SERVER"));
        String server = login("server.a", "server-pass");

        Res r = call("POST", "/api/users", server, Map.of("username", "x.y", "fullName", "X", "password", "xxxxxxxx", "role", "MANAGER"));
        assertThat(r.status()).isEqualTo(403);
        assertThat(r.code()).isEqualTo("ACCESS_DENIED");
        assertThat(call("POST", "/api/platform/restaurants/" + a[0] + "/activation-codes", server, Map.of()).status()).isEqualTo(403);
        assertThat(call("POST", "/api/users", a[1], Map.of("username", "evil", "fullName", "E", "password", "xxxxxxxx", "role", "SUPER_ADMIN")).status()).isEqualTo(403);

        assertThat(call("GET", "/api/users", null, null).status()).isEqualTo(401);
        String forged = admin.substring(0, admin.lastIndexOf('.') + 1) + "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
        assertThat(call("GET", "/api/platform/restaurants", forged, null).status()).isEqualTo(401);

        // A deactivated user is out at once, even with a valid token
        String serverId = call("GET", "/api/me", server, null).str("userId");
        call("POST", "/api/users/" + serverId + "/deactivate", a[1], null);
        assertThat(call("GET", "/api/me", server, null).status()).isEqualTo(401);
    }

    @Test
    void at20_renewalRestoresTheOptionWithoutTouchingLicenceOrHistory() throws Exception {
        String[] a = activeRestaurant("A", "manager.a");
        String path = "/api/platform/restaurants/" + a[0] + "/subscriptions/QR_PAYMENT";
        call("PUT", path, admin, Map.of("status", "ACTIVE", "endsOn", LocalDate.now().minusDays(1).toString()));
        assertThat(call("GET", "/api/test/feature/QR_PAYMENT", a[1], null).code()).isEqualTo("FEATURE_UNAVAILABLE");
        int auditBefore = auditActions(a[0]).size();

        Res renewed = call("PUT", path, admin, Map.of("status", "ACTIVE", "endsOn", LocalDate.now().plusMonths(1).toString()));
        assertThat(renewed.str("licenceStatus")).isEqualTo("ACTIVE");
        assertThat(call("GET", "/api/test/feature/QR_PAYMENT", a[1], null).status()).isEqualTo(200);
        assertThat(auditActions(a[0]).size()).isEqualTo(auditBefore + 1);
    }

    @Test
    void loginIsLockedAfterRepeatedWrongPasswords() throws Exception {
        newRestaurant("A", "manager.a");
        for (int i = 0; i < 5; i++) {
            assertThat(call("POST", "/api/auth/login", null, Map.of("username", "manager.a", "password", "nope-nope")).status()).isEqualTo(401);
        }
        Res locked = call("POST", "/api/auth/login", null, Map.of("username", "manager.a", "password", "manager-pass"));
        assertThat(locked.status()).isEqualTo(429);
    }
}
