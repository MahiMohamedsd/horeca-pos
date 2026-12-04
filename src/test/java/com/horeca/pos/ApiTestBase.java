package com.horeca.pos;

import com.horeca.pos.identity.SuperAdminBootstrap;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import tools.jackson.databind.json.JsonMapper;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@ActiveProfiles("test")
abstract class ApiTestBase {
    static final JsonMapper JSON = JsonMapper.builder().build();
    static final HttpClient HTTP = HttpClient.newBuilder().proxy(HttpClient.Builder.NO_PROXY).build();

    @LocalServerPort int port;
    @Autowired JdbcTemplate jdbc;
    @Autowired SuperAdminBootstrap bootstrap;
    @Autowired com.horeca.pos.identity.LoginThrottle throttle;

    String admin;

    @SuppressWarnings("unchecked")
    static Map<String, Object> m(Object o) { return (Map<String, Object>) o; }
    @SuppressWarnings("unchecked")
    static List<Object> l(Object o) { return (List<Object>) o; }
    static java.math.BigDecimal dec(Object o) { return new java.math.BigDecimal(String.valueOf(o)); }

    record Res(int status, Map<String, Object> body, List<Object> list) {
        String str(String key) { return body == null ? null : String.valueOf(body.get(key)); }
        String code() { return str("code"); }
    }

    @BeforeEach
    void cleanDatabase() throws Exception {
        jdbc.execute("truncate audit_event, app_user, restaurant cascade");
        throttle.clear();
        bootstrap.run(null);
        admin = login("superadmin", "admin-pass-123");
    }

    String login(String username, String password) throws Exception {
        Res r = call("POST", "/api/auth/login", null, Map.of("username", username, "password", password));
        if (r.status() != 200) throw new AssertionError("login failed for " + username + ": " + r);
        return r.str("token");
    }

    @SuppressWarnings("unchecked")
    Res call(String method, String path, String token, Object body) throws Exception {
        var b = HttpRequest.newBuilder(URI.create("http://localhost:" + port + path))
            .header("Content-Type", "application/json");
        if (token != null) b.header("Authorization", "Bearer " + token);
        b.method(method, body == null ? HttpRequest.BodyPublishers.noBody()
            : HttpRequest.BodyPublishers.ofString(JSON.writeValueAsString(body)));
        HttpResponse<String> resp = HTTP.send(b.build(), HttpResponse.BodyHandlers.ofString());
        String text = resp.body();
        Map<String, Object> map = null;
        List<Object> list = null;
        if (text != null && !text.isBlank()) {
            if (text.trim().startsWith("[")) list = JSON.readValue(text, List.class);
            else map = JSON.readValue(text, Map.class);
        }
        return new Res(resp.statusCode(), map, list);
    }

    /** Creates a restaurant with its manager; returns [restaurantId, managerToken]. */
    String[] newRestaurant(String name, String manager) throws Exception {
        Res r = call("POST", "/api/platform/restaurants", admin, Map.of(
            "name", name, "address", "Alger", "phone", "0550000000",
            "managerUsername", manager, "managerFullName", "Manager " + name, "managerPassword", "manager-pass"));
        if (r.status() != 201) throw new AssertionError(r.toString());
        return new String[] {r.str("id"), login(manager, "manager-pass")};
    }

    String issueCode(String restaurantId) throws Exception {
        Res r = call("POST", "/api/platform/restaurants/" + restaurantId + "/activation-codes", admin, Map.of());
        if (r.status() != 201) throw new AssertionError(r.toString());
        return r.str("code");
    }

    /** Restaurant created and activated; returns [restaurantId, managerToken]. */
    String[] activeRestaurant(String name, String manager) throws Exception {
        String[] r = newRestaurant(name, manager);
        Res a = call("POST", "/api/activation", r[1], Map.of("code", issueCode(r[0])));
        if (a.status() != 200) throw new AssertionError(a.toString());
        return r;
    }

    /** Subscribes a restaurant to an optional feature (STOCK, PURCHASES...). */
    void subscribe(String restaurantId, String feature) throws Exception {
        Res r = call("PUT", "/api/platform/restaurants/" + restaurantId + "/subscriptions/" + feature, admin,
            Map.of("status", "ACTIVE"));
        if (r.status() != 200) throw new AssertionError(r.toString());
    }

    /** Creates a staff account and returns its token. */
    String staff(String managerToken, String username, String role) throws Exception {
        Res r = call("POST", "/api/users", managerToken, Map.of("username", username, "fullName", username,
            "password", "staff-pass-1", "role", role));
        if (r.status() != 201) throw new AssertionError(r.toString());
        return login(username, "staff-pass-1");
    }

    List<String> auditActions(String restaurantId) throws Exception {
        Res r = call("GET", "/api/platform/audit?restaurantId=" + restaurantId, admin, null);
        return r.list().stream().map(e -> ((Map<?, ?>) e).get("action") + ":" + ((Map<?, ?>) e).get("outcome")).toList();
    }
}
