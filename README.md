# HORECA POS

Point of sale for restaurants, cafés and hotels, sold as a service by Evolvit IT.
Built to the client's CDC v1.3 and SRS v1.2.

- **Backend**: Spring Boot 4, Java 21, PostgreSQL 16, Flyway (`src/main/java`).
- **Screens**: React 18 + TypeScript + Vite (`web/`), in French, English and Arabic (right to left).
- **Print bridge**: a small Node.js program on the restaurant's network that prints kitchen, bar and receipt tickets on ESC/POS printers (`bridge/`).

## What it does

| Area | Screens | Main API |
| --- | --- | --- |
| Evolvit IT platform: restaurants, licences, single-use activation codes, optional features, audit | `/platform` | `/api/platform/**` |
| Restaurant setup: profile, rooms and tables with permanent QR codes, menu, variants, options, recipes and sub-recipes, printers | `/admin/*` | `/api/restaurant/settings`, `/api/layout`, `/api/items`, `/api/printers` |
| Taking orders at the table (server) | `/server`, `/server/table/:id` | `/api/floor`, `/api/orders` |
| Cashier: bills, payments (cash, card, online), split payments, refunds, transfers and merges, cash register with counting | `/pos` | `/api/bills`, `/api/payments`, `/api/register` |
| Customer QR page: see the bill live, pay online | `/t/:token` | `/api/public/tables/{token}` |
| Stock: ingredients, weighted average cost, consumption by recipe, losses, physical counts | `/admin/ingredients`, `/admin/stock` | `/api/stock/**` |
| Purchases, suppliers, expenses, delivery partners and commissions, promotions, reservations | `/admin/*` | `/api/purchases`, `/api/expenses`, `/api/partners`, `/api/promotions`, `/api/reservations` |
| Reports (sales, payments, items, servers, stock, losses, purchases, expenses, register, finance) in PDF and Excel; dashboard; notifications | `/admin/reports`, bell icon | `/api/reports`, `/api/notifications` |

Live updates (new orders, payments, table changes, notifications) reach the screens by Server-Sent Events on `/api/events`.

Every restaurant-owned row carries `restaurant_id`; another restaurant's object answers 404, exactly like a missing one. Each request checks, in the CDC's order, the tenant, the licence, the optional feature and the role (`AccessGuard`), reading the state from the database, so a suspension applies immediately.

Optional features (sold separately from the base licence): `STOCK`, `PURCHASES`, `PARTNERS`, `QR_PAYMENT`, `REPORTS_PLUS` (finance dashboard and PDF/Excel exports), `NOTIFICATIONS`.

## Run it locally

```bash
docker compose up -d                      # or any PostgreSQL 16 with a "horeca" database
export POS_JWT_SECRET=$(openssl rand -base64 48)
export POS_BOOTSTRAP_ADMIN_PASSWORD='choose-a-strong-one'   # first start only
mvn -Pweb spring-boot:run                 # -Pweb builds the screens into the jar
```

Open http://localhost:8080 and sign in as `superadmin`.

To work on the screens with instant reload, run the backend with `mvn spring-boot:run`, then:

```bash
cd web
npm ci
npm run dev        # http://localhost:5173, /api is proxied to :8080
```

### Demo data

`scripts/demo-seed.mjs` creates a demo restaurant, "Le Fennec", through the public API: every feature on, tables 1 to 8 in "Salle" and 20 to 23 in "Terrasse", printers, ingredients, a menu with recipes, a promo code, a delivery partner, an expense, and a few orders and payments.

```bash
node scripts/demo-seed.mjs http://localhost:8080 "$POS_BOOTSTRAP_ADMIN_PASSWORD"
```

It creates the accounts `manager.demo`, `cashier.demo` and `server.demo`, all with the password `demo-pass-123`. Use them for demos only.

### Settings

| Variable | Default | Meaning |
| --- | --- | --- |
| `POS_DB_URL` | `jdbc:postgresql://localhost:5432/horeca` | Database |
| `POS_DB_USER` / `POS_DB_PASSWORD` | `postgres` / empty | Credentials |
| `POS_JWT_SECRET` | none, required | At least 32 bytes |
| `POS_BOOTSTRAP_ADMIN_PASSWORD` | empty | Creates `superadmin` if no Super Admin exists |
| `POS_PUBLIC_URL` | `http://localhost:5173` | Base URL printed into table QR codes |

The print bridge has its own settings, described in `bridge/README.md`.

## Tests

```bash
mvn test                  # 50 acceptance and unit tests against PostgreSQL database "horeca_test"
cd web && npm test        # money formatting and translation completeness
cd web && npm run typecheck
```

Backend tests run against a real PostgreSQL database `horeca_test` (override with `POS_TEST_DB_URL`); each test truncates the tables. The SRS acceptance tests covered (AT-01 to AT-20) are named in the test method names.

## Layout

```
src/main/java/com/horeca/pos
  common/        error codes and handler
  identity/      users, roles, permissions, login, JWT, AccessGuard
  platform/      restaurants (tenants) and the Super Admin API
  licensing/     licences, activation codes, features, subscriptions
  restaurant/    staff accounts, settings
  space/         floors, rooms, tables, QR tokens
  catalog/       printers, categories, ingredients, items, variants, recipes, options, costs
  ordering/      orders, bills, cancellations, transfers, merges, floor status
  stock/         stock movements, weighted average cost, losses, counts
  printing/      print jobs for the bridge, incidents
  payment/       payments, refunds, payment provider adapter and simulator, cash register
  qr/            public customer page API
  purchasing/    suppliers, purchases, supplier returns
  finance/       expenses, delivery partners, promotions
  reservation/   reservations
  reporting/     reports, PDF and Excel rendering
  notification/  manager and staff notifications
  realtime/      Server-Sent Events
  audit/         audit journal
  web/           serves the screens for browser routes

web/src
  lib/           API client, session, money, live updates, shared types
  i18n/          fr, en, ar dictionaries (same keys, checked by a test)
  app/           sign-in state and routes
  components/    shared UI: dialogs, order composer, bill panel, cash counter
  pages/         login, server/, pos/, table/, admin/, platform/
```

Database changes go in `src/main/resources/db/migration` (Flyway), never by hand.

## Decisions taken provisionally (to confirm with the client)

- **DEC-01 connectivity**: the apps work online; printing goes through the local print bridge, which keeps working through short internet cuts.
- **DEC-02 login**: username and password with JWT; a PIN on shared tablets can be added on top.
- **DEC-03 licence**: one licence per restaurant, optional end date, features as data. Prices and periods stay outside the code.
- **DEC-04**: Evolvit IT accounts can't act inside a restaurant and see no restaurant finances.
- **DEC-05 online payment**: behind a provider adapter; a simulator stands in until the real provider is chosen.
- **DEC-06 partial payments**: any amount, applied to the oldest unpaid lines first.
- **DEC-07 transfers and merges**: only before any payment on the bill.
- **DEC-08 partner commission**: a percentage of the gross amount, frozen on the bill when the platform code is applied.
- **DEC-09 stock valuation**: weighted average cost.
- **Printers**: ESC/POS over the network, driven by the print bridge.
