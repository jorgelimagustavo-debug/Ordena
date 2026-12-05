-- =============================================================================
-- ORDENA — Migration 0003: Domínio do estabelecimento
-- Toda tabela tem tenant_id; FKs compostas (tenant_id, id) impedem que uma linha
-- referencie registro de outro tenant (proteção contra manipulação de IDs).
-- =============================================================================

-- Cardápio --------------------------------------------------------------------
create table public.categories (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants(id) on delete cascade,
  name         text not null check (length(trim(name)) between 1 and 80),
  description  text,
  sort_order   int not null default 0,
  is_active    boolean not null default true,
  created_at   timestamptz not null default now(),
  unique (tenant_id, id)
);
create index categories_tenant_idx on public.categories(tenant_id, sort_order);

create table public.products (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants(id) on delete cascade,
  category_id  uuid,
  name         text not null check (length(trim(name)) between 1 and 120),
  description  text,
  price        numeric(12,2) not null check (price >= 0),
  image_path   text,
  is_active    boolean not null default true,
  is_featured  boolean not null default false,
  sort_order   int not null default 0,
  track_stock  boolean not null default false,
  stock_qty    numeric(12,3) not null default 0,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, category_id) references public.categories(tenant_id, id) on delete set null (category_id)
);
create index products_tenant_idx on public.products(tenant_id, category_id, sort_order);
create trigger products_touch before update on public.products
  for each row execute function private.touch_updated_at();

create table public.product_addon_groups (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants(id) on delete cascade,
  product_id  uuid not null,
  name        text not null,
  min_select  int not null default 0 check (min_select >= 0),
  max_select  int not null default 1 check (max_select >= 1),
  sort_order  int not null default 0,
  unique (tenant_id, id),
  foreign key (tenant_id, product_id) references public.products(tenant_id, id) on delete cascade,
  check (max_select >= min_select)
);
create index addon_groups_product_idx on public.product_addon_groups(tenant_id, product_id);

create table public.product_addons (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants(id) on delete cascade,
  group_id    uuid not null,
  name        text not null,
  price       numeric(12,2) not null default 0 check (price >= 0),
  is_active   boolean not null default true,
  sort_order  int not null default 0,
  unique (tenant_id, id),
  foreign key (tenant_id, group_id) references public.product_addon_groups(tenant_id, id) on delete cascade
);
create index addons_group_idx on public.product_addons(tenant_id, group_id);

create table public.combos (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants(id) on delete cascade,
  name         text not null,
  description  text,
  price        numeric(12,2) not null check (price >= 0),
  image_path   text,
  is_active    boolean not null default true,
  created_at   timestamptz not null default now(),
  unique (tenant_id, id)
);
create index combos_tenant_idx on public.combos(tenant_id);

create table public.combo_items (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants(id) on delete cascade,
  combo_id    uuid not null,
  product_id  uuid not null,
  quantity    int not null default 1 check (quantity between 1 and 50),
  foreign key (tenant_id, combo_id) references public.combos(tenant_id, id) on delete cascade,
  foreign key (tenant_id, product_id) references public.products(tenant_id, id) on delete cascade
);
create index combo_items_combo_idx on public.combo_items(tenant_id, combo_id);

create table public.promotions (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants(id) on delete cascade,
  name            text not null,
  product_id      uuid,
  category_id     uuid,
  discount_type   text not null check (discount_type in ('percent','fixed')),
  discount_value  numeric(12,2) not null check (discount_value > 0),
  starts_at       timestamptz not null default now(),
  ends_at         timestamptz,
  is_active       boolean not null default true,
  created_at      timestamptz not null default now(),
  foreign key (tenant_id, product_id) references public.products(tenant_id, id) on delete cascade,
  foreign key (tenant_id, category_id) references public.categories(tenant_id, id) on delete cascade,
  check (product_id is not null or category_id is not null),
  check (discount_type <> 'percent' or discount_value <= 100)
);
create index promotions_tenant_idx on public.promotions(tenant_id);

