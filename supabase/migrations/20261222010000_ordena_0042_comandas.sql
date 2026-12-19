-- =============================================================================
-- ORDENA — Migration 0042: ORDENA Comandas, fase 1 (comandas, mesas, setores e papel Garçom)
-- Estritamente aditiva, sobre o Garçom Mesa (0034/0035):
--   * dining_tables ganha o tipo (mesa ou comanda numerada), nome, capacidade, setor e status
--     manual (livre, reservada, aguardando limpeza). Mesas existentes viram kind = 'table', sem
--     mudar o rótulo nem o histórico;
--   * table_sessions ganha cliente (nome, telefone e o vínculo com um cliente JÁ cadastrado no CRM,
--     sem criar cadastro), responsável (membro da equipe), observações e o pedido de conta;
--   * tabelas novas: dining_sectors (setores do salão) e table_session_events (histórico da
--     comanda, gravado por gatilhos: abrir, rodada, troca de mesa, pedir a conta, fechar...);
--   * novo papel de ACESSO "Garçom" (base_role 'waiter'): só mesas e comandas, sem financeiro,
--     clientes, relatórios ou configurações. Lojas novas recebem o papel; lojas existentes
--     recebem o papel sem membros, EXCETO a loja morge e as lojas de teste (is_test);
--   * funções novas: open_tab, open_service, request_bill, set_table_status, update_session_info,
--     set_session_responsible, serve_table_round, delete_dining_table, service_staff, service_history;
--   * table_board e table_session_detail são substituídas mantendo todas as chaves antigas;
--   * open_table, add_table_round, transfer_table e close_table não mudam (cozinha por rodada,
--     financeiro por rodada paga, como hoje).
-- Nenhuma tabela, coluna, índice ou política existente é removida. Disponível em todos os planos
-- pelo recurso order_management (já ligado em BASIC, PRO e MASTER).
-- =============================================================================

-- 1. Setores ------------------------------------------------------------------------------------
create table public.dining_sectors (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants(id) on delete cascade,
  name        text not null check (length(trim(name)) between 1 and 40),
  sort_order  int not null default 0,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now(),
  unique (tenant_id, id)
);
create unique index dining_sectors_name_uq on public.dining_sectors(tenant_id, lower(trim(name)));
comment on table public.dining_sectors is 'Setores do salão (Salão, Varanda, Área externa...). ORDENA Comandas.';
create trigger dining_sectors_tenant_immutable before update on public.dining_sectors
  for each row execute function private.prevent_tenant_change();
create trigger audit_dining_sectors after insert or update or delete on public.dining_sectors
  for each row execute function private.audit_row();

-- 2. Mesas e comandas numeradas -----------------------------------------------------------------
alter table public.dining_tables
  add column if not exists kind text not null default 'table' check (kind in ('table', 'tab')),
  add column if not exists tab_number int check (tab_number between 1 and 9999),
  add column if not exists name text check (name is null or length(trim(name)) between 1 and 60),
  add column if not exists capacity int check (capacity is null or capacity between 1 and 99),
  add column if not exists sector_id uuid,
  add column if not exists manual_status text not null default 'available'
    check (manual_status in ('available', 'reserved', 'cleaning'));
alter table public.dining_tables add constraint dining_tables_kind_number_ck
  check ((kind = 'tab') = (tab_number is not null));
alter table public.dining_tables add constraint dining_tables_sector_fk
  foreign key (tenant_id, sector_id) references public.dining_sectors(tenant_id, id) on delete set null (sector_id);
create unique index dining_tables_tab_number_uq on public.dining_tables(tenant_id, tab_number) where kind = 'tab';
comment on column public.dining_tables.kind is 'table = mesa do salão; tab = comanda numerada (cartão físico reutilizável).';
comment on column public.dining_tables.manual_status is 'Status marcado pela equipe quando a mesa está sem comanda: livre, reservada ou aguardando limpeza.';

-- tipo e número da comanda não mudam depois de criados (o histórico aponta para eles)
create or replace function private.dining_tables_kind_immutable()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.kind is distinct from old.kind or new.tab_number is distinct from old.tab_number then
    raise exception 'O tipo e o número da comanda não podem ser alterados' using errcode = '22023';
  end if;
  return new;
end $$;
create trigger dining_tables_kind_immutable before update on public.dining_tables
  for each row execute function private.dining_tables_kind_immutable();

