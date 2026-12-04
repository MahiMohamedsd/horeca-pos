-- Module 7: back office (CDC sections 05, 13, 14, 15, 16).
-- Suppliers and paid purchases (ACH-01..03), physical inventories (INV-01..02), manual stock
-- checks (STK-05..06), sub-recipe production (STK-08), partner payouts (PLT-03..05),
-- expenses (FIN-01) and reservations (ESP-06).

-- ---------------------------------------------------------------- suppliers and purchases

create table supplier (
    id            uuid primary key,
    restaurant_id uuid not null references restaurant (id),
    name          text not null,
    phone         text,
    email         text,
    address       text,
    note          text,
    active        boolean not null default true,
    unique (restaurant_id, name)
);

-- A paid purchase, received in full when recorded (supplier credit is out of scope, CDC 14).
create table purchase (
    id            uuid primary key,
    restaurant_id uuid not null references restaurant (id),
    number        bigint not null,
    supplier_id   uuid not null references supplier (id),
    purchased_on  date not null,
    -- Supplier's invoice or receipt number (justificatif).
    reference     text,
    total         numeric(12, 2) not null,
    note          text,
    created_at    timestamptz not null,
    created_by    uuid not null references app_user (id),
    unique (restaurant_id, number)
);

-- One ingredient of a purchase. Quantities in the ingredient's reference unit; the unit and
-- quantity typed are kept too. These rows are the purchase price history (ACH-03).
create table purchase_line (
    id             uuid primary key,
    purchase_id    uuid not null references purchase (id),
    ingredient_id  uuid not null references ingredient (id),
    quantity       numeric(14, 3) not null check (quantity > 0),
    entered_qty    numeric(14, 3) not null,
    entered_unit   text not null,
    -- Cost of one reference unit (1 g, 1 ml, 1 unit) on this purchase.
    unit_cost      numeric(14, 6) not null check (unit_cost >= 0),
    line_total     numeric(12, 2) not null
);
create index purchase_line_ingredient on purchase_line (ingredient_id);

-- ---------------------------------------------------------------- inventories and checks

-- A physical inventory: what was observed against what the system expected (INV-01, INV-02).
create table inventory (
    id            uuid primary key,
    restaurant_id uuid not null references restaurant (id),
    number        bigint not null,
    taken_at      timestamptz not null,
    taken_by      uuid not null references app_user (id),
    note          text,
    -- Sum of the differences valued at cost (negative: missing stock).
    value_gap     numeric(12, 2),
    unique (restaurant_id, number)
);

create table inventory_line (
    inventory_id  uuid not null references inventory (id),
    ingredient_id uuid not null references ingredient (id),
    -- Automatic ingredients: quantities. Manual ones may record a state instead (STK-05).
    expected      numeric(14, 3),
    counted       numeric(14, 3),
    difference    numeric(14, 3),
    value         numeric(12, 2),
    state         text check (state in ('AVAILABLE', 'LOW', 'OUT')),
    reason        text,
    primary key (inventory_id, ingredient_id)
);

-- Schedule of the manual checks of an ingredient (STK-05).
alter table ingredient
    add column check_frequency text check (check_frequency in ('DAILY', 'WEEKLY')),
    add column check_mode      text check (check_mode in ('QUANTITY', 'STATE', 'BOTH'));

-- One manual check (STK-05). An OUT state notifies the manager but never blocks sales (STK-06).
create table stock_check (
    id            uuid primary key,
    restaurant_id uuid not null references restaurant (id),
    ingredient_id uuid not null references ingredient (id),
    state         text check (state in ('AVAILABLE', 'LOW', 'OUT')),
    quantity      numeric(14, 3),
    note          text,
    checked_at    timestamptz not null,
    checked_by    uuid not null references app_user (id)
);
create index stock_check_latest on stock_check (ingredient_id, checked_at desc);

-- ---------------------------------------------------------------- partner payouts

-- Money actually received from a platform (PLT-03, PLT-04). A payout is never a sale (FIN-03).
create table partner_payout (
    id            uuid primary key,
    restaurant_id uuid not null references restaurant (id),
    partner_id    uuid not null references partner (id),
    received_on   date not null,
    amount        numeric(12, 2) not null check (amount > 0),
    reference     text,
    -- Optional reconciliation period this payout settles.
    period_from   date,
    period_to     date,
    note          text,
    created_at    timestamptz not null,
    created_by    uuid not null references app_user (id)
);
create index partner_payout_partner on partner_payout (partner_id, received_on);

-- ---------------------------------------------------------------- expenses

-- Charges recorded by the manager (FIN-01). Never deleted: a mistake is voided with a reason (TRV-02).
create table expense (
    id            uuid primary key,
    restaurant_id uuid not null references restaurant (id),
    spent_on      date not null,
    category      text not null check (category in ('SALARY', 'RENT', 'ENERGY', 'PACKAGING', 'MAINTENANCE', 'OTHER')),
    kind          text not null check (kind in ('FIXED', 'VARIABLE')),
    amount        numeric(12, 2) not null check (amount > 0),
    description   text not null,
    reference     text,
    created_at    timestamptz not null,
    created_by    uuid not null references app_user (id),
    voided_at     timestamptz,
    voided_by     uuid references app_user (id),
    void_reason   text
);
create index expense_period on expense (restaurant_id, spent_on);

-- ---------------------------------------------------------------- reservations

-- Booked by the staff, no deposit (ESP-06). Contact details are kept to the minimum (TRV-05).
create table reservation (
    id            uuid primary key,
    restaurant_id uuid not null references restaurant (id),
    customer_name text not null,
    phone         text,
    party_size    int not null check (party_size > 0),
    starts_at     timestamptz not null,
    ends_at       timestamptz not null,
    status        text not null check (status in ('BOOKED', 'SEATED', 'CANCELLED', 'NO_SHOW')),
    note          text,
    created_at    timestamptz not null,
    created_by    uuid not null references app_user (id),
    check (ends_at > starts_at)
);
create index reservation_time on reservation (restaurant_id, starts_at);

create table reservation_table (
    reservation_id uuid not null references reservation (id),
    table_id       uuid not null references dining_table (id),
    primary key (reservation_id, table_id)
);
