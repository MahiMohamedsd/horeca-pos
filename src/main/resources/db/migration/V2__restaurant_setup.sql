-- Restaurant setup: branding and settings, admin+cashier cumulation, spaces and tables,
-- printers, catalogue, ingredients, versioned recipes, options.

alter table restaurant
    add column logo_url        text,
    add column primary_color   text,
    add column default_language text not null default 'fr' check (default_language in ('fr', 'en', 'ar')),
    add column currency        text not null default 'DZD',
    add column payment_methods text not null default 'CASH',
    add column receipt_footer  text;

-- FR-ADM-04: a manager may also hold the cashier role.
alter table app_user add column can_cash boolean not null default false;

create table floor (
    id            uuid primary key,
    restaurant_id uuid not null references restaurant (id),
    name          text not null,
    sort          int not null default 0,
    active        boolean not null default true
);

create table room (
    id            uuid primary key,
    restaurant_id uuid not null references restaurant (id),
    floor_id      uuid not null references floor (id),
    name          text not null,
    sort          int not null default 0,
    active        boolean not null default true
);

create table dining_table (
    id            uuid primary key,
    restaurant_id uuid not null references restaurant (id),
    room_id       uuid not null references room (id),
    number        text not null,
    capacity      int not null check (capacity between 1 and 100),
    -- Permanent QR content (FR-ESP-03). Random, never derived from the id.
    qr_token      text not null unique,
    active        boolean not null default true,
    unique (restaurant_id, number)
);

create table printer (
    id            uuid primary key,
    restaurant_id uuid not null references restaurant (id),
    name          text not null,
    station       text not null check (station in ('KITCHEN', 'BAR', 'OTHER')),
    address       text,
    active        boolean not null default true
);

create table ingredient (
    id             uuid primary key,
    restaurant_id  uuid not null references restaurant (id),
    name           text not null,
    base_unit      text not null check (base_unit in ('G', 'ML', 'UNIT')),
    tracking       text not null check (tracking in ('AUTOMATIC', 'MANUAL')),
    -- Cost of one base unit (1 g, 1 ml or 1 unit). Null for a sub-recipe: computed from its recipe.
    unit_cost      numeric(14, 6),
    sub_recipe     boolean not null default false,
    low_threshold  numeric(14, 3),
    active         boolean not null default true,
    unique (restaurant_id, name)
);

create table category (
    id            uuid primary key,
    restaurant_id uuid not null references restaurant (id),
    name          text not null,
    sort          int not null default 0,
    printer_id    uuid references printer (id),
    active        boolean not null default true
);

create table menu_item (
    id            uuid primary key,
    restaurant_id uuid not null references restaurant (id),
    category_id   uuid not null references category (id),
    name          text not null,
    reference     text,
    description   text,
    instructions  text,
    -- RECIPE: made from a recipe. DIRECT: resold as is (water, soda), one stock unit per sale.
    kind          text not null check (kind in ('RECIPE', 'DIRECT')),
    available     boolean not null default true,
    active        boolean not null default true
);

create table item_variant (
    id            uuid primary key,
    restaurant_id uuid not null references restaurant (id),
    item_id       uuid not null references menu_item (id),
    name          text not null,
    price         numeric(12, 2) not null check (price >= 0),
    sort          int not null default 0,
    active        boolean not null default true
);

-- A recipe is never edited: a change creates a new version, so submitted order lines keep theirs.
create table recipe_version (
    id            uuid primary key,
    restaurant_id uuid not null references restaurant (id),
    variant_id    uuid references item_variant (id),
    ingredient_id uuid references ingredient (id),
    version       int not null,
    -- Sub-recipes: how much one production yields, in the sub-recipe's base unit.
    yield_qty     numeric(14, 3),
    created_at    timestamptz not null default now(),
    created_by    uuid,
    constraint recipe_owner check ((variant_id is null) <> (ingredient_id is null))
);
create unique index recipe_version_variant on recipe_version (variant_id, version) where variant_id is not null;
create unique index recipe_version_ingredient on recipe_version (ingredient_id, version) where ingredient_id is not null;

create table recipe_line (
    id                uuid primary key,
    recipe_version_id uuid not null references recipe_version (id),
    ingredient_id     uuid not null references ingredient (id),
    quantity          numeric(14, 4) not null check (quantity > 0),
    removable         boolean not null default false
);

-- Extras and removals the customer can ask for (FR-CAT-03).
create table item_option (
    id            uuid primary key,
    restaurant_id uuid not null references restaurant (id),
    item_id       uuid not null references menu_item (id),
    name          text not null,
    kind          text not null check (kind in ('ADD', 'REMOVE')),
    ingredient_id uuid references ingredient (id),
    quantity      numeric(14, 4),
    price_delta   numeric(12, 2) not null default 0,
    active        boolean not null default true
);