create table public.coupons (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references public.tenants(id) on delete cascade,
  code             text not null check (code ~ '^[A-Z0-9_-]{3,30}$'),
  description      text,
  discount_type    text not null check (discount_type in ('percent','fixed','free_delivery')),
  discount_value   numeric(12,2) not null default 0 check (discount_value >= 0),
  min_order_value  numeric(12,2) not null default 0,
  max_uses         int check (max_uses is null or max_uses > 0),
  used_count       int not null default 0,
  starts_at        timestamptz not null default now(),
  expires_at       timestamptz,
  is_active        boolean not null default true,
  created_at       timestamptz not null default now(),
  unique (tenant_id, code),
  unique (tenant_id, id),
  check (discount_type <> 'percent' or discount_value <= 100)
);

-- Entregas / regiões --------------------------------------------------------
create table public.delivery_zones (
  id                 uuid primary key default gen_random_uuid(),
  tenant_id          uuid not null references public.tenants(id) on delete cascade,
  name               text not null,
  fee                numeric(12,2) not null default 0 check (fee >= 0),
  min_order_value    numeric(12,2) not null default 0,
  estimated_minutes  int,
  is_active          boolean not null default true,
  sort_order         int not null default 0,
  unique (tenant_id, id)
);
create index delivery_zones_tenant_idx on public.delivery_zones(tenant_id);

-- Clientes ------------------------------------------------------------------
create table public.customers (
  id                 uuid primary key default gen_random_uuid(),
  tenant_id          uuid not null references public.tenants(id) on delete cascade,
  name               text not null,
  phone              text not null check (phone ~ '^[0-9]{10,15}$'),
  email              text,
  notes              text,
  tags               text[] not null default '{}',
  marketing_consent  boolean not null default false,
  orders_count       int not null default 0,
  total_spent        numeric(14,2) not null default 0,
  first_order_at     timestamptz,
  last_order_at      timestamptz,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (tenant_id, phone),
  unique (tenant_id, id)
);
create trigger customers_touch before update on public.customers
  for each row execute function private.touch_updated_at();

create table public.customer_addresses (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants(id) on delete cascade,
  customer_id   uuid not null,
  label         text,
  street        text not null,
  number        text,
  complement    text,
  neighborhood  text,
  city          text,
  state         text,
  zip           text,
  reference     text,
  zone_id       uuid,
  created_at    timestamptz not null default now(),
  foreign key (tenant_id, customer_id) references public.customers(tenant_id, id) on delete cascade,
  foreign key (tenant_id, zone_id) references public.delivery_zones(tenant_id, id) on delete set null (zone_id)
);
create index customer_addresses_customer_idx on public.customer_addresses(tenant_id, customer_id);

create table public.customer_interactions (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants(id) on delete cascade,
  customer_id  uuid not null,
  type         text not null check (type in ('note','call','whatsapp','complaint','feedback','campaign')),
  content      text not null,
  created_by   uuid references auth.users(id),
  created_at   timestamptz not null default now(),
  foreign key (tenant_id, customer_id) references public.customers(tenant_id, id) on delete cascade
);
create index customer_interactions_idx on public.customer_interactions(tenant_id, customer_id, created_at desc);

-- Entregadores ----------------------------------------------------------------
create table public.couriers (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants(id) on delete cascade,
  tenant_user_id  uuid,              -- login individual (papel courier)
  name            text not null,
  phone           text,
  vehicle         text,
  is_active       boolean not null default true,
  created_at      timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, tenant_user_id),
  foreign key (tenant_id, tenant_user_id) references public.tenant_users(tenant_id, id) on delete set null (tenant_user_id)
);

-- Pedidos -------------------------------------------------------------------
create table public.tenant_order_counters (
  tenant_id  uuid primary key references public.tenants(id) on delete cascade,
  last_number bigint not null default 0
);

