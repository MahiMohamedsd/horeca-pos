-- Notifications (NOT-01, NOT-02): alerts for confirmed online payments, stock-outs, low stock,
-- manual check findings and printing incidents, with a history the manager can consult remotely.
--
-- A notification stores a type and parameters, not a sentence: each screen words it in the
-- reader's language (FR/EN/AR). The same event never creates two notifications, thanks to the
-- deduplication key (for example one stock-out alert per ingredient and per day).

create table notification (
    id            uuid primary key,
    restaurant_id uuid not null references restaurant(id),
    type          varchar(30) not null,
    severity      varchar(10) not null check (severity in ('INFO', 'WARNING', 'CRITICAL')),
    -- MANAGER: only managers see it. STAFF: every account of the restaurant sees it.
    audience      varchar(10) not null check (audience in ('MANAGER', 'STAFF')),
    params        jsonb not null default '{}'::jsonb,
    ref_type      varchar(30),
    ref_id        uuid,
    dedup_key     varchar(160) not null,
    created_at    timestamptz not null default now(),
    unique (restaurant_id, dedup_key)
);
create index notification_recent on notification (restaurant_id, created_at desc);

-- Read state is personal: one manager reading an alert does not hide it from another.
create table notification_read (
    notification_id uuid not null references notification(id) on delete cascade,
    user_id         uuid not null references app_user(id),
    read_at         timestamptz not null default now(),
    primary key (notification_id, user_id)
);