-- 3. Comanda: cliente, responsável e pedido de conta ---------------------------------------------
alter table public.table_sessions
  add column if not exists customer_name text check (customer_name is null or length(trim(customer_name)) between 1 and 120),
  add column if not exists customer_phone text check (customer_phone is null or customer_phone ~ '^[0-9]{10,15}$'),
  add column if not exists customer_id uuid,
  add column if not exists responsible_id uuid,
  add column if not exists notes text check (notes is null or length(notes) <= 500),
  add column if not exists payment_requested_at timestamptz,
  add column if not exists payment_requested_by uuid references auth.users(id);
alter table public.table_sessions add constraint table_sessions_customer_fk
  foreign key (tenant_id, customer_id) references public.customers(tenant_id, id) on delete set null (customer_id);
alter table public.table_sessions add constraint table_sessions_responsible_fk
  foreign key (tenant_id, responsible_id) references public.tenant_users(tenant_id, id) on delete set null (responsible_id);
create index table_sessions_history_idx on public.table_sessions(tenant_id, opened_at desc);

-- 4. Histórico da comanda (somente leitura para a equipe; gravado por gatilhos) -----------------
create table public.table_session_events (
  id          bigint generated always as identity primary key,
  tenant_id   uuid not null references public.tenants(id) on delete cascade,
  session_id  uuid not null,
  kind        text not null check (kind in ('opened', 'round_added', 'transferred', 'bill_requested', 'bill_request_cancelled',
                                            'responsible_changed', 'info_updated', 'closed', 'cancelled')),
  actor_id    uuid references auth.users(id),
  data        jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now(),
  foreign key (tenant_id, session_id) references public.table_sessions(tenant_id, id) on delete cascade
);
create index table_session_events_session_idx on public.table_session_events(tenant_id, session_id, id);
comment on table public.table_session_events is 'Linha do tempo de cada comanda (ORDENA Comandas). Sem telefone nem dados sensíveis.';

create or replace function private.table_session_log()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_label text;
begin
  if tg_op = 'INSERT' then
    select label into v_label from public.dining_tables where id = new.table_id;
    insert into public.table_session_events(tenant_id, session_id, kind, actor_id, data)
    values (new.tenant_id, new.id, 'opened', auth.uid(), jsonb_strip_nulls(jsonb_build_object('label', v_label, 'guests', new.guests)));
    return new;
  end if;
  if new.table_id is distinct from old.table_id then
    insert into public.table_session_events(tenant_id, session_id, kind, actor_id, data)
    values (new.tenant_id, new.id, 'transferred', auth.uid(), jsonb_build_object(
      'from', (select label from public.dining_tables where id = old.table_id),
      'to', (select label from public.dining_tables where id = new.table_id)));
  end if;
  if new.payment_requested_at is distinct from old.payment_requested_at and new.status = 'open' then
    insert into public.table_session_events(tenant_id, session_id, kind, actor_id)
    values (new.tenant_id, new.id, case when new.payment_requested_at is null then 'bill_request_cancelled' else 'bill_requested' end, auth.uid());
  end if;
  if new.responsible_id is distinct from old.responsible_id then
    insert into public.table_session_events(tenant_id, session_id, kind, actor_id, data)
    values (new.tenant_id, new.id, 'responsible_changed', auth.uid(), jsonb_build_object(
      'to', (select coalesce(tu.display_name, p.full_name) from public.tenant_users tu
               left join public.profiles p on p.id = tu.user_id where tu.id = new.responsible_id)));
  end if;
  if (new.customer_name, new.customer_phone, new.guests, new.notes) is distinct from (old.customer_name, old.customer_phone, old.guests, old.notes)
     and new.status = 'open' and old.status = 'open' then
    insert into public.table_session_events(tenant_id, session_id, kind, actor_id)
    values (new.tenant_id, new.id, 'info_updated', auth.uid());
  end if;
  if new.status is distinct from old.status and new.status in ('closed', 'cancelled') then
    insert into public.table_session_events(tenant_id, session_id, kind, actor_id, data)
    values (new.tenant_id, new.id, new.status, auth.uid(), jsonb_strip_nulls(jsonb_build_object(
      'total', new.total, 'payment_method', new.payment_method)));
  end if;
  return new;
end $$;
revoke all on function private.table_session_log() from public, anon, authenticated;
create trigger table_sessions_log after insert or update on public.table_sessions
  for each row execute function private.table_session_log();

create or replace function private.table_round_log()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.table_session_id is not null then
    insert into public.table_session_events(tenant_id, session_id, kind, actor_id, data)
    values (new.tenant_id, new.table_session_id, 'round_added', auth.uid(),
            jsonb_build_object('order_id', new.id, 'number', new.number, 'total', new.total));
  end if;
  return new;
end $$;
revoke all on function private.table_round_log() from public, anon, authenticated;
create trigger orders_table_round_log after insert on public.orders
  for each row when (new.table_session_id is not null) execute function private.table_round_log();

