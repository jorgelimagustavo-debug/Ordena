-- =============================================================================
-- ORDENA — Migration 0036: Despacho de entregas em lote ("saída") + código no talão, etapa 1 (banco)
-- Estritamente aditiva:
--   * 1 tabela nova (delivery_runs) com RLS ligada desde a criação, só leitura direta;
--   * 3 colunas novas e nulas em deliveries (run_id, run_position, checked_at): entregas
--     existentes e a atribuição individual continuam exatamente iguais (run_id nulo);
--   * nenhuma permissão nova: a loja usa deliveries.manage e o entregador deliveries.update_own
--     (recurso delivery_management, já presente em todos os planos) — papéis, planos e a loja
--     morge não mudam;
--   * nenhuma função, tabela, índice ou política existente é alterada. As funções novas
--     reaproveitam assign_delivery e courier_update_delivery, então status do pedido,
--     histórico, acompanhamento público, estoque e financeiro seguem as regras atuais.
-- Regras (decisões aprovadas):
--   * a loja monta e ordena a saída no painel; só entram pedidos de entrega no estado Pronto;
--   * o entregador (com login) confere cada pacote pelo código do talão e confirma a saída;
--   * código do talão = número do pedido + dígito verificador Luhn (ex.: 1234-7);
--   * nada de GPS ou distância: a ordem das paradas é a que a loja definir.
-- =============================================================================

-- 1. Código do talão ---------------------------------------------------------------
-- Dígito verificador Luhn do número do pedido (o mesmo cálculo do site, coberto por testes).
create or replace function private.dispatch_check_digit(p_number bigint)
returns int language sql immutable set search_path = '' as $$
  select ((10 - (sum(case when s.i % 2 = 1 then case when s.d * 2 > 9 then s.d * 2 - 9 else s.d * 2 end else s.d end) % 10)) % 10)::int
    from (select substr(reverse(p_number::text), g, 1)::int as d, g as i
            from generate_series(1, length(p_number::text)) g) s
$$;

create or replace function private.dispatch_code(p_number bigint)
returns text language sql immutable set search_path = '' as $$
  select p_number::text || '-' || private.dispatch_check_digit(p_number)::text
$$;

-- "1234-7", "12347", "#1234-7" ou com espaços -> 1234. Formato ou dígito inválido -> nulo.
create or replace function private.parse_dispatch_code(p_code text)
returns bigint language plpgsql immutable set search_path = '' as $$
declare v text := regexp_replace(coalesce(p_code, ''), '[\s#]', '', 'g'); m text[]; n bigint;
begin
  m := regexp_match(v, '^([0-9]{1,9})-?([0-9])$');
  if m is null then return null; end if;
  n := m[1]::bigint;
  if n < 1 or private.dispatch_check_digit(n) <> m[2]::int then return null; end if;
  return n;
end $$;
revoke all on function private.dispatch_check_digit(bigint), private.dispatch_code(bigint), private.parse_dispatch_code(text)
  from public, anon, authenticated;

-- 2. Saídas --------------------------------------------------------------------------
create table public.delivery_runs (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references public.tenants(id) on delete cascade,
  courier_id     uuid not null,
  status         text not null default 'open' check (status in ('open','dispatched','closed','cancelled')),
  created_by     uuid references auth.users(id),
  created_at     timestamptz not null default now(),
  dispatched_at  timestamptz,
  closed_at      timestamptz,
  unique (tenant_id, id),
  foreign key (tenant_id, courier_id) references public.couriers(tenant_id, id)
);
-- por entregador: no máximo uma saída em montagem e uma na rua
create unique index delivery_runs_one_open_uq on public.delivery_runs(tenant_id, courier_id) where status = 'open';
create unique index delivery_runs_one_out_uq on public.delivery_runs(tenant_id, courier_id) where status = 'dispatched';
create index delivery_runs_tenant_idx on public.delivery_runs(tenant_id, status, created_at desc);
create index delivery_runs_created_by_ix on public.delivery_runs(created_by);
comment on table public.delivery_runs is 'Saída de entregas em lote: a loja agrupa e ordena pedidos prontos para um entregador.';

create trigger delivery_runs_tenant_immutable before update on public.delivery_runs
  for each row execute function private.prevent_tenant_change();

-- 3. Parada = entrega normal ligada à saída -----------------------------------------------
alter table public.deliveries add column if not exists run_id uuid;
alter table public.deliveries add column if not exists run_position smallint check (run_position between 1 and 99);
alter table public.deliveries add column if not exists checked_at timestamptz;
alter table public.deliveries add constraint deliveries_run_fk
  foreign key (tenant_id, run_id) references public.delivery_runs(tenant_id, id) on delete set null (run_id);
