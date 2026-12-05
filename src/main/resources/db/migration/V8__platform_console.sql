-- Super Admin console (CDC SUP-03, SUP-13, SUP-16, SUP-18).

-- Commercial terms of the base licence: its type and sale price (SUP-13, SUP-16).
alter table licence
    add column kind  text not null default 'STANDARD',
    add column price numeric(12, 2) check (price is null or price >= 0);

-- Tariff and start date of an optional feature (SUP-18).
alter table subscription
    add column price     numeric(12, 2) check (price is null or price >= 0),
    add column starts_on date;

-- Last successful sign-in, shown on the restaurant sheet as "last activity" (SUP-03).
alter table app_user
    add column last_login_at timestamp with time zone;

create index print_job_incidents on print_job (status, created_at) where status in ('ERROR', 'UNKNOWN');
