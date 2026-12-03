-- Foundation: tenants (restaurants), licences, activation codes, optional features,
-- users and audit. Every restaurant-owned row carries restaurant_id.

create table restaurant (
    id          uuid primary key,
    name        text not null,
    address     text,
    phone       text,
    status      text not null check (status in ('PENDING_ACTIVATION', 'ACTIVE', 'SUSPENDED')),
    created_at  timestamptz not null default now()
);

create table licence (
    id            uuid primary key,
    restaurant_id uuid not null unique references restaurant (id),
    status        text not null check (status in ('NOT_ACTIVATED', 'ACTIVE', 'SUSPENDED')),
    valid_until   date,
    activated_at  timestamptz,
    created_at    timestamptz not null default now()
);

-- The code itself is never stored: only its SHA-256 hash.
create table activation_code (
    id            uuid primary key,
    restaurant_id uuid not null references restaurant (id),
    code_hash     text not null unique,
    status        text not null check (status in ('ISSUED', 'USED', 'REVOKED')),
    expires_at    timestamptz,
    used_at       timestamptz,
    used_by       uuid,
    created_at    timestamptz not null default now(),
    created_by    uuid
);
create index activation_code_restaurant on activation_code (restaurant_id, status);

-- Catalogue of optional features. Kept as data so offers can change without code (DEC-03).
create table feature (
    code        text primary key,
    name        text not null,
    description text
);

insert into feature (code, name, description) values
    ('STOCK',         'Stock management',       'Recipes deduction, manual checks, inventory'),
    ('PURCHASES',     'Purchases and suppliers','Suppliers, paid purchases, receipts'),
    ('PARTNERS',      'Delivery platforms',     'Commissions, receivables and payouts'),
    ('QR_PAYMENT',    'QR payment',             'Customers pay their table bill from their phone'),
    ('REPORTS_PLUS',  'Advanced reports',       'Finance KPIs and exports'),
    ('NOTIFICATIONS', 'Remote notifications',   'Alerts to the manager phone');

create table subscription (
    id            uuid primary key,
    restaurant_id uuid not null references restaurant (id),
    feature_code  text not null references feature (code),
    status        text not null check (status in ('ACTIVE', 'SUSPENDED', 'EXPIRED')),
    ends_on       date,
    updated_at    timestamptz not null default now(),
    unique (restaurant_id, feature_code)
);

create table app_user (
    id            uuid primary key,
    restaurant_id uuid references restaurant (id),
    username      text not null unique,
    full_name     text not null,
    password_hash text not null,
    role          text not null check (role in ('SUPER_ADMIN', 'PLATFORM_SUPPORT', 'MANAGER', 'CASHIER', 'SERVER')),
    active        boolean not null default true,
    created_at    timestamptz not null default now(),
    -- Evolvit IT staff belong to no restaurant; restaurant staff always belong to one.
    constraint user_scope check ((role in ('SUPER_ADMIN', 'PLATFORM_SUPPORT')) = (restaurant_id is null))
);

create table audit_event (
    id            bigserial primary key,
    at            timestamptz not null default now(),
    restaurant_id uuid,
    actor_id      uuid,
    actor_role    text,
    action        text not null,
    object_type   text,
    object_id     text,
    outcome       text not null check (outcome in ('OK', 'REFUSED')),
    reason        text,
    details       text
);
create index audit_event_restaurant on audit_event (restaurant_id, at desc);