create index deliveries_run_idx on public.deliveries(tenant_id, run_id, run_position) where run_id is not null;
comment on column public.deliveries.run_id is 'Saída em lote desta entrega. Nulo = entrega individual (fluxo de sempre).';
comment on column public.deliveries.run_position is 'Ordem da parada na saída, definida pela loja (sem GPS).';
comment on column public.deliveries.checked_at is 'Quando o entregador conferiu o pacote pelo código do talão.';

-- 4. RLS (só leitura; tudo muda pelas funções) -------------------------------------------------
alter table public.delivery_runs enable row level security;
create policy delivery_runs_select on public.delivery_runs for select to authenticated
  using (private.can_perm(tenant_id, 'deliveries.view')
         or exists (select 1 from public.couriers c
                     where c.id = delivery_runs.courier_id and c.tenant_id = delivery_runs.tenant_id
                       and c.tenant_user_id = private.member_id(delivery_runs.tenant_id)));
revoke all on public.delivery_runs from public, anon, authenticated;
grant select on public.delivery_runs to authenticated;
grant all on public.delivery_runs to service_role;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.delivery_runs;
  end if;
end $$;

-- 5. Coerência da saída quando a entrega muda pelo fluxo individual ------------------------------
-- Parada de saída em montagem não sai pelo "Peguei o pedido" avulso: só pela confirmação da saída.
-- Reatribuir pelo seletor de sempre (outro entregador, ou "Não entregue" reatribuído depois da
-- saída) tira a entrega da saída: ela volta a ser individual, sem mexer em nada mais.
create or replace function private.deliveries_run_detach()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_run public.delivery_runs;
begin
  -- parada de saída em montagem só sai pela confirmação da saída (depois da conferência dos pacotes)
  if old.run_id is not null and new.run_id is not distinct from old.run_id and old.status = 'assigned'
     and new.status in ('picked_up', 'failed') and new.courier_id = old.courier_id
     and coalesce(current_setting('ordena.run_dispatch', true), '') <> old.run_id::text
     and exists (select 1 from public.delivery_runs r where r.id = old.run_id and r.status = 'open') then
    raise exception 'Esta entrega faz parte de uma saída: confira os pacotes e confirme a saída' using errcode = '22023';
  end if;
  if old.run_id is not null and new.run_id is not distinct from old.run_id
     and (new.courier_id <> old.courier_id or (new.status = 'assigned' and old.status <> 'assigned')) then
    select * into v_run from public.delivery_runs where id = old.run_id;
    if v_run.status <> 'open' or v_run.courier_id <> new.courier_id then
      new.run_id := null; new.run_position := null; new.checked_at := null;
    end if;
  end if;
  return new;
end $$;
create trigger deliveries_run_detach before update on public.deliveries
  for each row execute function private.deliveries_run_detach();

-- Saída na rua se encerra sozinha quando nenhuma parada segue pendente (entregue ou não entregue).
create or replace function private.deliveries_run_close()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_run uuid := coalesce(old.run_id, new.run_id);
begin
  if v_run is not null and exists (select 1 from public.delivery_runs where id = v_run and status = 'dispatched')
     and not exists (select 1 from public.deliveries where run_id = v_run and status in ('assigned','picked_up')) then
    update public.delivery_runs set status = 'closed', closed_at = now() where id = v_run;
  end if;
  return null;
end $$;
create trigger deliveries_run_close after update of status, run_id on public.deliveries
  for each row execute function private.deliveries_run_close();
revoke all on function private.deliveries_run_detach(), private.deliveries_run_close() from public, anon, authenticated;

-- 6. Funções internas ---------------------------------------------------------------------------
-- Saída com trava, validando loja e permissão. Sem acesso = "não encontrada".
create or replace function private.lock_delivery_run(p_run uuid, p_permission text)
returns public.delivery_runs language plpgsql security definer set search_path = '' as $$
declare v public.delivery_runs;
begin
  select * into v from public.delivery_runs where id = p_run for update;
  if v.id is null or not private.is_tenant_member(v.tenant_id) then
    raise exception 'Saída não encontrada' using errcode = 'P0002';
  end if;
  perform private.require_can(v.tenant_id, p_permission);
  return v;
end $$;