create table public.orders (
  id                 uuid primary key default gen_random_uuid(),
  tenant_id          uuid not null references public.tenants(id) on delete cascade,
  number             bigint not null,
  public_token       uuid not null default gen_random_uuid() unique,
  customer_id        uuid,
  customer_name      text not null,
  customer_phone     text not null,
  fulfillment        text not null check (fulfillment in ('delivery','pickup','dine_in')),
  address            jsonb,
  zone_id            uuid,
  subtotal           numeric(12,2) not null check (subtotal >= 0),
  discount           numeric(12,2) not null default 0 check (discount >= 0),
  delivery_fee       numeric(12,2) not null default 0 check (delivery_fee >= 0),
  total              numeric(12,2) not null check (total >= 0),
  coupon_id          uuid,
  coupon_code        text,
  payment_method     text not null,
  change_for         numeric(12,2),
  payment_status     text not null default 'unpaid' check (payment_status in ('unpaid','paid','refunded')),
  status             text not null default 'pending' check (status in
                       ('pending','confirmed','preparing','ready','out_for_delivery','delivered','cancelled')),
  notes              text,
  source             text not null default 'storefront' check (source in ('storefront','manual')),
  whatsapp_opened_at timestamptz,
  cancel_reason      text,
  created_by         uuid references auth.users(id),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (tenant_id, number),
  unique (tenant_id, id),
  foreign key (tenant_id, customer_id) references public.customers(tenant_id, id) on delete set null (customer_id),
  foreign key (tenant_id, zone_id) references public.delivery_zones(tenant_id, id) on delete set null (zone_id),
  foreign key (tenant_id, coupon_id) references public.coupons(tenant_id, id) on delete set null (coupon_id)
);
create index orders_tenant_status_idx on public.orders(tenant_id, status, created_at desc);
create index orders_tenant_created_idx on public.orders(tenant_id, created_at desc);
create index orders_customer_idx on public.orders(tenant_id, customer_id);
create trigger orders_touch before update on public.orders
  for each row execute function private.touch_updated_at();

create table public.order_items (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants(id) on delete cascade,
  order_id      uuid not null,
  product_id    uuid,
  combo_id      uuid,
  name          text not null,
  unit_price    numeric(12,2) not null,
  quantity      int not null check (quantity between 1 and 99),
  addons        jsonb not null default '[]'::jsonb,   -- snapshot [{id,name,price}]
  addons_total  numeric(12,2) not null default 0,
  notes         text,
  total         numeric(12,2) not null,
  foreign key (tenant_id, order_id) references public.orders(tenant_id, id) on delete cascade,
  foreign key (tenant_id, product_id) references public.products(tenant_id, id) on delete set null (product_id),
  foreign key (tenant_id, combo_id) references public.combos(tenant_id, id) on delete set null (combo_id)
);
create index order_items_order_idx on public.order_items(tenant_id, order_id);

create table public.order_status_history (
  id           bigint generated always as identity primary key,
  tenant_id    uuid not null references public.tenants(id) on delete cascade,
  order_id     uuid not null,
  from_status  text,
  to_status    text not null,
  note         text,
  changed_by   uuid,
  created_at   timestamptz not null default now(),
  foreign key (tenant_id, order_id) references public.orders(tenant_id, id) on delete cascade
);
create index order_status_history_idx on public.order_status_history(tenant_id, order_id, created_at);

create table public.deliveries (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants(id) on delete cascade,
  order_id      uuid not null,
  courier_id    uuid not null,
  status        text not null default 'assigned'
                check (status in ('assigned','picked_up','delivered','failed','cancelled')),
  fee           numeric(12,2) not null default 0,
  notes         text,
  assigned_by   uuid references auth.users(id),
  assigned_at   timestamptz not null default now(),
  picked_up_at  timestamptz,
  delivered_at  timestamptz,
  unique (tenant_id, order_id),
  foreign key (tenant_id, order_id) references public.orders(tenant_id, id) on delete cascade,
  foreign key (tenant_id, courier_id) references public.couriers(tenant_id, id)
);
create index deliveries_courier_idx on public.deliveries(tenant_id, courier_id, status);

-- Financeiro do estabelecimento (separado do financeiro da plataforma) -------
create table public.financial_transactions (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants(id) on delete cascade,
  type            text not null check (type in ('income','expense')),
  category        text not null default 'geral',
  description     text not null,
  amount          numeric(14,2) not null check (amount > 0),
  payment_method  text,
  status          text not null default 'pending' check (status in ('pending','confirmed','cancelled')),
  order_id        uuid,
  due_date        date not null default current_date,
  confirmed_at    timestamptz,
  created_by      uuid references auth.users(id),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  foreign key (tenant_id, order_id) references public.orders(tenant_id, id) on delete set null (order_id)
);
create unique index financial_order_income_uq on public.financial_transactions(tenant_id, order_id)
  where order_id is not null and type = 'income' and status <> 'cancelled';
