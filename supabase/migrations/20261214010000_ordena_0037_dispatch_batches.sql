-- =============================================================================
-- ORDENA — Migration 0037: Despacho em Lote, etapa 3 (banco)
-- Decisões aprovadas (12/12/2026):
--   1. manter delivery_runs/deliveries; acrescentar código público LOTE-XXXX, dispatched_by,
--      updated_at, motivo de ocorrência e a tabela delivery_run_events (RLS só leitura);
--   2. despacho pela loja (com a conferência concluída) ou pelo entregador, sempre registrando quem despachou;
--   3. ocorrências (cliente ausente, endereço incorreto, recusada, problema na entrega), estado
--      "parcialmente concluído" até tudo ter desfecho e ações de resolução (voltar para a loja,
--      nova tentativa, cancelar);
--   4. sem PIN; 5. sem leitor embutido (QR pela câmera do celular, como hoje);
--   6. capacidade configurável por loja, com padrão igual às regras atuais (20 paradas; pode montar
--      a próxima saída com outra na rua);
--   7. Central de Despacho como página própria (etapa 4, só site).
-- Aditiva:
--   * tabelas novas delivery_run_events e delivery_dispatch_settings, com RLS desde a criação e só leitura direta;
--   * colunas novas e nulas (ou com padrão) em delivery_runs e deliveries;
--   * delivery_runs.status ganha 'partial' (as linhas existentes continuam válidas);
--   * gatilho novo em orders (só depois de mudança de status para cancelado/entregue, só olha saídas);
--   * funções da 0036 (deste mesmo recurso) atualizadas com as mesmas assinaturas e respostas
--     compatíveis (só chaves novas no JSON); nenhuma função, política ou gatilho anterior à 0036 muda;
--   * nenhuma permissão, papel, plano ou recurso novo; nenhum dado de loja muda.
-- Erros "não encontrado" das funções novas usam PT404 (HTTP 404 pela API) em vez de P0002 (HTTP 500).
-- =============================================================================

-- 1. Saídas: código público, quem despachou, updated_at, estado parcial ------------------------
alter table public.delivery_runs add column if not exists seq integer;
alter table public.delivery_runs add column if not exists code text
  generated always as ('LOTE-' || case when seq < 10000 then lpad(seq::text, 4, '0') else seq::text end) stored;
alter table public.delivery_runs add column if not exists dispatched_by uuid references auth.users(id);
alter table public.delivery_runs add column if not exists dispatch_channel text check (dispatch_channel in ('courier', 'store'));
alter table public.delivery_runs add column if not exists updated_at timestamptz not null default now();

-- saídas já existentes recebem o número na ordem em que foram criadas, por loja
update public.delivery_runs r set seq = x.n
  from (select id, row_number() over (partition by tenant_id order by created_at, id) n from public.delivery_runs) x
 where x.id = r.id and r.seq is null;
alter table public.delivery_runs alter column seq set not null;
alter table public.delivery_runs add constraint delivery_runs_seq_uq unique (tenant_id, seq);
create index if not exists delivery_runs_dispatched_by_ix on public.delivery_runs(dispatched_by);

alter table public.delivery_runs drop constraint if exists delivery_runs_status_check;
alter table public.delivery_runs add constraint delivery_runs_status_check
  check (status in ('open', 'dispatched', 'partial', 'closed', 'cancelled'));

comment on column public.delivery_runs.seq is 'Número da saída na loja (LOTE-0001…). Só identificação: o acesso usa o id e as permissões.';
comment on column public.delivery_runs.code is 'Código público da saída na loja, ex.: LOTE-0001.';
comment on column public.delivery_runs.dispatched_by is 'Quem confirmou a saída (funcionário da loja ou o entregador).';
comment on column public.delivery_runs.dispatch_channel is 'Quem despachou: store (loja, com a conferência concluída) ou courier (entregador).';
comment on column public.delivery_runs.status is 'open (em montagem), dispatched (na rua), partial (parcialmente concluída: paradas não entregues sem resolução), closed (concluída), cancelled.';

-- número sequencial por loja, gerado no banco (com trava para não repetir)
create or replace function private.delivery_runs_seq()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('ordena.delivery_run_seq:' || new.tenant_id::text, 0));
  new.seq := coalesce((select max(seq) from public.delivery_runs where tenant_id = new.tenant_id), 0) + 1;
  return new;
end $$;
create trigger delivery_runs_seq before insert on public.delivery_runs
  for each row execute function private.delivery_runs_seq();
create trigger delivery_runs_touch before update on public.delivery_runs
  for each row execute function private.touch_updated_at();