-- 5. RLS -----------------------------------------------------------------------------------------
alter table public.dining_sectors enable row level security;
alter table public.table_session_events enable row level security;

create policy dining_sectors_select on public.dining_sectors for select to authenticated
  using (private.has_permission(tenant_id, 'tables.view'));
create policy dining_sectors_insert on public.dining_sectors for insert to authenticated
  with check (private.can_perm(tenant_id, 'tables.manage'));
create policy dining_sectors_update on public.dining_sectors for update to authenticated
  using (private.can_perm(tenant_id, 'tables.manage')) with check (private.can_perm(tenant_id, 'tables.manage'));
create policy dining_sectors_delete on public.dining_sectors for delete to authenticated
  using (private.can_perm(tenant_id, 'tables.manage'));

create policy table_session_events_select on public.table_session_events for select to authenticated
  using (private.has_permission(tenant_id, 'tables.view'));
-- eventos só nascem dos gatilhos acima (sem INSERT/UPDATE/DELETE direto)

revoke all on public.dining_sectors, public.table_session_events from public, anon, authenticated;
grant select, insert, update, delete on public.dining_sectors to authenticated;
grant select on public.table_session_events to authenticated;
grant all on public.dining_sectors, public.table_session_events to service_role;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.dining_tables;
  end if;
end $$;

-- 6. Papel de acesso "Garçom" ---------------------------------------------------------------------
-- Diferente do CARGO "Garçom" do Contas a pagar (payroll_payees.job_title), que só descreve a quem
-- a loja paga: este é um papel de ACESSO ao painel, com permissões só de mesas e comandas.
alter table public.roles drop constraint roles_base_role_check;
alter table public.roles add constraint roles_base_role_check
  check (base_role in ('owner', 'manager', 'attendant', 'kitchen', 'courier', 'waiter', 'custom'));
alter table public.role_templates drop constraint role_templates_base_role_check;
alter table public.role_templates add constraint role_templates_base_role_check
  check (base_role in ('manager', 'attendant', 'kitchen', 'courier', 'waiter'));

insert into public.role_templates(base_role, permission_key) values
  ('waiter', 'tables.view'), ('waiter', 'tables.create')
on conflict do nothing;

-- Lojas novas: o papel Garçom entra junto com os demais papéis padrão.
do $$
declare d text; n text;
begin
  d := pg_get_functiondef('private.provision_tenant(text, text, uuid, text, text, boolean)'::regprocedure);
  n := replace(d, $r$('courier','Entregador','Somente as próprias entregas')) as t(k, n, d)$r$,
    $r$('courier','Entregador','Somente as próprias entregas'),
      ('waiter','Garçom','Mesas e comandas do salão')) as t(k, n, d)$r$);
  if n = d then raise exception 'provision_tenant: trecho esperado não encontrado'; end if;
  execute n;
end $$;

-- Lojas existentes: só inclusões (papel sem membros). Morge e lojas de teste ficam de fora.
insert into public.roles(tenant_id, key, name, description, base_role, is_system)
select t.id, 'waiter', 'Garçom', 'Mesas e comandas do salão', 'waiter', true
  from public.tenants t
 where t.id <> '2ea6de69-6406-473a-b9bf-fef3956b01e7' and t.slug <> 'morge' and not t.is_test
on conflict (tenant_id, key) do nothing;

insert into public.role_permissions(role_id, tenant_id, permission_key)
select r.id, r.tenant_id, rt.permission_key
  from public.roles r
  join public.tenants t on t.id = r.tenant_id
  join public.role_templates rt on rt.base_role = 'waiter'
 where r.key = 'waiter' and r.base_role = 'waiter' and r.is_system
   and t.id <> '2ea6de69-6406-473a-b9bf-fef3956b01e7' and t.slug <> 'morge' and not t.is_test
on conflict do nothing;

-- 7. Funções auxiliares ----------------------------------------------------------------------------

