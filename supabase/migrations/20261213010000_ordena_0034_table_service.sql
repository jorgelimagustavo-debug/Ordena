-- =============================================================================
-- ORDENA — Migration 0034: Garçom Mesa (mesas e comandas), etapa 1 (banco)
-- Estritamente aditiva:
--   * 2 tabelas novas (dining_tables, table_sessions) com RLS ligada desde a criação;
--   * 1 coluna nova e nula em orders (table_session_id): pedidos existentes não mudam;
--   * 3 permissões novas ligadas ao recurso existente order_management (planos intactos);
--   * a comanda é só um AGRUPADOR: cada rodada é um pedido normal dine_in/manual, calculado
--     por private.price_order e seguindo cozinha, impressão, estoque e financeiro como hoje;
--   * nenhuma tabela, índice ou política de RLS existente é alterada ou removida;
--   * kitchen_queue ganha só a chave 'table_label' (patch sobre a definição atual, falha se
--     o trecho esperado não existir).
-- Rodadas de mesa não dependem da vitrine: valem com a loja pausada ou fora do horário
-- (como o pedido de balcão); item esgotado hoje e estoque continuam bloqueando.
-- Lojas existentes: gerente e atendente recebem as permissões novas, EXCETO a loja morge.
-- =============================================================================

-- 1. Mesas --------------------------------------------------------------------
create table public.dining_tables (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants(id) on delete cascade,
  label       text not null check (length(trim(label)) between 1 and 40),
  sort_order  int not null default 0,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now(),
  unique (tenant_id, id)
);
create unique index dining_tables_label_uq on public.dining_tables(tenant_id, lower(trim(label)));
comment on table public.dining_tables is 'Mesas do salão (Garçom Mesa). Desativar em vez de apagar.';

-- 2. Comandas (uma aberta por mesa) ----------------------------------------------
create table public.table_sessions (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants(id) on delete cascade,
  table_id        uuid not null,
  status          text not null default 'open' check (status in ('open','closed','cancelled')),
  guests          int check (guests between 1 and 99),
  opened_by       uuid references auth.users(id),
  opened_at       timestamptz not null default now(),
  closed_by       uuid references auth.users(id),
  closed_at       timestamptz,
  payment_method  text,
  total           numeric(12,2) check (total >= 0),
  unique (tenant_id, id),
  foreign key (tenant_id, table_id) references public.dining_tables(tenant_id, id)
);
create unique index table_sessions_one_open_uq on public.table_sessions(tenant_id, table_id) where status = 'open';
create index table_sessions_tenant_idx on public.table_sessions(tenant_id, status, opened_at desc);
comment on table public.table_sessions is 'Comanda: agrupa os pedidos (rodadas) de uma mesa até o fechamento da conta.';

-- 3. Rodada = pedido normal ligado à comanda ---------------------------------------
alter table public.orders add column if not exists table_session_id uuid;
alter table public.orders add constraint orders_table_session_fk
  foreign key (tenant_id, table_session_id) references public.table_sessions(tenant_id, id) on delete set null (table_session_id);
create index orders_table_session_idx on public.orders(tenant_id, table_session_id) where table_session_id is not null;
comment on column public.orders.table_session_id is 'Comanda de mesa desta rodada (Garçom Mesa). Nulo = pedido comum.';

create trigger dining_tables_tenant_immutable before update on public.dining_tables
  for each row execute function private.prevent_tenant_change();
create trigger table_sessions_tenant_immutable before update on public.table_sessions
  for each row execute function private.prevent_tenant_change();

-- 4. Permissões (recurso order_management, já presente em todos os planos) ------------
insert into public.permissions(key, module, action, feature_key, description, sort_order) values
  ('tables.view',   'mesas', 'view',   'order_management', 'Ver mesas e comandas do salão', 25),
  ('tables.create', 'mesas', 'create', 'order_management', 'Abrir comanda e lançar rodadas na mesa', 26),
  ('tables.manage', 'mesas', 'manage', 'order_management', 'Cadastrar mesas, transferir e fechar a conta', 27)
on conflict (key) do nothing;

insert into public.role_templates(base_role, permission_key) values
  ('manager', 'tables.view'), ('manager', 'tables.create'), ('manager', 'tables.manage'),
  ('attendant', 'tables.view'), ('attendant', 'tables.create')
on conflict do nothing;

