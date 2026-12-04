# HORECA POS backend

Spring Boot 4 / Java 21 / PostgreSQL backend for the HORECA POS (CDC v1.3, SRS v1.2).

## What's in it so far

The SaaS foundation everything else sits on:

- **Tenants**: every restaurant-owned row carries `restaurant_id`; another restaurant's object answers 404, exactly like a missing one.
- **Super Admin API** (`/api/platform/...`): create, list, suspend and reactivate restaurants; issue activation codes; suspend, reactivate and date licences; turn optional features on and off; read the audit log.
- **Licences and single-use activation codes**: the code is shown once, stored as a SHA-256 hash, consumed in one atomic statement (8 simultaneous attempts: exactly one wins). Issuing a new code kills the previous unused one.
- **Optional features** (subscriptions) separate from the base licence; the catalogue is data, not code.
- **Rights check** in the CDC's order: tenant, licence, feature, role (`AccessGuard`). State is read from the database on each call, so a suspension or a deactivated account applies immediately.
- **Login** with JWT (HS256), bcrypt passwords, lock after 5 wrong passwords for 15 minutes.
- **Audit** of sensitive actions with author, role, date, object, reason; refusals are kept even when the request fails.
- **Error codes** from SRS section F: `ACCESS_DENIED`, `LICENSE_INVALID`, `FEATURE_UNAVAILABLE`, `NOT_FOUND`, `CONFLICT`, `TOO_MANY_ATTEMPTS`.

### Module 2: restaurant setup (SRS B1 to B3)

- **Settings** (`/api/restaurant/settings`): name, logo, colour, language (fr/en/ar), DZD, payment methods (CASH, CARD, QR), receipt footer. A manager can also hold the cashier role (`/api/users/{id}/cashier`); a manager without it can't take payments.
- **Spaces** (`/api/floors`, `/api/rooms`, `/api/tables`, `/api/layout`): seat counts summed per room, floor and restaurant; every table gets a permanent random QR token at creation (`/api/tables/{id}/qr`) that survives moves and renumbering.
- **Catalogue** (`/api/printers`, `/api/categories`, `/api/ingredients`, `/api/items`, `/api/variants`, `/api/menu`): categories routed to a printer, items with variants and prices, extras and removals, resold items (one stock unit per sale).
- **Recipes**: quantities typed in any compatible unit (kg, g, l, cl, ml, unit) and stored in g / ml / unit; mixing mass and volume is refused. Every change creates a new recipe version; sub-recipes (dough, sauces) with their yield, and cycles refused.
- **Costs**: material cost and margin per variant from current purchase prices; sub-recipes costed from their recipe and yield; an unknown cost shows as empty, never guessed. Only the manager sees costs.

Acceptance tests **AT-13 to AT-20** are automated in `src/test/java/com/horeca/pos/SaasFoundationAcceptanceTest.java`.

## Run it

```bash
docker compose up -d                      # or any PostgreSQL 16 with a "horeca" database
export POS_JWT_SECRET=$(openssl rand -base64 48)
export POS_BOOTSTRAP_ADMIN_PASSWORD='choose-a-strong-one'   # first start only
mvn spring-boot:run
```

Then `POST /api/auth/login` with `{"username":"superadmin","password":"..."}` and use the token as `Authorization: Bearer ...`.

| Variable | Default | Meaning |
| --- | --- | --- |
| `POS_DB_URL` | `jdbc:postgresql://localhost:5432/horeca` | Database |
| `POS_DB_USER` / `POS_DB_PASSWORD` | `postgres` / empty | Credentials |
| `POS_JWT_SECRET` | none, required | At least 32 bytes |
| `POS_BOOTSTRAP_ADMIN_PASSWORD` | empty | Creates `superadmin` if no Super Admin exists |

## Tests

Tests run against a real PostgreSQL database `horeca_test` (override with `POS_TEST_DB_URL`). Each test truncates the tables.

```bash
mvn test
```

## Layout

```
com.horeca.pos
  common/      error codes and handler
  identity/    users, roles, permissions, login, JWT, AccessGuard
  platform/    restaurants (tenants) and the Super Admin API
  licensing/   licences, activation codes, features, subscriptions
  restaurant/  what restaurant staff see; staff accounts; settings
  space/       floors, rooms, tables, QR
  catalog/     printers, categories, ingredients, items, variants, recipes, options, costs
  audit/       audit journal
```

Database changes go in `src/main/resources/db/migration` (Flyway), never by hand.

## Decisions taken provisionally (to confirm)

- **DEC-02 login**: username and password with JWT for now. PIN login on shared tablets can be added on top.
- **DEC-03 licence**: one licence per restaurant, optional end date, features as data. Prices and periods stay outside the code.
- **DEC-04**: Evolvit IT accounts can't act inside a restaurant and see no restaurant finances.