create index financial_tenant_idx on public.financial_transactions(tenant_id, due_date desc);
create trigger financial_touch before update on public.financial_transactions
  for each row execute function private.touch_updated_at();
create trigger audit_financial after insert or update or delete on public.financial_transactions
  for each row execute function private.audit_row();

-- Estoque -------------------------------------------------------------------
create table public.stock_movements (
  id          bigint generated always as identity primary key,
  tenant_id   uuid not null references public.tenants(id) on delete cascade,
  product_id  uuid not null,
  qty_delta   numeric(12,3) not null check (qty_delta <> 0),
  reason      text not null check (reason in ('purchase','adjustment','sale','loss','return')),
  order_id    uuid,
  note        text,
  created_by  uuid references auth.users(id),
  created_at  timestamptz not null default now(),
  foreign key (tenant_id, product_id) references public.products(tenant_id, id) on delete cascade
);
create index stock_movements_idx on public.stock_movements(tenant_id, product_id, created_at desc);

-- Arquivos ------------------------------------------------------------------
create table public.storage_assets (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants(id) on delete cascade,
  bucket       text not null,
  path         text not null,
  kind         text not null check (kind in ('logo','cover','product','combo','other')),
  uploaded_by  uuid references auth.users(id),
  created_at   timestamptz not null default now(),
  unique (bucket, path)
);
create index storage_assets_tenant_idx on public.storage_assets(tenant_id);

-- =============================================================================
-- Gatilhos de limites (aplicados no banco: não podem ser contornados pela API)
-- =============================================================================
create or replace function private.track_products_limit()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    perform private.consume_limit(new.tenant_id, 'max_products', 1);
  elsif tg_op = 'DELETE' then
    perform private.consume_limit(old.tenant_id, 'max_products', -1);
  end if;
  return coalesce(new, old);
end $$;
create trigger products_limit after insert or delete on public.products
  for each row execute function private.track_products_limit();

create or replace function private.track_categories_limit()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    perform private.consume_limit(new.tenant_id, 'max_categories', 1);
  elsif tg_op = 'DELETE' then
    perform private.consume_limit(old.tenant_id, 'max_categories', -1);
  end if;
  return coalesce(new, old);
end $$;
create trigger categories_limit after insert or delete on public.categories
  for each row execute function private.track_categories_limit();

-- funcionários = membros ativos que não são o proprietário
create or replace function private.track_employees_limit()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_old boolean := tg_op in ('UPDATE','DELETE') and old.status = 'active' and not old.is_owner;
  v_new boolean := tg_op in ('UPDATE','INSERT') and new.status = 'active' and not new.is_owner;
begin
  if v_new and not v_old then
    perform private.consume_limit(new.tenant_id, 'max_employees', 1);
  elsif v_old and not v_new then
    perform private.consume_limit(coalesce(new.tenant_id, old.tenant_id), 'max_employees', -1);
  end if;
  return coalesce(new, old);
end $$;
create trigger tenant_users_limit after insert or update of status or delete on public.tenant_users
  for each row execute function private.track_employees_limit();

create or replace function private.track_couriers_limit()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_old boolean := tg_op in ('UPDATE','DELETE') and old.is_active;
  v_new boolean := tg_op in ('UPDATE','INSERT') and new.is_active;
begin
  if v_new and not v_old then
    perform private.consume_limit(new.tenant_id, 'max_couriers', 1);
  elsif v_old and not v_new then
    perform private.consume_limit(coalesce(new.tenant_id, old.tenant_id), 'max_couriers', -1);
  end if;
  return coalesce(new, old);
end $$;
create trigger couriers_limit after insert or update of is_active or delete on public.couriers
  for each row execute function private.track_couriers_limit();