-- 2. Paradas: motivo da ocorrência ------------------------------------------------------------
alter table public.deliveries add column if not exists occurrence text
  check (occurrence in ('customer_absent', 'wrong_address', 'refused', 'delivery_problem'));
alter table public.deliveries add column if not exists occurrence_at timestamptz;
comment on column public.deliveries.occurrence is 'Motivo do "não entregue": customer_absent, wrong_address, refused, delivery_problem. Nulo = sem motivo informado.';

-- 3. Eventos da saída (trilha de auditoria; só leitura) ----------------------------------------
create table public.delivery_run_events (
  id          bigint generated always as identity primary key,
  tenant_id   uuid not null references public.tenants(id) on delete cascade,
  run_id      uuid not null,
  order_id    uuid,
  actor_id    uuid references auth.users(id) on delete set null,
  event_type  text not null check (event_type in (
                'created', 'stop_added', 'stop_removed', 'reordered', 'courier_changed', 'stop_checked',
                'dispatched', 'stop_delivered', 'stop_failed', 'stop_cancelled', 'stop_detached',
                'stop_retry', 'stop_returned', 'order_closed', 'partial', 'closed', 'cancelled', 'notice_opened')),
  metadata    jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now(),
  foreign key (tenant_id, run_id) references public.delivery_runs(tenant_id, id) on delete cascade,
  foreign key (tenant_id, order_id) references public.orders(tenant_id, id) on delete set null (order_id)
);
create index delivery_run_events_run_ix on public.delivery_run_events(tenant_id, run_id, id);
create index delivery_run_events_tenant_ix on public.delivery_run_events(tenant_id, created_at desc);
create index delivery_run_events_order_ix on public.delivery_run_events(tenant_id, order_id) where order_id is not null;
create index delivery_run_events_actor_ix on public.delivery_run_events(actor_id);
comment on table public.delivery_run_events is 'Histórico da saída em lote (quem fez o quê e quando). Escrito só pelas funções do banco.';

alter table public.delivery_run_events enable row level security;
create policy delivery_run_events_select on public.delivery_run_events for select to authenticated
  using (private.can_perm(tenant_id, 'deliveries.view')
         or exists (select 1 from public.delivery_runs r join public.couriers c on c.id = r.courier_id and c.tenant_id = r.tenant_id
                     where r.id = delivery_run_events.run_id and r.tenant_id = delivery_run_events.tenant_id
                       and c.tenant_user_id = private.member_id(delivery_run_events.tenant_id)));
revoke all on public.delivery_run_events from public, anon, authenticated;
grant select on public.delivery_run_events to authenticated;
grant all on public.delivery_run_events to service_role;

create or replace function private.run_event(p_tenant uuid, p_run uuid, p_order uuid, p_type text, p_meta jsonb default '{}'::jsonb)
returns void language sql security definer set search_path = '' as $$
  insert into public.delivery_run_events(tenant_id, run_id, order_id, actor_id, event_type, metadata)
  values (p_tenant, p_run, p_order, auth.uid(), p_type, coalesce(p_meta, '{}'::jsonb));
$$;

-- 4. Capacidade por loja ---------------------------------------------------------------------------
create table public.delivery_dispatch_settings (
  tenant_id             uuid primary key references public.tenants(id) on delete cascade,
  max_stops             smallint not null default 20 check (max_stops between 1 and 50),
  allow_next_while_out  boolean not null default true,
  updated_at            timestamptz not null default now(),
  updated_by            uuid references auth.users(id) on delete set null
);
create index delivery_dispatch_settings_updated_by_ix on public.delivery_dispatch_settings(updated_by);
comment on table public.delivery_dispatch_settings is 'Capacidade das saídas em lote por loja. Sem linha = padrão (20 paradas; pode montar a próxima com outra na rua).';
create trigger delivery_dispatch_settings_tenant_immutable before update on public.delivery_dispatch_settings
  for each row execute function private.prevent_tenant_change();
alter table public.delivery_dispatch_settings enable row level security;
create policy delivery_dispatch_settings_select on public.delivery_dispatch_settings for select to authenticated
  using (private.is_tenant_member(tenant_id));
revoke all on public.delivery_dispatch_settings from public, anon, authenticated;
grant select on public.delivery_dispatch_settings to authenticated;
grant all on public.delivery_dispatch_settings to service_role;

create or replace function private.dispatch_max_stops(p_tenant uuid)
returns int language sql stable security definer set search_path = '' as $$
  select coalesce((select max_stops from public.delivery_dispatch_settings where tenant_id = p_tenant), 20)::int
$$;
create or replace function private.dispatch_allow_next(p_tenant uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select allow_next_while_out from public.delivery_dispatch_settings where tenant_id = p_tenant), true)
$$;