-- Lojas existentes: papéis de sistema gerente/atendente recebem as mesmas permissões
-- (só inclusões). A loja morge fica de fora, sem nenhuma alteração.
insert into public.role_permissions(role_id, tenant_id, permission_key)
select r.id, r.tenant_id, rt.permission_key
  from public.roles r
  join public.tenants t on t.id = r.tenant_id
  join public.role_templates rt on rt.base_role = r.base_role and rt.permission_key like 'tables.%'
 where r.is_system and r.key in ('manager', 'attendant') and r.base_role = r.key
   and t.id <> '2ea6de69-6406-473a-b9bf-fef3956b01e7' and t.slug <> 'morge'
on conflict do nothing;

-- 5. RLS ------------------------------------------------------------------------------
alter table public.dining_tables enable row level security;
alter table public.table_sessions enable row level security;

create policy dining_tables_select on public.dining_tables for select to authenticated
  using (private.has_permission(tenant_id, 'tables.view'));
create policy dining_tables_insert on public.dining_tables for insert to authenticated
  with check (private.can_perm(tenant_id, 'tables.manage'));
create policy dining_tables_update on public.dining_tables for update to authenticated
  using (private.can_perm(tenant_id, 'tables.manage')) with check (private.can_perm(tenant_id, 'tables.manage'));
-- sem DELETE: mesa com histórico é desativada (is_active = false)

create policy table_sessions_select on public.table_sessions for select to authenticated
  using (private.has_permission(tenant_id, 'tables.view'));
-- comandas só mudam pelas funções abaixo (sem INSERT/UPDATE/DELETE direto)

revoke all on public.dining_tables, public.table_sessions from public, anon, authenticated;
grant select, insert, update on public.dining_tables to authenticated;
grant select on public.table_sessions to authenticated;
grant all on public.dining_tables, public.table_sessions to service_role;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.table_sessions;
  end if;
end $$;

-- 6. Funções ----------------------------------------------------------------------------

-- Comanda com trava, já validando loja e permissão. Sem acesso = "não encontrada".
create or replace function private.lock_table_session(p_session uuid, p_permission text)
returns public.table_sessions language plpgsql security definer set search_path = '' as $$
declare v public.table_sessions;
begin
  select * into v from public.table_sessions where id = p_session for update;
  if v.id is null or not private.is_tenant_member(v.tenant_id) then
    raise exception 'Comanda não encontrada' using errcode = 'P0002';
  end if;
  perform private.require_can(v.tenant_id, p_permission);
  return v;
end $$;
revoke all on function private.lock_table_session(uuid, text) from public, anon, authenticated;

-- Grava a rodada: mesmo cálculo do servidor, sem telefone e sem criar cliente.
create or replace function private.insert_table_order(p_session public.table_sessions, p_label text,
                                                      p_quote jsonb, p_notes text)
returns public.orders language plpgsql security definer set search_path = '' as $$
declare v_number bigint; v_order public.orders; v_line jsonb;
begin
  update public.tenant_order_counters set last_number = last_number + 1
   where tenant_id = p_session.tenant_id returning last_number into v_number;

  insert into public.orders(tenant_id, number, customer_id, customer_name, customer_phone, fulfillment,
       address, zone_id, subtotal, discount, delivery_fee, total, coupon_id, coupon_code, payment_method,
       change_for, notes, source, created_by, table_session_id)
  values (p_session.tenant_id, v_number, null, left(p_label, 120), '', 'dine_in',
          null, null, (p_quote->>'subtotal')::numeric, 0, 0, (p_quote->>'subtotal')::numeric, null, null,
          'tab', null, left(p_notes, 500), 'manual', auth.uid(), p_session.id)
  returning * into v_order;

  for v_line in select * from jsonb_array_elements(p_quote->'lines') loop
    insert into public.order_items(tenant_id, order_id, product_id, combo_id, name, unit_price, quantity,
                                   addons, addons_total, notes, total)
    values (p_session.tenant_id, v_order.id, nullif(v_line->>'product_id','')::uuid, nullif(v_line->>'combo_id','')::uuid,
            v_line->>'name', (v_line->>'unit_price')::numeric, (v_line->>'quantity')::int,
            v_line->'addons', (v_line->>'addons_total')::numeric, v_line->>'notes', (v_line->>'total')::numeric);
  end loop;
  return v_order;
end $$;
revoke all on function private.insert_table_order(public.table_sessions, text, jsonb, text) from public, anon, authenticated;