-- Coloca um pedido Pronto na saída (mesma regra de assign_delivery) na posição indicada.
create or replace function private.run_put_order(p_run public.delivery_runs, p_order uuid, p_position int)
returns void language plpgsql security definer set search_path = '' as $$
declare v_o public.orders; v_d public.deliveries;
begin
  select * into v_o from public.orders where id = p_order and tenant_id = p_run.tenant_id for update;
  if v_o.id is null then raise exception 'Pedido não encontrado' using errcode = 'P0002'; end if;
  if v_o.fulfillment <> 'delivery' then
    raise exception 'Pedido #% não é para entrega', v_o.number using errcode = '22023';
  end if;
  if v_o.status <> 'ready' then
    raise exception 'Pedido #% ainda não está pronto: só pedidos prontos entram na saída', v_o.number using errcode = '22023';
  end if;
  select * into v_d from public.deliveries where tenant_id = v_o.tenant_id and order_id = v_o.id for update;
  if v_d.id is not null and v_d.status = 'picked_up' then
    raise exception 'Pedido #% já saiu para entrega', v_o.number using errcode = '22023';
  end if;
  if v_d.id is not null and v_d.run_id is not null and v_d.run_id <> p_run.id and v_d.status = 'assigned'
     and exists (select 1 from public.delivery_runs r where r.id = v_d.run_id and r.status = 'open') then
    raise exception 'Pedido #% já está em outra saída', v_o.number using errcode = '22023';
  end if;
  perform public.assign_delivery(v_o.id, p_run.courier_id, null);
  update public.deliveries set run_id = p_run.id, run_position = p_position, checked_at = null
   where tenant_id = v_o.tenant_id and order_id = v_o.id;
end $$;

-- Paradas da saída, em ordem (para o painel do entregador e para respostas das funções).
create or replace function private.run_payload(p_run uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', r.id, 'status', r.status, 'created_at', r.created_at,
           'dispatched_at', r.dispatched_at, 'closed_at', r.closed_at,
           'stops', coalesce((select jsonb_agg(jsonb_build_object(
                'delivery_id', d.id, 'position', d.run_position, 'status', d.status,
                'checked', d.checked_at is not null, 'code', private.dispatch_code(o.number),
                'order', jsonb_build_object('id', o.id, 'number', o.number, 'customer_name', o.customer_name,
                   'customer_phone', o.customer_phone, 'address', o.address, 'total', o.total,
                   'payment_method', o.payment_method, 'payment_status', o.payment_status,
                   'change_for', o.change_for, 'notes', o.notes, 'status', o.status))
              order by d.run_position, o.number)
             from public.deliveries d join public.orders o on o.id = d.order_id
            where d.run_id = r.id), '[]'::jsonb))
    from public.delivery_runs r where r.id = p_run
$$;
revoke all on function private.lock_delivery_run(uuid, text), private.run_put_order(public.delivery_runs, uuid, int),
  private.run_payload(uuid) from public, anon, authenticated;

-- 7. Loja: montar, ajustar e desfazer a saída (deliveries.manage) -------------------------------
create or replace function public.create_delivery_run(p_tenant uuid, p_courier uuid, p_orders uuid[])
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_run public.delivery_runs; v_c public.couriers; v_id uuid; i int := 0;
begin
  if not private.is_tenant_member(p_tenant) then raise exception 'Loja não encontrada' using errcode = 'P0002'; end if;
  perform private.require_can(p_tenant, 'deliveries.manage');
  if coalesce(cardinality(p_orders), 0) = 0 then raise exception 'Escolha os pedidos da saída' using errcode = '22023'; end if;
  if cardinality(p_orders) > 20 then raise exception 'Uma saída tem no máximo 20 paradas' using errcode = '22023'; end if;
  if (select count(distinct x) from unnest(p_orders) x) <> cardinality(p_orders) or array_position(p_orders, null) is not null then
    raise exception 'Pedido repetido na saída' using errcode = '22023';
  end if;
  select * into v_c from public.couriers where id = p_courier and tenant_id = p_tenant;
  if v_c.id is null or not v_c.is_active then raise exception 'Entregador inválido' using errcode = '22023'; end if;
  if v_c.tenant_user_id is null or not exists (select 1 from public.tenant_users tu where tu.id = v_c.tenant_user_id and tu.status = 'active') then
    raise exception 'A saída em lote precisa de entregador com login no ORDENA para conferir os pacotes. Atribua um a um.' using errcode = '22023';
  end if;
  if exists (select 1 from public.delivery_runs where tenant_id = p_tenant and courier_id = p_courier and status = 'open') then
    raise exception '% já tem uma saída em montagem', v_c.name using errcode = '22023';
  end if;
  insert into public.delivery_runs(tenant_id, courier_id, created_by) values (p_tenant, p_courier, auth.uid()) returning * into v_run;
  foreach v_id in array p_orders loop
    i := i + 1;
    perform private.run_put_order(v_run, v_id, i);
  end loop;
  return v_run.id;