create or replace function public.get_dispatch_settings(p_tenant uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_tenant_member(p_tenant) then raise exception 'Loja não encontrada' using errcode = 'PT404'; end if;
  return jsonb_build_object('max_stops', private.dispatch_max_stops(p_tenant),
                            'allow_next_while_out', private.dispatch_allow_next(p_tenant));
end $$;

create or replace function public.set_dispatch_settings(p_tenant uuid, p_max_stops int, p_allow_next_while_out boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_tenant_member(p_tenant) then raise exception 'Loja não encontrada' using errcode = 'PT404'; end if;
  perform private.require_can(p_tenant, 'settings.edit');
  if p_max_stops is null or p_max_stops not between 1 and 50 then
    raise exception 'O máximo de paradas por saída vai de 1 a 50' using errcode = '22023';
  end if;
  if p_allow_next_while_out is null then raise exception 'Informe se a próxima saída pode ser montada com outra na rua' using errcode = '22023'; end if;
  insert into public.delivery_dispatch_settings(tenant_id, max_stops, allow_next_while_out, updated_by)
  values (p_tenant, p_max_stops, p_allow_next_while_out, auth.uid())
  on conflict (tenant_id) do update set max_stops = excluded.max_stops, allow_next_while_out = excluded.allow_next_while_out,
    updated_at = now(), updated_by = excluded.updated_by;
  return public.get_dispatch_settings(p_tenant);
end $$;

-- 5. Estado da saída na rua: concluída, parcialmente concluída ou ainda em andamento ----------------
create or replace function private.run_counts(p_run uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('delivered', count(*) filter (where d.status = 'delivered'),
                            'failed', count(*) filter (where d.status = 'failed'),
                            'cancelled', count(*) filter (where d.status = 'cancelled'))
    from public.deliveries d where d.run_id = p_run
$$;

-- Pendente = parada "não entregue" cujo pedido ainda não foi cancelado nem dado como entregue.
create or replace function private.run_recompute(p_run uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v public.delivery_runs;
begin
  select * into v from public.delivery_runs where id = p_run for update;
  if v.id is null or v.status not in ('dispatched', 'partial') then return; end if;
  if exists (select 1 from public.deliveries where run_id = p_run and status in ('assigned', 'picked_up')) then return; end if;
  if exists (select 1 from public.deliveries d join public.orders o on o.id = d.order_id
              where d.run_id = p_run and d.status = 'failed' and o.status not in ('cancelled', 'delivered')) then
    if v.status <> 'partial' then
      update public.delivery_runs set status = 'partial' where id = p_run;
      perform private.run_event(v.tenant_id, p_run, null, 'partial', private.run_counts(p_run));
    end if;
  else
    update public.delivery_runs set status = 'closed', closed_at = now() where id = p_run;
    perform private.run_event(v.tenant_id, p_run, null, 'closed', private.run_counts(p_run));
  end if;
end $$;

-- substitui o encerramento da 0036: registra o desfecho de cada parada e recalcula o estado da saída
create or replace function private.deliveries_run_close()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.run_id is not null and new.run_id is null then
    perform private.run_event(old.tenant_id, old.run_id, old.order_id, 'stop_detached',
      jsonb_build_object('courier_id', new.courier_id, 'status', new.status));
  elsif new.run_id is not null and new.status is distinct from old.status and new.status in ('delivered', 'failed', 'cancelled') then
    perform private.run_event(new.tenant_id, new.run_id, new.order_id, 'stop_' || new.status,
      jsonb_strip_nulls(jsonb_build_object('occurrence', case when new.status = 'failed' then new.occurrence end)));
  end if;
  if old.run_id is not null then perform private.run_recompute(old.run_id); end if;
  if new.run_id is not null and new.run_id is distinct from old.run_id then perform private.run_recompute(new.run_id); end if;
  return null;
end $$;

-- substitui a 0036 só para permitir a "nova tentativa" sem tirar a parada da saída
create or replace function private.deliveries_run_detach()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_run public.delivery_runs;
begin
  if old.run_id is not null and coalesce(current_setting('ordena.run_keep', true), '') = old.id::text then
    return new;
  end if;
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

-- pedido cancelado ou dado como entregue por fora (tela Pedidos) resolve a parada pendente
create or replace function private.orders_run_recheck()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v record;
begin
  if coalesce(current_setting('ordena.run_resolving', true), '') <> '' then return null; end if;
  for v in select d.run_id from public.deliveries d join public.delivery_runs r on r.id = d.run_id and r.status in ('dispatched', 'partial')
            where d.tenant_id = new.tenant_id and d.order_id = new.id and d.status = 'failed' loop
    perform private.run_event(new.tenant_id, v.run_id, new.id, 'order_closed', jsonb_build_object('status', new.status));
    perform private.run_recompute(v.run_id);
  end loop;
  return null;
end $$;
create trigger orders_run_recheck after update of status on public.orders
  for each row when (new.status in ('cancelled', 'delivered') and old.status is distinct from new.status)
  execute function private.orders_run_recheck();

-- 6. Funções internas ----------------------------------------------------------------------------
create or replace function private.lock_run(p_run uuid, p_permission text)
returns public.delivery_runs language plpgsql security definer set search_path = '' as $$
declare v public.delivery_runs;
begin
  select * into v from public.delivery_runs where id = p_run for update;
  if v.id is null or not private.is_tenant_member(v.tenant_id) then
    raise exception 'Saída não encontrada' using errcode = 'PT404';
  end if;
  perform private.require_can(v.tenant_id, p_permission);
  return v;
end $$;

-- entregador apto a uma saída da loja: ativo, com login ativo, sem outra em montagem e (se a loja não permitir) sem outra na rua
create or replace function private.run_check_courier(p_tenant uuid, p_courier uuid, p_except uuid)
returns public.couriers language plpgsql security definer set search_path = '' as $$
declare v_c public.couriers;
begin
  select * into v_c from public.couriers where id = p_courier and tenant_id = p_tenant;
  if v_c.id is null or not v_c.is_active then raise exception 'Entregador inválido' using errcode = '22023'; end if;
  if v_c.tenant_user_id is null or not exists (select 1 from public.tenant_users tu where tu.id = v_c.tenant_user_id and tu.status = 'active') then
    raise exception 'A saída em lote precisa de entregador com login no ORDENA para conferir os pacotes. Atribua um a um.' using errcode = '22023';
  end if;
  if exists (select 1 from public.delivery_runs where tenant_id = p_tenant and courier_id = p_courier and status = 'open'
               and id is distinct from p_except) then
    raise exception '% já tem uma saída em montagem', v_c.name using errcode = '22023';
  end if;
  if not private.dispatch_allow_next(p_tenant)
     and exists (select 1 from public.delivery_runs where tenant_id = p_tenant and courier_id = p_courier and status = 'dispatched') then
    raise exception '% está com uma saída na rua: pela configuração da loja, a próxima só é montada quando ela terminar', v_c.name using errcode = '22023';
  end if;
  return v_c;
end $$;

create or replace function private.run_payload(p_run uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', r.id, 'code', r.code, 'seq', r.seq, 'status', r.status, 'courier_id', r.courier_id,
           'created_by', r.created_by, 'created_at', r.created_at, 'dispatched_at', r.dispatched_at,
           'dispatched_by', r.dispatched_by, 'dispatch_channel', r.dispatch_channel, 'closed_at', r.closed_at, 'updated_at', r.updated_at,
           'all_checked', exists (select 1 from public.deliveries x where x.run_id = r.id)
                          and not exists (select 1 from public.deliveries x where x.run_id = r.id and x.checked_at is null),
           'stops', coalesce((select jsonb_agg(jsonb_build_object(
                'delivery_id', d.id, 'position', d.run_position, 'status', d.status,
                'checked', d.checked_at is not null, 'code', private.dispatch_code(o.number),
                'occurrence', d.occurrence, 'occurrence_at', d.occurrence_at,
                'order', jsonb_build_object('id', o.id, 'number', o.number, 'customer_name', o.customer_name,
                   'customer_phone', o.customer_phone, 'address', o.address, 'total', o.total,
                   'payment_method', o.payment_method, 'payment_status', o.payment_status,
                   'change_for', o.change_for, 'notes', o.notes, 'status', o.status))
              order by d.run_position, o.number)
             from public.deliveries d join public.orders o on o.id = d.order_id
            where d.run_id = r.id), '[]'::jsonb))
    from public.delivery_runs r where r.id = p_run
$$;

-- Confirmação da saída (tudo ou nada), comum à loja e ao entregador. Cada parada passa pelo
-- mesmo "Peguei o pedido" de sempre (courier_update_delivery), que aceita o entregador da
-- entrega ou quem tem deliveries.manage.
create or replace function private.run_dispatch(p_run public.delivery_runs, p_channel text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v record; v_bad text;
begin
  if p_run.status <> 'open' then raise exception 'Esta saída já foi confirmada' using errcode = '22023'; end if;
  if not exists (select 1 from public.deliveries where run_id = p_run.id) then raise exception 'A saída está vazia' using errcode = '22023'; end if;
  if exists (select 1 from public.delivery_runs where tenant_id = p_run.tenant_id and courier_id = p_run.courier_id and status = 'dispatched') then
    raise exception 'Conclua a saída em andamento antes de sair de novo' using errcode = '22023';
  end if;
  select string_agg('#' || o.number, ', ' order by d.run_position) into v_bad
    from public.deliveries d join public.orders o on o.id = d.order_id
   where d.run_id = p_run.id and d.checked_at is null;
  if v_bad is not null then
    raise exception 'Confira todos os pacotes antes de sair. Faltam: %', v_bad using errcode = '22023';
  end if;
  select string_agg('#' || o.number, ', ' order by d.run_position) into v_bad
    from public.deliveries d join public.orders o on o.id = d.order_id
   where d.run_id = p_run.id and (o.status <> 'ready' or d.status <> 'assigned' or d.courier_id <> p_run.courier_id);
  if v_bad is not null then
    raise exception 'Estes pedidos mudaram e não podem sair agora: %. Fale com a loja.', v_bad using errcode = '22023';
  end if;

  perform set_config('ordena.run_dispatch', p_run.id::text, true);
  for v in select id from public.deliveries where run_id = p_run.id order by run_position for update loop
    perform public.courier_update_delivery(v.id, 'picked_up', null);
  end loop;
  perform set_config('ordena.run_dispatch', '', true);
  update public.delivery_runs set status = 'dispatched', dispatched_at = now(), dispatched_by = auth.uid(), dispatch_channel = p_channel
   where id = p_run.id;
  perform private.run_event(p_run.tenant_id, p_run.id, null, 'dispatched', jsonb_build_object('channel', p_channel,
    'courier_id', p_run.courier_id,
    'stops', (select jsonb_agg(jsonb_build_object('order_id', o.id, 'number', o.number, 'position', d.run_position) order by d.run_position)
                from public.deliveries d join public.orders o on o.id = d.order_id where d.run_id = p_run.id)));
  return private.run_payload(p_run.id);
end $$;

revoke all on function private.delivery_runs_seq(), private.run_event(uuid, uuid, uuid, text, jsonb), private.dispatch_max_stops(uuid),
  private.dispatch_allow_next(uuid), private.run_counts(uuid), private.run_recompute(uuid), private.deliveries_run_close(),
  private.deliveries_run_detach(), private.orders_run_recheck(), private.lock_run(uuid, text),
  private.run_check_courier(uuid, uuid, uuid), private.run_payload(uuid), private.run_dispatch(public.delivery_runs, text)
  from public, anon, authenticated;

-- 7. Loja: montar e ajustar (mesmas assinaturas da 0036, agora com capacidade e histórico) ---------
create or replace function public.create_delivery_run(p_tenant uuid, p_courier uuid, p_orders uuid[])
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_run public.delivery_runs; v_id uuid; i int := 0; v_max int;
begin
  if not private.is_tenant_member(p_tenant) then raise exception 'Loja não encontrada' using errcode = 'P0002'; end if;
  perform private.require_can(p_tenant, 'deliveries.manage');
  v_max := private.dispatch_max_stops(p_tenant);
  if coalesce(cardinality(p_orders), 0) = 0 then raise exception 'Escolha os pedidos da saída' using errcode = '22023'; end if;
  if cardinality(p_orders) > v_max then raise exception 'Uma saída tem no máximo % paradas', v_max using errcode = '22023'; end if;
  if (select count(distinct x) from unnest(p_orders) x) <> cardinality(p_orders) or array_position(p_orders, null) is not null then
    raise exception 'Pedido repetido na saída' using errcode = '22023';
  end if;
  perform private.run_check_courier(p_tenant, p_courier, null);
  insert into public.delivery_runs(tenant_id, courier_id, created_by) values (p_tenant, p_courier, auth.uid()) returning * into v_run;
  foreach v_id in array p_orders loop
    i := i + 1;
    perform private.run_put_order(v_run, v_id, i);
  end loop;
  perform private.run_event(p_tenant, v_run.id, null, 'created', jsonb_build_object('courier_id', p_courier, 'orders', to_jsonb(p_orders)));
  return v_run.id;
end $$;

create or replace function public.delivery_run_add(p_run uuid, p_order uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_run public.delivery_runs; v_n int; v_max int; v_pos int;
begin
  v_run := private.lock_delivery_run(p_run, 'deliveries.manage');
  if v_run.status <> 'open' then raise exception 'A saída já foi confirmada' using errcode = '22023'; end if;
  if exists (select 1 from public.deliveries where run_id = p_run and order_id = p_order) then return private.run_payload(p_run); end if;
  v_max := private.dispatch_max_stops(v_run.tenant_id);
  select count(*) into v_n from public.deliveries where run_id = p_run;
  if v_n >= v_max then raise exception 'Uma saída tem no máximo % paradas', v_max using errcode = '22023'; end if;
  v_pos := coalesce((select max(run_position) from public.deliveries where run_id = p_run), 0) + 1;
  perform private.run_put_order(v_run, p_order, v_pos);
  perform private.run_event(v_run.tenant_id, p_run, p_order, 'stop_added', jsonb_build_object('position', v_pos));
  return private.run_payload(p_run);
end $$;

create or replace function public.delivery_run_remove(p_run uuid, p_order uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_run public.delivery_runs; i int := 0; v record;
begin
  v_run := private.lock_delivery_run(p_run, 'deliveries.manage');
  if v_run.status <> 'open' then raise exception 'A saída já foi confirmada' using errcode = '22023'; end if;
  delete from public.deliveries where run_id = p_run and order_id = p_order and status = 'assigned';
  if not found then raise exception 'Pedido não está nesta saída' using errcode = 'P0002'; end if;
  perform private.run_event(v_run.tenant_id, p_run, p_order, 'stop_removed');
  for v in select id from public.deliveries where run_id = p_run order by run_position loop
    i := i + 1; update public.deliveries set run_position = i where id = v.id;
  end loop;
  if i = 0 then
    update public.delivery_runs set status = 'cancelled', closed_at = now() where id = p_run;
    perform private.run_event(v_run.tenant_id, p_run, null, 'cancelled', jsonb_build_object('reason', 'empty'));
  end if;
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
  perform private.run_event(v_run.tenant_id, p_run, null, 'reordered', jsonb_build_object('orders', to_jsonb(p_orders)));
  return private.run_payload(p_run);
end $$;

create or replace function public.cancel_delivery_run(p_run uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_run public.delivery_runs; v_n int;
begin
  v_run := private.lock_delivery_run(p_run, 'deliveries.manage');
  if v_run.status <> 'open' then raise exception 'A saída já foi confirmada' using errcode = '22023'; end if;
  delete from public.deliveries where run_id = p_run and status = 'assigned';
  get diagnostics v_n = row_count;
  update public.delivery_runs set status = 'cancelled', closed_at = now() where id = p_run;
  perform private.run_event(v_run.tenant_id, p_run, null, 'cancelled', jsonb_build_object('stops', v_n));
end $$;

-- Trocar o entregador antes da saída: a conferência recomeça com o novo entregador.
create or replace function public.delivery_run_set_courier(p_run uuid, p_courier uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_run public.delivery_runs;
begin
  v_run := private.lock_run(p_run, 'deliveries.manage');
  if v_run.status <> 'open' then
    raise exception 'A saída já foi confirmada: a troca de entregador só vale antes da saída' using errcode = '22023';
  end if;
  if p_courier is not distinct from v_run.courier_id then return private.run_payload(p_run); end if;
  perform private.run_check_courier(v_run.tenant_id, p_courier, p_run);
  update public.delivery_runs set courier_id = p_courier where id = p_run;
  update public.deliveries set courier_id = p_courier, checked_at = null, assigned_by = auth.uid(), assigned_at = now()
   where run_id = p_run;
  perform private.run_event(v_run.tenant_id, p_run, null, 'courier_changed', jsonb_build_object('from', v_run.courier_id, 'to', p_courier));
  return private.run_payload(p_run);
end $$;

-- Despachar pela loja: só com todos os pacotes conferidos pelo entregador.
create or replace function public.store_dispatch_run(p_run uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_run public.delivery_runs;
begin
  v_run := private.lock_run(p_run, 'deliveries.manage');
  return private.run_dispatch(v_run, 'store');
end $$;

-- 8. Entregador: conferir e confirmar (mesmas assinaturas e regras da 0036) ----------------------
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
  if v_d.checked_at is null then
    update public.deliveries set checked_at = now() where id = v_d.id;
    perform private.run_event(p_tenant, v_d.run_id, v_d.order_id, 'stop_checked');
  end if;
  v_run := v_d.run_id;
  return jsonb_build_object('number', v_number, 'position', v_d.run_position,
    'checked', (select count(*) from public.deliveries where run_id = v_run and checked_at is not null),
    'total', (select count(*) from public.deliveries where run_id = v_run));
end $$;

create or replace function public.dispatch_delivery_run(p_run uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_run public.delivery_runs;
begin
  v_run := private.lock_delivery_run(p_run, 'deliveries.update_own');
  if not exists (select 1 from public.couriers c where c.id = v_run.courier_id and c.tenant_user_id = private.member_id(v_run.tenant_id)) then
    raise exception 'Saída não encontrada' using errcode = 'P0002';
  end if;
  return private.run_dispatch(v_run, 'courier');
end $$;

-- Ocorrência na parada: "não entregue" com motivo. Mesmo caminho de sempre (courier_update_delivery).
create or replace function public.courier_report_occurrence(p_delivery uuid, p_reason text, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v_d public.deliveries; v_label text;
begin
  v_label := case p_reason when 'customer_absent' then 'Cliente ausente' when 'wrong_address' then 'Endereço incorreto'
                           when 'refused' then 'Recusada pelo cliente' when 'delivery_problem' then 'Problema na entrega' end;
  if v_label is null then raise exception 'Motivo inválido' using errcode = '22023'; end if;
  select * into v_d from public.deliveries where id = p_delivery for update;
  if v_d.id is null or not private.is_tenant_member(v_d.tenant_id) then
    raise exception 'Entrega não encontrada' using errcode = 'PT404';
  end if;
  update public.deliveries set occurrence = p_reason, occurrence_at = now() where id = p_delivery;
  perform public.courier_update_delivery(p_delivery, 'failed',
    v_label || coalesce(': ' || nullif(left(btrim(regexp_replace(p_note, '[[:cntrl:]]', ' ', 'g')), 300), ''), ''));
end $$;

-- 9. Loja: resolver parada não entregue --------------------------------------------------------------
--   retry  -> nova tentativa com o entregador escolhido (padrão: o mesmo), sem sair da saída;
--   return -> volta para a loja: pedido volta a Pronto, sem entregador, e pode entrar em outra saída;
--   cancel -> cancela o pedido (exige orders.cancel, pela regra de sempre).
create or replace function public.resolve_run_stop(p_delivery uuid, p_action text, p_courier uuid default null, p_note text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_d public.deliveries; v_run public.delivery_runs; v_o public.orders; v_c uuid;
begin
  -- mesma ordem de travas do fluxo de sempre: a entrega, depois a saída
  select * into v_d from public.deliveries where id = p_delivery for update;
  if v_d.id is null or not private.is_tenant_member(v_d.tenant_id) then
    raise exception 'Entrega não encontrada' using errcode = 'PT404';
  end if;
  if v_d.run_id is null then raise exception 'Esta entrega não faz parte de uma saída' using errcode = '22023'; end if;
  v_run := private.lock_run(v_d.run_id, 'deliveries.manage');
  if v_run.status not in ('dispatched', 'partial') then raise exception 'Só paradas de saída na rua ou parcialmente concluída' using errcode = '22023'; end if;
  if v_d.status <> 'failed' then raise exception 'Só paradas não entregues precisam de resolução' using errcode = '22023'; end if;
  select * into v_o from public.orders where id = v_d.order_id for update;
  if v_o.status in ('cancelled', 'delivered') then raise exception 'O pedido #% já foi resolvido', v_o.number using errcode = '22023'; end if;

  perform set_config('ordena.run_resolving', '1', true);
  if p_action = 'retry' then
    v_c := coalesce(p_courier, v_d.courier_id);
    if not exists (select 1 from public.couriers where id = v_c and tenant_id = v_d.tenant_id and is_active) then
      raise exception 'Entregador inválido' using errcode = '22023';
    end if;
    perform set_config('ordena.run_keep', v_d.id::text, true);
    update public.deliveries set courier_id = v_c, status = 'assigned', assigned_by = auth.uid(), assigned_at = now(),
           picked_up_at = null, delivered_at = null, occurrence = null, occurrence_at = null
     where id = v_d.id;
    perform set_config('ordena.run_keep', '', true);
    perform private.run_event(v_d.tenant_id, v_run.id, v_d.order_id, 'stop_retry',
      jsonb_strip_nulls(jsonb_build_object('courier_id', v_c, 'previous_occurrence', v_d.occurrence)));
  elsif p_action = 'return' then
    perform private.require_can(v_d.tenant_id, 'orders.edit');
    if v_o.status = 'out_for_delivery' then
      perform set_config('ordena.status_note', 'Voltou para a loja (' || v_run.code || ')', true);
      update public.orders set status = 'ready' where id = v_o.id;
      perform set_config('ordena.status_note', '', true);
    end if;
    delete from public.deliveries where id = v_d.id;
    perform private.run_event(v_d.tenant_id, v_run.id, v_d.order_id, 'stop_returned',
      jsonb_strip_nulls(jsonb_build_object('previous_occurrence', v_d.occurrence)));
    perform private.run_recompute(v_run.id);
  elsif p_action = 'cancel' then
    perform public.update_order_status(v_o.id, 'cancelled',
      coalesce(nullif(left(btrim(regexp_replace(p_note, '[[:cntrl:]]', ' ', 'g')), 300), ''), 'Cancelado após ocorrência na entrega (' || v_run.code || ')'));
    update public.deliveries set status = 'cancelled' where id = v_d.id;
  else
    raise exception 'Ação inválida' using errcode = '22023';
  end if;
  perform set_config('ordena.run_resolving', '', true);
  return private.run_payload(v_run.id);
end $$;

-- 10. Avisos e indicadores ------------------------------------------------------------------------------
-- Registra que a loja abriu o aviso (wa.me) de um pedido da saída. Não envia nada; devolve quantas
-- vezes já foi aberto, para a tela avisar antes de repetir.
create or replace function public.log_run_notice(p_run uuid, p_order uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_run public.delivery_runs;
begin
  select * into v_run from public.delivery_runs where id = p_run;
  if v_run.id is null or not private.is_tenant_member(v_run.tenant_id) then
    raise exception 'Saída não encontrada' using errcode = 'PT404';
  end if;
  perform private.require_can(v_run.tenant_id, 'deliveries.manage');
  if v_run.status not in ('dispatched', 'partial', 'closed') then
    raise exception 'O aviso ao cliente é depois da saída' using errcode = '22023';
  end if;
  if not exists (select 1 from public.deliveries where run_id = p_run and order_id = p_order) then
    raise exception 'Pedido não está nesta saída' using errcode = 'PT404';
  end if;
  perform private.run_event(v_run.tenant_id, p_run, p_order, 'notice_opened', jsonb_build_object('channel', 'whatsapp_link'));
  return (select jsonb_build_object('count', count(*), 'first_at', min(created_at), 'last_at', max(created_at))
            from public.delivery_run_events where run_id = p_run and order_id = p_order and event_type = 'notice_opened');
end $$;

-- Indicadores reais das saídas criadas no período (máx. 366 dias).
create or replace function public.delivery_runs_summary(p_tenant uuid, p_from timestamptz, p_to timestamptz)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_tenant_member(p_tenant) then raise exception 'Loja não encontrada' using errcode = 'PT404'; end if;
  perform private.require_can(p_tenant, 'deliveries.view');
  if p_from is null or p_to is null or p_to <= p_from or p_to - p_from > interval '366 days' then
    raise exception 'Período inválido (até 366 dias)' using errcode = '22023';
  end if;
  return (
    with r as (select * from public.delivery_runs where tenant_id = p_tenant and created_at >= p_from and created_at < p_to and status <> 'cancelled'),
         d as (select e.run_id, jsonb_array_length(e.metadata->'stops') n from public.delivery_run_events e
                 join r on r.id = e.run_id where e.tenant_id = p_tenant and e.event_type = 'dispatched'),
         f as (select distinct e.run_id, e.order_id from public.delivery_run_events e
                 join r on r.id = e.run_id where e.tenant_id = p_tenant and e.event_type = 'stop_failed')
    select jsonb_build_object(
      'runs', (select count(*) from r),
      'dispatched_runs', (select count(*) from d),
      'orders_dispatched', (select coalesce(sum(n), 0) from d),
      'avg_orders_per_run', (select case when count(*) = 0 then 0 else round(avg(n)::numeric, 1) end from d),
      'open', (select count(*) from r where status = 'open'),
      'in_progress', (select count(*) from r where status = 'dispatched'),
      'partial', (select count(*) from r where status = 'partial'),
      'closed', (select count(*) from r where status = 'closed'),
      'stops_with_occurrence', (select count(*) from f)));
end $$;

-- 11. Acesso às funções -----------------------------------------------------------------------------------
revoke all on function public.get_dispatch_settings(uuid), public.set_dispatch_settings(uuid, int, boolean),
  public.delivery_run_set_courier(uuid, uuid), public.store_dispatch_run(uuid),
  public.courier_report_occurrence(uuid, text, text), public.resolve_run_stop(uuid, text, uuid, text),
  public.log_run_notice(uuid, uuid), public.delivery_runs_summary(uuid, timestamptz, timestamptz)
  from public, anon;
grant execute on function public.get_dispatch_settings(uuid), public.set_dispatch_settings(uuid, int, boolean),
  public.delivery_run_set_courier(uuid, uuid), public.store_dispatch_run(uuid),
  public.courier_report_occurrence(uuid, text, text), public.resolve_run_stop(uuid, text, uuid, text),
  public.log_run_notice(uuid, uuid), public.delivery_runs_summary(uuid, timestamptz, timestamptz)
  to authenticated, service_role;
