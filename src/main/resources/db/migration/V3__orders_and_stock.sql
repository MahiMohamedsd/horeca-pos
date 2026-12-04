-- Orders, bills, table occupations, stock ledger and pending losses (SRS B2, C1, C2, C3, E1).

-- The cash desk prints receipts (FR-IMP-01, FR-IMP-04).
alter table printer drop constraint printer_station_check;
alter table printer add constraint printer_station_check check (station in ('KITCHEN', 'BAR', 'CASH', 'OTHER'));

-- Per-restaurant counters for human-friendly numbers (order 42, bill 17). Incremented atomically.
create table restaurant_counter (
    restaurant_id uuid not null references restaurant (id),
    name          text not null,
    value         bigint not null,
    primary key (restaurant_id, name)
);

-- An occupation of a table, from its opening to its manual release (FR-ESP-04, FR-ESP-07).
create table table_session (
    id            uuid primary key,
    restaurant_id uuid not null references restaurant (id),
    table_id      uuid not null references dining_table (id),
    status        text not null check (status in ('OPEN', 'CLOSED')),
    -- Opens the customer's QR view for this occupation only; a new occupation gets a new one.
    qr_session    text not null unique,
    opened_at     timestamptz not null,
    opened_by     uuid not null,
    closed_at     timestamptz,
    closed_by     uuid
);
-- At most one open occupation per table.
create unique index table_session_one_open on table_session (table_id) where status = 'OPEN';

-- The bill ("addition"): one per occupation, or one per order without a table (FR-EXT-01).
create table bill (
    id            uuid primary key,
    restaurant_id uuid not null references restaurant (id),
    number        bigint not null,
    session_id    uuid unique references table_session (id),
    channel       text not null check (channel in ('DINE_IN', 'TAKEAWAY', 'PHONE', 'SOCIAL', 'PLATFORM')),
    status        text not null check (status in ('OPEN', 'CLOSED')),
    -- Sum of confirmed payments, maintained by the payment module under a row lock.
    paid_amount   numeric(12, 2) not null default 0,
    -- Balance written off as a financial loss with the manager's authorisation (FR-ESP-08).
    unpaid_loss   numeric(12, 2),
    opened_at     timestamptz not null,
    closed_at     timestamptz,
    version       int not null default 0,
    unique (restaurant_id, number)
);
create index bill_open on bill (restaurant_id, status);

create table customer_order (
    id            uuid primary key,
    restaurant_id uuid not null references restaurant (id),
    bill_id       uuid not null references bill (id),
    number        bigint not null,
    -- The server responsible: only they (or a cashier) may change it (FR-CMD-05, FR-CMD-06).
    server_id     uuid not null references app_user (id),
    -- Client-generated id of the submission: a replay returns the same order (FR-CMD-04).
    request_id    uuid not null,
    status        text not null check (status in ('SUBMITTED', 'CANCELLED')),
    submitted_at  timestamptz not null,
    version       int not null default 0,
    unique (restaurant_id, request_id),
    unique (restaurant_id, number)
);
create index customer_order_bill on customer_order (bill_id);

create table order_line (
    id                uuid primary key,
    restaurant_id     uuid not null references restaurant (id),
    order_id          uuid not null references customer_order (id),
    bill_id           uuid not null references bill (id),
    item_id           uuid not null references menu_item (id),
    variant_id        uuid not null references item_variant (id),
    -- The exact recipe sold, so later recipe changes never rewrite history (FR-CMD-03).
    recipe_version_id uuid references recipe_version (id),
    category_id       uuid not null references category (id),
    item_name         text not null,
    variant_name      text not null,
    quantity          int not null check (quantity > 0),
    cancelled_qty     int not null default 0 check (cancelled_qty >= 0),
    paid_qty          int not null default 0 check (paid_qty >= 0),
    -- Variant price plus option supplements, at the time of sale.
    unit_price        numeric(12, 2) not null,
    -- Material cost of one unit at the time of sale (FR-CAT-07); null when unknown.
    unit_cost         numeric(12, 2),
    note              text,
    constraint order_line_quantities check (cancelled_qty + paid_qty <= quantity)
);
create index order_line_bill on order_line (bill_id);

create table order_line_option (
    id            uuid primary key,
    line_id       uuid not null references order_line (id),
    option_id     uuid not null references item_option (id),
    name          text not null,
    kind          text not null check (kind in ('ADD', 'REMOVE')),
    price_delta   numeric(12, 2) not null
);

-- History of creations, additions and cancellations with author and content (FR-CMD-09).
create table order_event (
    id            bigserial primary key,
    restaurant_id uuid not null references restaurant (id),
    order_id      uuid not null references customer_order (id),
    at            timestamptz not null,
    actor_id      uuid not null,
    kind          text not null check (kind in ('SUBMITTED', 'LINE_CANCELLED')),
    detail        text not null
);
create index order_event_order on order_event (order_id, id);

-- Current quantity per ingredient, kept equal to the sum of movements. Never negative (STK-03).
create table stock_level (
    ingredient_id uuid primary key references ingredient (id),
    restaurant_id uuid not null references restaurant (id),
    quantity      numeric(14, 4) not null check (quantity >= 0)
);

-- The stock journal (STK-07). Quantities are signed, in the ingredient's reference unit.
create table stock_movement (
    id            bigserial primary key,
    restaurant_id uuid not null references restaurant (id),
    ingredient_id uuid not null references ingredient (id),
    quantity      numeric(14, 4) not null,
    kind          text not null check (kind in ('RECEIPT', 'CONSUMPTION', 'PRODUCTION_IN', 'PRODUCTION_OUT',
                                               'RETURN', 'LOSS', 'INVENTORY_ADJUST', 'SUPPLIER_RETURN')),
    unit_cost     numeric(14, 6),
    ref_type      text,
    ref_id        text,
    note          text,
    at            timestamptz not null,
    actor_id      uuid
);
create index stock_movement_ingredient on stock_movement (ingredient_id, id);
create index stock_movement_ref on stock_movement (ref_type, ref_id);

-- Losses: prepared items cancelled after submission wait for the cashier (FR-ANN-04 to 06).
create table loss (
    id            uuid primary key,
    restaurant_id uuid not null references restaurant (id),
    status        text not null check (status in ('PENDING', 'CONFIRMED', 'REJECTED')),
    origin        text not null check (origin in ('ORDER_CANCELLATION', 'MANUAL')),
    order_line_id uuid references order_line (id),
    ingredient_id uuid references ingredient (id),
    description   text not null,
    quantity      numeric(14, 4) not null,
    value         numeric(12, 2),
    reason        text,
    declared_by   uuid not null,
    declared_at   timestamptz not null,
    decided_by    uuid,
    decided_at    timestamptz
);
create index loss_status on loss (restaurant_id, status);
