-- Module 4: print jobs and the local print bridge (SRS FR-IMP-01 to FR-IMP-06, DEC-01 default).
--
-- The cloud never talks to a printer. A small bridge program on the restaurant's network
-- polls for jobs, sends them to the printers by IP and reports the result.

-- One bridge per restaurant. Its token is shown once and only its SHA-256 hash is kept.
create table print_bridge (
    restaurant_id uuid primary key references restaurant (id),
    token_hash    char(64) not null unique,
    created_at    timestamptz not null,
    created_by    uuid not null references app_user (id),
    last_seen_at  timestamptz
);

-- A ticket to print.
--   PENDING  waiting for the bridge
--   CLAIMED  handed to the bridge, result not known yet
--   PRINTED  the printer accepted it
--   ERROR    the bridge could not print it (printer off, no paper...)
--   UNKNOWN  claimed but never confirmed: it may or may not have printed, a person decides
create table print_job (
    id            uuid primary key,
    restaurant_id uuid not null references restaurant (id),
    printer_id    uuid references printer (id),
    kind          varchar(20) not null check (kind in ('ORDER', 'CANCELLATION', 'BILL', 'RECEIPT')),
    ref_type      varchar(30) not null,
    ref_id        uuid not null,
    -- 0 for the original, 1, 2... for each reprint, which is marked DUPLICATA (FR-IMP-05)
    copy_number   int not null default 0,
    status        varchar(10) not null check (status in ('PENDING', 'CLAIMED', 'PRINTED', 'ERROR', 'UNKNOWN')),
    content       text not null,
    attempts      int not null default 0,
    error         varchar(300),
    created_at    timestamptz not null,
    created_by    uuid references app_user (id),
    claimed_at    timestamptz,
    finished_at   timestamptz
);

create index print_job_queue on print_job (restaurant_id, status, created_at);
create index print_job_ref on print_job (restaurant_id, ref_type, ref_id);