-- Quadro do salão: mesas ativas e comanda aberta de cada uma (sem dados pessoais).
create or replace function public.table_board(p_tenant uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_can(p_tenant, 'tables.view');
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', dt.id, 'label', dt.label, 'sort_order', dt.sort_order,
             'session', (select jsonb_build_object(
                  'id', ts.id, 'opened_at', ts.opened_at, 'guests', ts.guests,
                  'rounds', count(o.id) filter (where o.status <> 'cancelled'),
                  'total', coalesce(sum(o.total) filter (where o.status <> 'cancelled'), 0),
                  'pending', count(o.id) filter (where o.status in ('pending','confirmed','preparing')),
                  'ready', count(o.id) filter (where o.status = 'ready'),
                  'last_round_at', max(o.created_at))
                from public.table_sessions ts
                left join public.orders o on o.tenant_id = ts.tenant_id and o.table_session_id = ts.id
               where ts.tenant_id = dt.tenant_id and ts.table_id = dt.id and ts.status = 'open'
               group by ts.id))
           order by dt.sort_order, dt.label)
      from public.dining_tables dt
     where dt.tenant_id = p_tenant and dt.is_active), '[]'::jsonb);
end $$;

-- Comanda detalhada: rodadas com itens e status (sem dados pessoais).
create or replace function public.table_session_detail(p_session uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v public.table_sessions;
begin
  select * into v from public.table_sessions where id = p_session;
  if v.id is null or not private.is_tenant_member(v.tenant_id) then
    raise exception 'Comanda não encontrada' using errcode = 'P0002';
  end if;
  perform private.require_can(v.tenant_id, 'tables.view');
  return jsonb_build_object(
    'id', v.id, 'status', v.status, 'guests', v.guests, 'opened_at', v.opened_at, 'closed_at', v.closed_at,
    'payment_method', v.payment_method,
    'table', (select jsonb_build_object('id', dt.id, 'label', dt.label) from public.dining_tables dt where dt.id = v.table_id),
    'total', coalesce((select sum(o.total) from public.orders o
                        where o.tenant_id = v.tenant_id and o.table_session_id = v.id and o.status <> 'cancelled'), 0),
    'rounds', coalesce((select jsonb_agg(jsonb_build_object(
                 'id', o.id, 'number', o.number, 'status', o.status, 'total', o.total, 'notes', o.notes,
                 'created_at', o.created_at, 'payment_status', o.payment_status,
                 'items', (select jsonb_agg(jsonb_build_object('name', oi.name, 'quantity', oi.quantity,
                              'addons', oi.addons, 'notes', oi.notes, 'total', oi.total) order by oi.id)
                             from public.order_items oi where oi.order_id = o.id))
               order by o.created_at)
             from public.orders o where o.tenant_id = v.tenant_id and o.table_session_id = v.id), '[]'::jsonb));
end $$;

-- Abrir a mesa (se já estiver aberta, devolve a comanda aberta).
create or replace function public.open_table(p_tenant uuid, p_table uuid, p_guests int default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_t public.dining_tables; v_id uuid;
begin
  perform private.require_can(p_tenant, 'tables.create');
  if p_guests is not null and (p_guests < 1 or p_guests > 99) then
    raise exception 'Número de pessoas inválido' using errcode = '22023';
  end if;
  select * into v_t from public.dining_tables where id = p_table and tenant_id = p_tenant for update;
  if v_t.id is null then raise exception 'Mesa não encontrada' using errcode = 'P0002'; end if;
  if not v_t.is_active then raise exception 'Mesa desativada' using errcode = '22023'; end if;
  select id into v_id from public.table_sessions where tenant_id = p_tenant and table_id = p_table and status = 'open';
  if v_id is not null then
    return jsonb_build_object('session_id', v_id, 'already_open', true);
  end if;
  insert into public.table_sessions(tenant_id, table_id, guests, opened_by)
  values (p_tenant, p_table, p_guests, auth.uid()) returning id into v_id;
  return jsonb_build_object('session_id', v_id, 'already_open', false);
end $$;

-- Lançar rodada: vira um pedido dine_in/manual confirmado, que segue para a cozinha.
create or replace function public.add_table_round(p_session uuid, p_items jsonb, p_notes text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.table_sessions; v_label text; v_quote jsonb; v_order public.orders;
begin
  v := private.lock_table_session(p_session, 'tables.create');
  if v.status <> 'open' then raise exception 'Esta comanda já foi fechada' using errcode = '22023'; end if;
  select label into v_label from public.dining_tables where id = v.table_id;
  v_quote := private.price_order(v.tenant_id, p_items, 'dine_in', null, null, false);
  v_order := private.insert_table_order(v, v_label, v_quote, p_notes);
  perform set_config('ordena.status_note', 'Rodada lançada na mesa', true);
  update public.orders set status = 'confirmed' where id = v_order.id;
  return jsonb_build_object('order_id', v_order.id, 'number', v_order.number, 'total', v_order.total);
end $$;

-- Trocar a comanda de mesa (a mesa de destino precisa estar livre e ativa).
create or replace function public.transfer_table(p_session uuid, p_table uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.table_sessions; v_t public.dining_tables;
begin
  v := private.lock_table_session(p_session, 'tables.manage');
  if v.status <> 'open' then raise exception 'Esta comanda já foi fechada' using errcode = '22023'; end if;
  select * into v_t from public.dining_tables where id = p_table and tenant_id = v.tenant_id;
  if v_t.id is null then raise exception 'Mesa não encontrada' using errcode = 'P0002'; end if;
  if not v_t.is_active then raise exception 'Mesa desativada' using errcode = '22023'; end if;
  if v_t.id = v.table_id then return jsonb_build_object('session_id', v.id, 'table_id', v_t.id); end if;
  if exists (select 1 from public.table_sessions where tenant_id = v.tenant_id and table_id = p_table and status = 'open') then
    raise exception 'A mesa % já está ocupada', v_t.label using errcode = '23505';
  end if;
  update public.table_sessions set table_id = p_table where id = v.id;
  update public.orders set customer_name = left(v_t.label, 120)
   where tenant_id = v.tenant_id and table_session_id = v.id;
  return jsonb_build_object('session_id', v.id, 'table_id', v_t.id);
end $$;

-- Fechar a conta: rodadas prontas viram entregues, todas são pagas com a forma escolhida
-- (o financeiro registra cada rodada pela regra que já existe). Comanda vazia é cancelada.
create or replace function public.close_table(p_session uuid, p_payment_method text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.table_sessions; v_total numeric; v_rounds int;
begin
  v := private.lock_table_session(p_session, 'tables.manage');
  if v.status <> 'open' then raise exception 'Esta comanda já foi fechada' using errcode = '22023'; end if;
  perform 1 from public.orders where tenant_id = v.tenant_id and table_session_id = v.id for update;
  select count(*), coalesce(sum(total), 0) into v_rounds, v_total
    from public.orders where tenant_id = v.tenant_id and table_session_id = v.id and status <> 'cancelled';

  if v_rounds = 0 then
    update public.table_sessions set status = 'cancelled', closed_by = auth.uid(), closed_at = now(), total = 0
     where id = v.id;
    return jsonb_build_object('status', 'cancelled', 'total', 0, 'rounds', 0);
  end if;

  if p_payment_method is null or p_payment_method <> all (
       select unnest(payment_methods) from public.tenant_settings where tenant_id = v.tenant_id) then
    raise exception 'Forma de pagamento não aceita' using errcode = '22023';
  end if;
  if exists (select 1 from public.orders where tenant_id = v.tenant_id and table_session_id = v.id
                and status in ('pending','confirmed','preparing')) then
    raise exception 'Há rodadas ainda em preparo nesta mesa' using errcode = '22023';
  end if;

  perform set_config('ordena.status_note', 'Conta da mesa fechada', true);
  update public.orders set status = 'delivered'
   where tenant_id = v.tenant_id and table_session_id = v.id and status = 'ready';
  update public.orders set payment_method = p_payment_method, payment_status = 'paid'
   where tenant_id = v.tenant_id and table_session_id = v.id and status <> 'cancelled' and payment_status = 'unpaid';
  update public.table_sessions
     set status = 'closed', closed_by = auth.uid(), closed_at = now(), payment_method = p_payment_method, total = v_total
   where id = v.id;
  return jsonb_build_object('status', 'closed', 'total', v_total, 'rounds', v_rounds);
end $$;

revoke all on function public.table_board(uuid), public.table_session_detail(uuid), public.open_table(uuid, uuid, int),
  public.add_table_round(uuid, jsonb, text), public.transfer_table(uuid, uuid), public.close_table(uuid, text)
  from public, anon;
grant execute on function public.table_board(uuid), public.table_session_detail(uuid), public.open_table(uuid, uuid, int),
  public.add_table_round(uuid, jsonb, text), public.transfer_table(uuid, uuid), public.close_table(uuid, text)
  to authenticated, service_role;

-- 7. Cozinha: mostra a mesa da rodada (chave nova; nada removido) -------------------------
do $$
declare d text; n text;
begin
  d := pg_get_functiondef('public.kitchen_queue(uuid)'::regprocedure);
  n := replace(d, $r$'customer_first_name', split_part(o.customer_name, ' ', 1),$r$,
    $r$'customer_first_name', split_part(o.customer_name, ' ', 1),
             'table_label', (select dt.label from public.table_sessions ts join public.dining_tables dt on dt.id = ts.table_id
                              where ts.id = o.table_session_id),$r$);
  if n = d then raise exception 'kitchen_queue: trecho esperado não encontrado'; end if;
  execute n;
end $$;