-- Membro ativo da equipe que pode ser responsável (null = não encontrado na loja).
create or replace function private.service_member(p_tenant uuid, p_member uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select tu.id from public.tenant_users tu where tu.id = p_member and tu.tenant_id = p_tenant and tu.status = 'active';
$$;
revoke all on function private.service_member(uuid, uuid) from public, anon, authenticated;

create or replace function private.my_member(p_tenant uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select tu.id from public.tenant_users tu where tu.tenant_id = p_tenant and tu.user_id = auth.uid() and tu.status = 'active';
$$;
revoke all on function private.my_member(uuid) from public, anon, authenticated;

-- Abre a comanda de uma mesa ou cartão já travado. Telefone só é aceito se válido; o cliente é
-- ligado a um cadastro existente da loja pelo telefone, nunca criado aqui.
create or replace function private.open_session(p_t public.dining_tables, p_guests int, p_customer_name text,
                                                p_customer_phone text, p_responsible uuid, p_notes text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_phone text := private.normalize_phone(p_customer_phone); v_resp uuid; v_customer uuid; v_id uuid;
  v_name text := nullif(trim(regexp_replace(coalesce(p_customer_name, ''), '\s+', ' ', 'g')), '');
begin
  if p_guests is not null and (p_guests < 1 or p_guests > 99) then
    raise exception 'Número de pessoas inválido' using errcode = '22023';
  end if;
  if v_name is not null and length(v_name) > 120 then raise exception 'Nome do cliente muito longo' using errcode = '22023'; end if;
  if v_phone is not null and v_phone !~ '^[0-9]{10,15}$' then
    raise exception 'Telefone inválido: informe DDD e número' using errcode = '22023';
  end if;
  if p_notes is not null and length(p_notes) > 500 then raise exception 'Observação muito longa' using errcode = '22023'; end if;
  if p_responsible is null then
    v_resp := private.my_member(p_t.tenant_id);
  else
    v_resp := private.service_member(p_t.tenant_id, p_responsible);
    if v_resp is null then raise exception 'Responsável não encontrado na equipe' using errcode = '22023'; end if;
    if v_resp is distinct from private.my_member(p_t.tenant_id) then
      perform private.require_can(p_t.tenant_id, 'tables.manage');
    end if;
  end if;
  if v_phone is not null then
    select id into v_customer from public.customers where tenant_id = p_t.tenant_id and phone in (v_phone, regexp_replace(v_phone, '^55', '')) order by phone = v_phone desc limit 1;
  end if;
  if exists (select 1 from public.table_sessions where tenant_id = p_t.tenant_id and table_id = p_t.id and status = 'open') then
    raise exception '% já está aberta', p_t.label using errcode = '23505';
  end if;
  insert into public.table_sessions(tenant_id, table_id, guests, opened_by, customer_name, customer_phone, customer_id,
                                    responsible_id, notes)
  values (p_t.tenant_id, p_t.id, p_guests, auth.uid(), v_name, v_phone, v_customer, v_resp, nullif(trim(p_notes), ''))
  returning id into v_id;
  update public.dining_tables set manual_status = 'available' where id = p_t.id and manual_status <> 'available';
  return v_id;
end $$;
revoke all on function private.open_session(public.dining_tables, int, text, text, uuid, text) from public, anon, authenticated;

-- 8. Funções públicas -----------------------------------------------------------------------------

-- Nova comanda numerada. Sem número: reaproveita o menor cartão livre ou cria o próximo.
create or replace function public.open_tab(p_tenant uuid, p_number int default null, p_customer_name text default null,
                                           p_customer_phone text default null, p_guests int default null,
                                           p_responsible uuid default null, p_notes text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_t public.dining_tables; v_n int; v_label text; v_id uuid;
begin
  perform private.require_can(p_tenant, 'tables.create');
  if p_number is not null and (p_number < 1 or p_number > 9999) then
    raise exception 'Número da comanda inválido (1 a 9999)' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('ordena.tabs.' || p_tenant::text, 0));
  v_n := p_number;
  if v_n is null then
    select dt.tab_number into v_n from public.dining_tables dt
     where dt.tenant_id = p_tenant and dt.kind = 'tab' and dt.is_active
       and not exists (select 1 from public.table_sessions ts where ts.tenant_id = dt.tenant_id and ts.table_id = dt.id and ts.status = 'open')
     order by dt.tab_number limit 1;
    if v_n is null then
      select coalesce(max(tab_number), 0) + 1 into v_n from public.dining_tables where tenant_id = p_tenant and kind = 'tab';
      if v_n > 9999 then raise exception 'Limite de comandas atingido' using errcode = '22023'; end if;
    end if;
  end if;
  select * into v_t from public.dining_tables where tenant_id = p_tenant and kind = 'tab' and tab_number = v_n for update;
  if v_t.id is null then
    v_label := 'Comanda ' || lpad(v_n::text, 2, '0');
    if exists (select 1 from public.dining_tables where tenant_id = p_tenant and lower(trim(label)) = lower(v_label)) then
      raise exception 'Já existe uma mesa chamada %', v_label using errcode = '23505';
    end if;
    insert into public.dining_tables(tenant_id, label, kind, tab_number, sort_order)
    values (p_tenant, v_label, 'tab', v_n, v_n) returning * into v_t;
  elsif not v_t.is_active then
    raise exception '% está desativada', v_t.label using errcode = '22023';
  end if;
  v_id := private.open_session(v_t, p_guests, p_customer_name, p_customer_phone, p_responsible, p_notes);
  return jsonb_build_object('session_id', v_id, 'table_id', v_t.id, 'tab_number', v_n, 'label', v_t.label);
end $$;

-- Abrir atendimento numa mesa, com cliente, responsável e observações. Mesa já aberta é recusada.
create or replace function public.open_service(p_tenant uuid, p_table uuid, p_guests int default null,
                                               p_customer_name text default null, p_customer_phone text default null,
                                               p_responsible uuid default null, p_notes text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_t public.dining_tables; v_id uuid;
begin
  perform private.require_can(p_tenant, 'tables.create');
  select * into v_t from public.dining_tables where id = p_table and tenant_id = p_tenant for update;
  if v_t.id is null then raise exception 'Mesa não encontrada' using errcode = 'P0002'; end if;
  if v_t.kind <> 'table' then raise exception 'Use "Comanda" para abrir um cartão numerado' using errcode = '22023'; end if;
  if not v_t.is_active then raise exception 'Mesa desativada' using errcode = '22023'; end if;
  v_id := private.open_session(v_t, p_guests, p_customer_name, p_customer_phone, p_responsible, p_notes);
  return jsonb_build_object('session_id', v_id, 'table_id', v_t.id, 'label', v_t.label);
end $$;

-- Pedir a conta (ou desfazer o pedido). Não fecha nem cobra: só sinaliza para o caixa/gerente.
create or replace function public.request_bill(p_session uuid, p_cancel boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.table_sessions;
begin
  v := private.lock_table_session(p_session, 'tables.create');
  if v.status <> 'open' then raise exception 'Esta comanda já foi fechada' using errcode = '22023'; end if;
  if coalesce(p_cancel, false) then
    update public.table_sessions set payment_requested_at = null, payment_requested_by = null
     where id = v.id and payment_requested_at is not null;
    return jsonb_build_object('session_id', v.id, 'bill_requested', false);
  end if;
  if not exists (select 1 from public.orders where tenant_id = v.tenant_id and table_session_id = v.id and status <> 'cancelled') then
    raise exception 'A comanda ainda não tem pedidos' using errcode = '22023';
  end if;
  update public.table_sessions set payment_requested_at = now(), payment_requested_by = auth.uid()
   where id = v.id and payment_requested_at is null;
  return jsonb_build_object('session_id', v.id, 'bill_requested', true);
end $$;

-- Status manual de uma mesa sem comanda: livre, reservada ou aguardando limpeza.
create or replace function public.set_table_status(p_table uuid, p_status text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_t public.dining_tables;
begin
  select * into v_t from public.dining_tables where id = p_table for update;
  if v_t.id is null or not private.is_tenant_member(v_t.tenant_id) then
    raise exception 'Mesa não encontrada' using errcode = 'P0002';
  end if;
  perform private.require_can(v_t.tenant_id, 'tables.create');
  if p_status is null or p_status not in ('available', 'reserved', 'cleaning') then
    raise exception 'Status inválido' using errcode = '22023';
  end if;
  if v_t.kind <> 'table' then raise exception 'Comandas numeradas não têm status de mesa' using errcode = '22023'; end if;
  if p_status <> 'available' and exists (select 1 from public.table_sessions where tenant_id = v_t.tenant_id and table_id = v_t.id and status = 'open') then
    raise exception '% está ocupada', v_t.label using errcode = '22023';
  end if;
  update public.dining_tables set manual_status = p_status where id = v_t.id;
  return jsonb_build_object('table_id', v_t.id, 'manual_status', p_status);
end $$;

-- Corrigir dados da comanda aberta (pessoas, cliente, observações). Campos nulos ficam como estão;
-- texto vazio apaga o campo.
create or replace function public.update_session_info(p_session uuid, p_guests int default null, p_customer_name text default null,
                                                      p_customer_phone text default null, p_notes text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.table_sessions; v_phone text; v_name text; v_customer uuid;
begin
  v := private.lock_table_session(p_session, 'tables.create');
  if v.status <> 'open' then raise exception 'Esta comanda já foi fechada' using errcode = '22023'; end if;
  if p_guests is not null and (p_guests < 1 or p_guests > 99) then raise exception 'Número de pessoas inválido' using errcode = '22023'; end if;
  if p_customer_name is not null then
    v_name := nullif(trim(regexp_replace(p_customer_name, '\s+', ' ', 'g')), '');
    if length(v_name) > 120 then raise exception 'Nome do cliente muito longo' using errcode = '22023'; end if;
  end if;
  if p_customer_phone is not null then
    v_phone := private.normalize_phone(p_customer_phone);
    if v_phone is not null and v_phone !~ '^[0-9]{10,15}$' then
      raise exception 'Telefone inválido: informe DDD e número' using errcode = '22023';
    end if;
    if v_phone is not null then
      select id into v_customer from public.customers where tenant_id = v.tenant_id and phone in (v_phone, regexp_replace(v_phone, '^55', '')) order by phone = v_phone desc limit 1;
    end if;
  end if;
  if p_notes is not null and length(p_notes) > 500 then raise exception 'Observação muito longa' using errcode = '22023'; end if;
  update public.table_sessions set
    guests = coalesce(p_guests, guests),
    customer_name = case when p_customer_name is null then customer_name else v_name end,
    customer_phone = case when p_customer_phone is null then customer_phone else v_phone end,
    customer_id = case when p_customer_phone is null then customer_id else v_customer end,
    notes = case when p_notes is null then notes else nullif(trim(p_notes), '') end
  where id = v.id;
  return jsonb_build_object('session_id', v.id);
end $$;

-- Trocar o responsável pela comanda (gerente/proprietário).
create or replace function public.set_session_responsible(p_session uuid, p_member uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.table_sessions; v_resp uuid;
begin
  v := private.lock_table_session(p_session, 'tables.manage');
  if v.status <> 'open' then raise exception 'Esta comanda já foi fechada' using errcode = '22023'; end if;
  if p_member is not null then
    v_resp := private.service_member(v.tenant_id, p_member);
    if v_resp is null then raise exception 'Responsável não encontrado na equipe' using errcode = '22023'; end if;
  end if;
  update public.table_sessions set responsible_id = v_resp where id = v.id;
  return jsonb_build_object('session_id', v.id, 'responsible_id', v_resp);
end $$;

-- Marcar como servida uma rodada pronta da comanda (o garçom não precisa de permissão de pedidos).
create or replace function public.serve_table_round(p_order uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_o public.orders; v public.table_sessions;
begin
  select * into v_o from public.orders where id = p_order;
  if v_o.id is null or v_o.table_session_id is null or not private.is_tenant_member(v_o.tenant_id) then
    raise exception 'Rodada não encontrada' using errcode = 'P0002';
  end if;
  v := private.lock_table_session(v_o.table_session_id, 'tables.create');
  if v.status <> 'open' then raise exception 'Esta comanda já foi fechada' using errcode = '22023'; end if;
  select * into v_o from public.orders where id = p_order for update;
  if v_o.status <> 'ready' then raise exception 'Só uma rodada pronta pode ser marcada como servida' using errcode = '22023'; end if;
  perform set_config('ordena.status_note', 'Rodada servida na mesa', true);
  update public.orders set status = 'delivered' where id = v_o.id;
  return jsonb_build_object('order_id', v_o.id, 'status', 'delivered');
end $$;

-- Apagar mesa ou cartão SEM histórico (cadastro errado). Com histórico, desative.
create or replace function public.delete_dining_table(p_table uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_t public.dining_tables;
begin
  select * into v_t from public.dining_tables where id = p_table for update;
  if v_t.id is null or not private.is_tenant_member(v_t.tenant_id) then
    raise exception 'Mesa não encontrada' using errcode = 'P0002';
  end if;
  perform private.require_can(v_t.tenant_id, 'tables.manage');
  if exists (select 1 from public.table_sessions where tenant_id = v_t.tenant_id and table_id = v_t.id) then
    raise exception '% já tem histórico de atendimento: desative em vez de apagar', v_t.label using errcode = '22023';
  end if;
  delete from public.dining_tables where id = v_t.id;
  return jsonb_build_object('deleted', v_t.id);
end $$;

-- Equipe ativa que pode ser responsável por uma comanda (só nome e função; sem contato).
create or replace function public.service_staff(p_tenant uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_can(p_tenant, 'tables.create');
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', tu.id, 'name', coalesce(nullif(trim(tu.display_name), ''), nullif(trim(p.full_name), ''), 'Sem nome'),
                                        'role', r.name, 'base_role', r.base_role, 'me', tu.user_id = auth.uid())
                     order by (tu.user_id = auth.uid()) desc, coalesce(tu.display_name, p.full_name))
      from public.tenant_users tu
      join public.roles r on r.id = tu.role_id
      left join public.profiles p on p.id = tu.user_id
     where tu.tenant_id = p_tenant and tu.status = 'active' and r.base_role not in ('kitchen', 'courier')), '[]'::jsonb);
end $$;

-- Histórico de atendimentos com filtros (período no fuso da loja, tipo, situação, responsável, busca).
create or replace function public.service_history(p_tenant uuid, p_from date default null, p_to date default null,
                                                  p_kind text default null, p_status text default null,
                                                  p_responsible uuid default null, p_search text default null,
                                                  p_limit int default 100)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_tz text; v_search text := nullif(lower(trim(p_search)), '');
begin
  perform private.require_can(p_tenant, 'tables.view');
  if p_kind is not null and p_kind not in ('table', 'tab') then raise exception 'Tipo inválido' using errcode = '22023'; end if;
  if p_status is not null and p_status not in ('open', 'closed', 'cancelled') then raise exception 'Situação inválida' using errcode = '22023'; end if;
  if p_from is not null and p_to is not null and p_to < p_from then raise exception 'Período inválido' using errcode = '22023'; end if;
  select coalesce(timezone, 'America/Sao_Paulo') into v_tz from public.tenants where id = p_tenant;
  return coalesce((
    select jsonb_agg(x.j order by x.opened_at desc) from (
      select ts.opened_at, jsonb_build_object(
               'id', ts.id, 'status', ts.status, 'label', dt.label, 'kind', dt.kind, 'tab_number', dt.tab_number,
               'customer_name', ts.customer_name, 'guests', ts.guests,
               'responsible', (select coalesce(nullif(trim(tu.display_name), ''), p.full_name) from public.tenant_users tu
                                 left join public.profiles p on p.id = tu.user_id where tu.id = ts.responsible_id),
               'opened_at', ts.opened_at, 'closed_at', ts.closed_at, 'payment_method', ts.payment_method,
               'rounds', (select count(*) from public.orders o where o.tenant_id = ts.tenant_id and o.table_session_id = ts.id and o.status <> 'cancelled'),
               'total', coalesce(ts.total, (select sum(o.total) from public.orders o
                                             where o.tenant_id = ts.tenant_id and o.table_session_id = ts.id and o.status <> 'cancelled'), 0)) j
        from public.table_sessions ts
        join public.dining_tables dt on dt.id = ts.table_id
       where ts.tenant_id = p_tenant
         and (p_from is null or (ts.opened_at at time zone v_tz)::date >= p_from)
         and (p_to is null or (ts.opened_at at time zone v_tz)::date <= p_to)
         and (p_kind is null or dt.kind = p_kind)
         and (p_status is null or ts.status = p_status)
         and (p_responsible is null or ts.responsible_id = p_responsible)
         and (v_search is null or lower(dt.label) like '%' || v_search || '%' or lower(coalesce(ts.customer_name, '')) like '%' || v_search || '%'
              or dt.tab_number::text = v_search)
       order by ts.opened_at desc
       limit least(greatest(coalesce(p_limit, 100), 1), 500)) x), '[]'::jsonb);
end $$;

-- Quadro do atendimento: mesas (ativas ou com comanda aberta) e comandas numeradas abertas.
-- Mesmas chaves de antes + tipo, nome, capacidade, setor, status manual, cliente e responsável.
create or replace function public.table_board(p_tenant uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_can(p_tenant, 'tables.view');
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', dt.id, 'label', dt.label, 'sort_order', dt.sort_order,
             'kind', dt.kind, 'tab_number', dt.tab_number, 'name', dt.name, 'capacity', dt.capacity,
             'sector_id', dt.sector_id, 'sector_name', (select s.name from public.dining_sectors s where s.id = dt.sector_id),
             'manual_status', dt.manual_status, 'is_active', dt.is_active,
             'session', (select jsonb_build_object(
                  'id', ts.id, 'opened_at', ts.opened_at, 'guests', ts.guests,
                  'rounds', count(o.id) filter (where o.status <> 'cancelled'),
                  'total', coalesce(sum(o.total) filter (where o.status <> 'cancelled'), 0),
                  'pending', count(o.id) filter (where o.status in ('pending','confirmed','preparing')),
                  'ready', count(o.id) filter (where o.status = 'ready'),
                  'last_round_at', max(o.created_at),
                  'customer_name', ts.customer_name, 'notes', ts.notes,
                  'responsible_id', ts.responsible_id,
                  'responsible_name', (select coalesce(nullif(trim(tu.display_name), ''), p.full_name) from public.tenant_users tu
                                         left join public.profiles p on p.id = tu.user_id where tu.id = ts.responsible_id),
                  'payment_requested_at', ts.payment_requested_at)
                from public.table_sessions ts
                left join public.orders o on o.tenant_id = ts.tenant_id and o.table_session_id = ts.id
               where ts.tenant_id = dt.tenant_id and ts.table_id = dt.id and ts.status = 'open'
               group by ts.id))
           order by dt.kind desc, dt.sort_order, dt.label)
      from public.dining_tables dt
     where dt.tenant_id = p_tenant
       and ((dt.kind = 'table' and dt.is_active)
            or exists (select 1 from public.table_sessions ts
                        where ts.tenant_id = dt.tenant_id and ts.table_id = dt.id and ts.status = 'open'))), '[]'::jsonb);
end $$;

-- Comanda detalhada: mesmas chaves de antes + cliente, responsável, observações, pedido de conta e
-- linha do tempo. O telefone do cliente só aparece para quem pode ver clientes.
create or replace function public.table_session_detail(p_session uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v public.table_sessions; v_phone boolean;
begin
  select * into v from public.table_sessions where id = p_session;
  if v.id is null or not private.is_tenant_member(v.tenant_id) then
    raise exception 'Comanda não encontrada' using errcode = 'P0002';
  end if;
  perform private.require_can(v.tenant_id, 'tables.view');
  v_phone := private.can_perm(v.tenant_id, 'customers.view');
  return jsonb_build_object(
    'id', v.id, 'status', v.status, 'guests', v.guests, 'opened_at', v.opened_at, 'closed_at', v.closed_at,
    'payment_method', v.payment_method,
    'payment_methods', (select to_jsonb(ts.payment_methods) from public.tenant_settings ts where ts.tenant_id = v.tenant_id),
    'table', (select jsonb_build_object('id', dt.id, 'label', dt.label, 'kind', dt.kind, 'tab_number', dt.tab_number, 'name', dt.name)
                from public.dining_tables dt where dt.id = v.table_id),
    'customer_name', v.customer_name,
    'customer_phone', case when v_phone then v.customer_phone end,
    'customer_linked', v.customer_id is not null,
    'notes', v.notes,
    'responsible', (select jsonb_build_object('id', tu.id, 'name', coalesce(nullif(trim(tu.display_name), ''), p.full_name))
                      from public.tenant_users tu left join public.profiles p on p.id = tu.user_id where tu.id = v.responsible_id),
    'payment_requested_at', v.payment_requested_at,
    'total', coalesce((select sum(o.total) from public.orders o
                        where o.tenant_id = v.tenant_id and o.table_session_id = v.id and o.status <> 'cancelled'), 0),
    'rounds', coalesce((select jsonb_agg(jsonb_build_object(
                 'id', o.id, 'number', o.number, 'status', o.status, 'total', o.total, 'notes', o.notes,
                 'created_at', o.created_at, 'payment_status', o.payment_status,
                 'items', (select jsonb_agg(jsonb_build_object('name', oi.name, 'quantity', oi.quantity,
                              'addons', oi.addons, 'notes', oi.notes, 'total', oi.total) order by oi.id)
                             from public.order_items oi where oi.order_id = o.id))
               order by o.created_at)
             from public.orders o where o.tenant_id = v.tenant_id and o.table_session_id = v.id), '[]'::jsonb),
    'events', coalesce((select jsonb_agg(jsonb_build_object('kind', e.kind, 'at', e.created_at, 'data', e.data,
                 'by', (select coalesce(nullif(trim(tu.display_name), ''), p.full_name) from public.tenant_users tu
                          left join public.profiles p on p.id = tu.user_id where tu.tenant_id = e.tenant_id and tu.user_id = e.actor_id))
               order by e.id)
             from public.table_session_events e where e.tenant_id = v.tenant_id and e.session_id = v.id), '[]'::jsonb));
end $$;

revoke all on function public.open_tab(uuid, int, text, text, int, uuid, text), public.open_service(uuid, uuid, int, text, text, uuid, text),
  public.request_bill(uuid, boolean), public.set_table_status(uuid, text), public.update_session_info(uuid, int, text, text, text),
  public.set_session_responsible(uuid, uuid), public.serve_table_round(uuid), public.delete_dining_table(uuid),
  public.service_staff(uuid), public.service_history(uuid, date, date, text, text, uuid, text, int)
  from public, anon;
grant execute on function public.open_tab(uuid, int, text, text, int, uuid, text), public.open_service(uuid, uuid, int, text, text, uuid, text),
  public.request_bill(uuid, boolean), public.set_table_status(uuid, text), public.update_session_info(uuid, int, text, text, text),
  public.set_session_responsible(uuid, uuid), public.serve_table_round(uuid), public.delete_dining_table(uuid),
  public.service_staff(uuid), public.service_history(uuid, date, date, text, text, uuid, text, int)
  to authenticated, service_role;
