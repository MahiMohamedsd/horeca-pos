-- Module 5: payments, cash register, promotions, partner platforms and refunds
-- (CDC sections 08, 10, 11, 12 and 15: PAY-01..07, CAI-01..07, PRO-01..02, REM-01..02,
-- EXT-04..07, PLT-01..02, ESP-07..08).
--
-- Money rule: every amount is numeric(12, 2) in the restaurant's currency. Line amounts are
-- "gross" (menu price); a bill discount turns the gross total into the net amount to pay.

-- ---------------------------------------------------------------- promotions and partners

-- Promotional codes, created by the restaurant's administration only (PRO-01).
create table promo_code (
    id            uuid primary key,
    restaurant_id uuid not null references restaurant (id),
    code          text not null,
    kind          text not null check (kind in ('PERCENT', 'FIXED')),
    value         numeric(12, 2) not null check (value > 0),
    starts_on     date,
    ends_on       date,
    min_amount    numeric(12, 2),
    max_uses      int,
    uses          int not null default 0,
    active        boolean not null default true,
    created_at    timestamptz not null,
    unique (restaurant_id, code),
    check (kind <> 'PERCENT' or value <= 100),
    check (max_uses is null or uses <= max_uses)
);

-- Delivery platforms (Yassir, ...) with their unique code and commission (EXT-04, EXT-05).
create table partner (
    id               uuid primary key,
    restaurant_id    uuid not null references restaurant (id),
    name             text not null,
    code             text not null,
    commission_kind  text not null check (commission_kind in ('PERCENT', 'FIXED')),
    commission_value numeric(12, 2) not null check (commission_value >= 0),
    active           boolean not null default true,
    created_at       timestamptz not null,
    unique (restaurant_id, code),
    check (commission_kind <> 'PERCENT' or commission_value <= 100)
);

-- ---------------------------------------------------------------- bill extensions

alter table bill
    -- One commercial code per bill: a promotion or a partner platform, never both (PRO-02, EXT-06).
    add column promo_code_id    uuid references promo_code (id),
    add column discount_kind    text check (discount_kind in ('PERCENT', 'FIXED')),
    add column discount_value   numeric(12, 2),
    add column partner_id       uuid references partner (id),
    -- Partner commission settings copied when the code is applied (PLT-01, DEC-08 default).
    add column commission_kind  text check (commission_kind in ('PERCENT', 'FIXED')),
    add column commission_value numeric(12, 2),
    -- Net amount of electronic payments started but not yet confirmed or failed (PAY-04).
    add column pending_amount   numeric(12, 2) not null default 0,
    -- Sum of cash refunds (REM-01).
    add column refunded_amount  numeric(12, 2) not null default 0,
    -- When the balance reached zero (PAY-07); the table stays occupied until freed (ESP-07).
    add column settled_at       timestamptz,
    add constraint bill_one_code check (promo_code_id is null or partner_id is null);

-- Gross amount of each line covered by payments (confirmed or in progress). A unit touched by
-- a payment counts in paid_qty and can no longer be cancelled (ANN-02).
alter table order_line add column paid_amount numeric(12, 2) not null default 0;

-- ---------------------------------------------------------------- cash register

-- A cash register session (CAI-01). V1 has one physical till per restaurant, used in turns.
create table register_session (
    id              uuid primary key,
    restaurant_id   uuid not null references restaurant (id),
    cashier_id      uuid not null references app_user (id),
    status          text not null check (status in ('OPEN', 'CLOSED')),
    opened_at       timestamptz not null,
    closed_at       timestamptz,
    opening_total   numeric(12, 2) not null,
    -- Filled at closing (CAI-06).
    expected_total  numeric(12, 2),
    counted_total   numeric(12, 2),
    difference      numeric(12, 2),
    note            text
);
create unique index one_open_register on register_session (restaurant_id) where status = 'OPEN';

-- Banknotes and coins: what the drawer should hold now, and the counts at opening and closing.
create table register_denomination (
    session_id uuid not null references register_session (id),
    value      numeric(12, 2) not null,
    -- DRAWER is the live theoretical content; OPENING and CLOSING are the recorded counts.
    kind       text not null check (kind in ('DRAWER', 'OPENING', 'CLOSING')),
    quantity   int not null check (quantity >= 0),
    primary key (session_id, kind, value)
);

-- Every cash movement of a session, with the notes and coins in and out (CAI-05).
create table cash_movement (
    id          bigserial primary key,
    session_id  uuid not null references register_session (id),
    kind        text not null check (kind in ('SALE', 'REFUND', 'CASH_IN', 'CASH_OUT')),
    amount      numeric(12, 2) not null,
    -- {"2000": 1, "1000": 3} received, and given back as change.
    received    jsonb not null default '{}',
    given       jsonb not null default '{}',
    payment_id  uuid,
    refund_id   uuid,
    reason      text,
    -- Manager who authorised an exception (change not available, CAI-04).
    approved_by uuid references app_user (id),
    at          timestamptz not null,
    actor_id    uuid not null references app_user (id)
);
create index cash_movement_session on cash_movement (session_id, at);

-- ---------------------------------------------------------------- payments

-- One transaction on a bill (PAY-02..06). Electronic payments start PENDING and become
-- CONFIRMED only on the provider's reliable confirmation (PAY-04).
create table payment (
    id              uuid primary key,
    restaurant_id   uuid not null references restaurant (id),
    bill_id         uuid not null references bill (id),
    number          bigint not null,
    method          text not null check (method in ('CASH', 'CARD', 'ONLINE', 'PLATFORM')),
    status          text not null check (status in ('PENDING', 'CONFIRMED', 'FAILED')),
    -- How the amount was chosen: selected items, a free amount, or the whole balance.
    mode            text not null check (mode in ('ITEMS', 'AMOUNT', 'BALANCE')),
    -- Net amount paid (after discount).
    amount          numeric(12, 2) not null check (amount > 0),
    -- Client-generated idempotency key: a replay returns the first result (PAY-06).
    request_id      uuid not null,
    -- Provider or card terminal reference; unique per method so a callback is applied once.
    reference       text,
    register_id     uuid references register_session (id),
    taken_by        uuid references app_user (id),
    -- Platform payments create a receivable on the partner (PLT-02).
    partner_id      uuid references partner (id),
    created_at      timestamptz not null,
    confirmed_at    timestamptz,
    failed_reason   text,
    unique (restaurant_id, number),
    unique (restaurant_id, request_id),
    unique (restaurant_id, method, reference)
);
create index payment_bill on payment (bill_id);
create index payment_pending on payment (status, created_at) where status = 'PENDING';

-- Which lines a payment covers, in gross amounts (and whole units for item payments).
create table payment_allocation (
    payment_id   uuid not null references payment (id),
    line_id      uuid not null references order_line (id),
    gross_amount numeric(12, 2) not null check (gross_amount > 0),
    units        int not null default 0,
    primary key (payment_id, line_id)
);

-- Cash refunds of a confirmed payment, without cancelling what was paid (REM-01, REM-02).
create table refund (
    id            uuid primary key,
    restaurant_id uuid not null references restaurant (id),
    payment_id    uuid not null references payment (id),
    bill_id       uuid not null references bill (id),
    amount        numeric(12, 2) not null check (amount > 0),
    reason        text not null,
    request_id    uuid not null,
    register_id   uuid not null references register_session (id),
    at            timestamptz not null,
    actor_id      uuid not null references app_user (id),
    unique (restaurant_id, request_id)
);