-- Pedido pago => receita confirmada no financeiro (pedido realizado ≠ pagamento recebido)
create or replace function private.order_payment_to_finance()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.payment_status = 'paid' and old.payment_status is distinct from 'paid' then
    insert into public.financial_transactions
      (tenant_id, type, category, description, amount, payment_method, status, order_id,
       due_date, confirmed_at, created_by)
    values (new.tenant_id, 'income', 'vendas', 'Pedido #' || new.number, new.total,
            new.payment_method, 'confirmed', new.id, current_date, now(), auth.uid())
    on conflict do nothing;
  elsif new.payment_status = 'refunded' and old.payment_status = 'paid' then
    update public.financial_transactions set status = 'cancelled'
     where tenant_id = new.tenant_id and order_id = new.id and type = 'income' and status <> 'cancelled';
  end if;
  return new;
end $$;
create trigger orders_payment_finance after update of payment_status on public.orders
  for each row execute function private.order_payment_to_finance();

-- Histórico de status do pedido sempre registrado
create or replace function private.order_status_log()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    insert into public.order_status_history(tenant_id, order_id, from_status, to_status, changed_by)
    values (new.tenant_id, new.id, null, new.status, auth.uid());
  elsif new.status is distinct from old.status then
    insert into public.order_status_history(tenant_id, order_id, from_status, to_status, changed_by, note)
    values (new.tenant_id, new.id, old.status, new.status, auth.uid(),
            nullif(current_setting('ordena.status_note', true), ''));
  end if;
  return new;
end $$;
create trigger orders_status_log after insert or update of status on public.orders
  for each row execute function private.order_status_log();

-- Estatísticas do cliente (para CRM) mantidas ao confirmar/cancelar pedido
create or replace function private.refresh_customer_stats(p_tenant uuid, p_customer uuid)
returns void language sql security definer set search_path = '' as $$
  update public.customers c set
    orders_count   = s.cnt,
    total_spent    = s.total,
    first_order_at = s.first_at,
    last_order_at  = s.last_at
  from (select count(*) cnt, coalesce(sum(total),0) total, min(created_at) first_at, max(created_at) last_at
          from public.orders
         where tenant_id = p_tenant and customer_id = p_customer and status <> 'cancelled') s
  where c.tenant_id = p_tenant and c.id = p_customer;
$$;

create or replace function private.orders_customer_stats()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.customer_id is not null then
    perform private.refresh_customer_stats(new.tenant_id, new.customer_id);
  end if;
  return new;
end $$;
create trigger orders_customer_stats after insert or update of status, total on public.orders
  for each row execute function private.orders_customer_stats();

-- Baixa de estoque quando pedido é confirmado (se gestão de estoque ativa)
create or replace function private.orders_stock()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not private.has_feature(new.tenant_id, 'inventory_management') then return new; end if;
  if new.status = 'confirmed' and old.status = 'pending' then
    insert into public.stock_movements(tenant_id, product_id, qty_delta, reason, order_id, created_by)
    select new.tenant_id, oi.product_id, -oi.quantity, 'sale', new.id, auth.uid()
      from public.order_items oi join public.products p on p.id = oi.product_id
     where oi.tenant_id = new.tenant_id and oi.order_id = new.id and p.track_stock;
  elsif new.status = 'cancelled' and old.status not in ('pending','cancelled') then
    insert into public.stock_movements(tenant_id, product_id, qty_delta, reason, order_id, created_by)
    select new.tenant_id, sm.product_id, -sm.qty_delta, 'return', new.id, auth.uid()
      from public.stock_movements sm
     where sm.tenant_id = new.tenant_id and sm.order_id = new.id and sm.reason = 'sale';
  end if;
  return new;
end $$;
create trigger orders_stock after update of status on public.orders
  for each row execute function private.orders_stock();

create or replace function private.apply_stock_movement()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.products set stock_qty = stock_qty + new.qty_delta
   where tenant_id = new.tenant_id and id = new.product_id;
  return new;
end $$;
create trigger stock_movements_apply after insert on public.stock_movements
  for each row execute function private.apply_stock_movement();

revoke all on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated, service_role;
grant execute on function private.has_feature(uuid, text) to anon;