end $$;

create or replace function public.delivery_run_add(p_run uuid, p_order uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_run public.delivery_runs; v_n int;
begin
  v_run := private.lock_delivery_run(p_run, 'deliveries.manage');
  if v_run.status <> 'open' then raise exception 'A saída já foi confirmada' using errcode = '22023'; end if;
  if exists (select 1 from public.deliveries where run_id = p_run and order_id = p_order) then return private.run_payload(p_run); end if;
  select count(*) into v_n from public.deliveries where run_id = p_run;
  if v_n >= 20 then raise exception 'Uma saída tem no máximo 20 paradas' using errcode = '22023'; end if;
  perform private.run_put_order(v_run, p_order,
    coalesce((select max(run_position) from public.deliveries where run_id = p_run), 0) + 1);
  return private.run_payload(p_run);
end $$;

-- Tirar da saída: o pedido volta para "Prontos para sair", sem entregador. Saída vazia é desfeita.
create or replace function public.delivery_run_remove(p_run uuid, p_order uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_run public.delivery_runs; i int := 0; v record;
begin
  v_run := private.lock_delivery_run(p_run, 'deliveries.manage');
  if v_run.status <> 'open' then raise exception 'A saída já foi confirmada' using errcode = '22023'; end if;
  delete from public.deliveries where run_id = p_run and order_id = p_order and status = 'assigned';
  if not found then raise exception 'Pedido não está nesta saída' using errcode = 'P0002'; end if;
  for v in select id from public.deliveries where run_id = p_run order by run_position loop
    i := i + 1; update public.deliveries set run_position = i where id = v.id;
  end loop;
  if i = 0 then update public.delivery_runs set status = 'cancelled', closed_at = now() where id = p_run; end if;
  return private.run_payload(p_run);
end $$;

create or replace function public.delivery_run_reorder(p_run uuid, p_orders uuid[])
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_run public.delivery_runs; i int := 0; v_id uuid;
begin
  v_run := private.lock_delivery_run(p_run, 'deliveries.manage');
  if v_run.status <> 'open' then raise exception 'A saída já foi confirmada' using errcode = '22023'; end if;
  if coalesce(cardinality(p_orders), 0) <> (select count(*) from public.deliveries where run_id = p_run)
     or (select count(distinct x) from unnest(p_orders) x) <> cardinality(p_orders)
     or exists (select 1 from unnest(p_orders) x where not exists (select 1 from public.deliveries d where d.run_id = p_run and d.order_id = x)) then
    raise exception 'A nova ordem precisa ter exatamente os pedidos da saída' using errcode = '22023';
  end if;
  foreach v_id in array p_orders loop
    i := i + 1; update public.deliveries set run_position = i where run_id = p_run and order_id = v_id;
  end loop;
  return private.run_payload(p_run);
end $$;

create or replace function public.cancel_delivery_run(p_run uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_run public.delivery_runs;
begin
  v_run := private.lock_delivery_run(p_run, 'deliveries.manage');
  if v_run.status <> 'open' then raise exception 'A saída já foi confirmada' using errcode = '22023'; end if;
  delete from public.deliveries where run_id = p_run and status = 'assigned';
  update public.delivery_runs set status = 'cancelled', closed_at = now() where id = p_run;
end $$;

-- 8. Entregador: ver a saída, conferir pacotes e confirmar a saída (deliveries.update_own) ---------
create or replace function public.courier_my_runs(p_tenant uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_member uuid := private.member_id(p_tenant);
begin
  if v_member is null then raise exception 'Loja não encontrada' using errcode = 'P0002'; end if;
  perform private.require_can(p_tenant, 'deliveries.update_own');
  return coalesce((select jsonb_agg(private.run_payload(r.id) order by r.status = 'dispatched' desc, r.created_at)
                     from public.delivery_runs r join public.couriers c on c.id = r.courier_id
                    where r.tenant_id = p_tenant and c.tenant_user_id = v_member and r.status in ('open','dispatched')), '[]'::jsonb);
end $$;

-- Conferência pelo código do talão: só responde sobre pacotes da saída em montagem do próprio entregador.
create or replace function public.courier_check_code(p_tenant uuid, p_code text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_member uuid := private.member_id(p_tenant); v_number bigint; v_d public.deliveries; v_run uuid;
begin
  if v_member is null then raise exception 'Loja não encontrada' using errcode = 'P0002'; end if;
  perform private.require_can(p_tenant, 'deliveries.update_own');
  v_number := private.parse_dispatch_code(p_code);
  if v_number is null then raise exception 'Código inválido: confira os números do talão' using errcode = '22023'; end if;
  select d.* into v_d
    from public.deliveries d
    join public.orders o on o.id = d.order_id
    join public.delivery_runs r on r.id = d.run_id and r.status = 'open'
    join public.couriers c on c.id = r.courier_id and c.tenant_user_id = v_member
   where d.tenant_id = p_tenant and o.number = v_number and d.status = 'assigned'
   for update of d;
  if v_d.id is null then raise exception 'Este pacote não está na sua saída' using errcode = 'P0002'; end if;
  update public.deliveries set checked_at = coalesce(checked_at, now()) where id = v_d.id;
  v_run := v_d.run_id;
  return jsonb_build_object('number', v_number, 'position', v_d.run_position,
    'checked', (select count(*) from public.deliveries where run_id = v_run and checked_at is not null),
    'total', (select count(*) from public.deliveries where run_id = v_run));
end $$;

-- Confirmar a saída: tudo ou nada. Cada parada passa pelo mesmo "Peguei o pedido" de sempre.
create or replace function public.dispatch_delivery_run(p_run uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_run public.delivery_runs; v record; v_bad text;
begin
  v_run := private.lock_delivery_run(p_run, 'deliveries.update_own');
  if not exists (select 1 from public.couriers c where c.id = v_run.courier_id and c.tenant_user_id = private.member_id(v_run.tenant_id)) then
    raise exception 'Saída não encontrada' using errcode = 'P0002';
  end if;
  if v_run.status <> 'open' then raise exception 'Esta saída já foi confirmada' using errcode = '22023'; end if;
  if not exists (select 1 from public.deliveries where run_id = p_run) then raise exception 'A saída está vazia' using errcode = '22023'; end if;
  if exists (select 1 from public.delivery_runs where tenant_id = v_run.tenant_id and courier_id = v_run.courier_id and status = 'dispatched') then
    raise exception 'Conclua a saída em andamento antes de sair de novo' using errcode = '22023';
  end if;
  select string_agg('#' || o.number, ', ' order by d.run_position) into v_bad
    from public.deliveries d join public.orders o on o.id = d.order_id
   where d.run_id = p_run and d.checked_at is null;
  if v_bad is not null then raise exception 'Confira todos os pacotes antes de sair. Faltam: %', v_bad using errcode = '22023'; end if;
  select string_agg('#' || o.number, ', ' order by d.run_position) into v_bad
    from public.deliveries d join public.orders o on o.id = d.order_id
   where d.run_id = p_run and (o.status <> 'ready' or d.status <> 'assigned' or d.courier_id <> v_run.courier_id);
  if v_bad is not null then raise exception 'Estes pedidos mudaram e não podem sair agora: %. Fale com a loja.', v_bad using errcode = '22023'; end if;

  perform set_config('ordena.run_dispatch', p_run::text, true);
  for v in select id from public.deliveries where run_id = p_run order by run_position for update loop
    perform public.courier_update_delivery(v.id, 'picked_up', null);
  end loop;
  perform set_config('ordena.run_dispatch', '', true);
  update public.delivery_runs set status = 'dispatched', dispatched_at = now() where id = p_run;
  return private.run_payload(p_run);
end $$;

-- 9. Acesso às funções -------------------------------------------------------------------------
revoke all on function public.create_delivery_run(uuid, uuid, uuid[]), public.delivery_run_add(uuid, uuid),
  public.delivery_run_remove(uuid, uuid), public.delivery_run_reorder(uuid, uuid[]), public.cancel_delivery_run(uuid),
  public.courier_my_runs(uuid), public.courier_check_code(uuid, text), public.dispatch_delivery_run(uuid)
  from public, anon;
grant execute on function public.create_delivery_run(uuid, uuid, uuid[]), public.delivery_run_add(uuid, uuid),
  public.delivery_run_remove(uuid, uuid), public.delivery_run_reorder(uuid, uuid[]), public.cancel_delivery_run(uuid),
  public.courier_my_runs(uuid), public.courier_check_code(uuid, text), public.dispatch_delivery_run(uuid)
  to authenticated, service_role;
