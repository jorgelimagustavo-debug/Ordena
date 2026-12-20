-- =============================================================================
-- ORDENA 0046: Comandas fase 4 (cozinha e impressão)
--   * "Entregue ao cliente" por rodada na linha do tempo (evento round_served, com quem e quando),
--     gravado por gatilho quando a equipe marca uma rodada de comanda como entregue (serve_table_round
--     ou fila de pedidos). A regra de status NÃO muda: continua pronta -> entregue.
--   * Impressão incremental para a cozinha: tabela nova table_round_prints (uma linha por rodada já
--     enviada à impressora) e kitchen_print_rounds, que devolve só as rodadas ainda não impressas
--     (ou as escolhidas, como reimpressão) e registra quem imprimiu (evento kitchen_printed).
--   * round_service_state: situação de impressão e entrega de cada rodada (leitura).
-- Aditiva: nenhuma tabela, coluna, política ou função existente é removida ou alterada, exceto o
-- check de tipos de evento, que só ganha 'round_served' e 'kitchen_printed'. Sem extensões novas.
-- Rodadas lançadas antes desta migração não entram como "novas" (já seguiram para a cozinha).
-- =============================================================================

-- 1. Tipos de evento da linha do tempo ------------------------------------------------------------
alter table public.table_session_events drop constraint table_session_events_kind_check;
alter table public.table_session_events add constraint table_session_events_kind_check
  check (kind in ('opened', 'round_added', 'transferred', 'bill_requested', 'bill_request_cancelled',
                  'responsible_changed', 'info_updated', 'closed', 'cancelled',
                  'payment_added', 'payment_refunded', 'discount_set', 'service_fee_set', 'force_closed',
                  'items_moved_out', 'items_moved_in', 'item_corrected', 'item_removed', 'round_cancelled',
                  'round_served', 'kitchen_printed'));

-- 2. Rodadas já impressas para a cozinha -----------------------------------------------------------
create table public.table_round_prints (
  id          bigint generated always as identity primary key,
  tenant_id   uuid not null references public.tenants(id) on delete cascade,
  order_id    uuid not null,
  kind        text not null default 'printed' check (kind in ('printed', 'moved')),
  printed_by  uuid references auth.users(id),
  printed_at  timestamptz not null default now(),
  unique (order_id),
  foreign key (tenant_id, order_id) references public.orders(tenant_id, id) on delete cascade
);
create index table_round_prints_tenant_idx on public.table_round_prints(tenant_id, order_id);
create index table_round_prints_printed_by_idx on public.table_round_prints(printed_by);
comment on table public.table_round_prints is
  'Rodadas de comanda já enviadas à impressora da cozinha (primeira impressão). printed = impressa; moved = parte de rodada já impressa que mudou de comanda. ORDENA Comandas fase 4.';

alter table public.table_round_prints enable row level security;
create policy table_round_prints_select on public.table_round_prints for select to authenticated
  using (private.has_permission(tenant_id, 'tables.view'));
-- linhas só nascem pelas funções abaixo (sem INSERT/UPDATE/DELETE direto)
revoke all on public.table_round_prints from public, anon, authenticated;
grant select on public.table_round_prints to authenticated;
grant all on public.table_round_prints to service_role;

-- Início da impressão incremental: rodadas anteriores a este momento não contam como "novas".
do $do$
begin
  execute format($f$create or replace function private.kitchen_print_since()
    returns timestamptz language sql immutable set search_path = '' as $b$ select %L::timestamptz $b$$f$, now());
end $do$;
revoke all on function private.kitchen_print_since() from public, anon, authenticated;

-- 3. Auxiliares (uso interno) ----------------------------------------------------------------------

-- Número da rodada dentro da comanda (1, 2, 3...), na mesma ordem da tela (hora de lançamento).
create or replace function private.round_seq(p_tenant uuid, p_session uuid, p_order uuid)
returns int language sql stable security definer set search_path = '' as $$
  select count(*)::int from public.orders o, public.orders me
   where me.id = p_order and o.tenant_id = p_tenant and o.table_session_id = p_session
     and (o.created_at, o.id) <= (me.created_at, me.id)
$$;
revoke all on function private.round_seq(uuid, uuid, uuid) from public, anon, authenticated;

-- Nome de quem é da equipe (apelido na loja ou nome do perfil). Nunca telefone nem e-mail.
create or replace function private.staff_name(p_tenant uuid, p_user uuid)
returns text language sql stable security definer set search_path = '' as $$
  select coalesce(nullif(trim(tu.display_name), ''), p.full_name)
    from public.tenant_users tu left join public.profiles p on p.id = tu.user_id
   where tu.tenant_id = p_tenant and tu.user_id = p_user
   limit 1
$$;
revoke all on function private.staff_name(uuid, uuid) from public, anon, authenticated;

-- 4. Gatilhos ---------------------------------------------------------------------------------------

-- Rodada entregue ao cliente: registra na linha do tempo quem marcou e quando. A entrega automática
-- do fechamento da conta (rodadas prontas viram entregues) não gera um evento por rodada: o evento
-- "closed" já conta isso, e a linha do tempo das comandas antigas continua igual.
create or replace function private.table_round_served_log()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(current_setting('ordena.status_note', true), '') = 'Conta da mesa fechada' then
    return new;
  end if;
  insert into public.table_session_events(tenant_id, session_id, kind, actor_id, data)
  values (new.tenant_id, new.table_session_id, 'round_served', auth.uid(),
          jsonb_strip_nulls(jsonb_build_object('order_id', new.id, 'number', new.number,
            'round', private.round_seq(new.tenant_id, new.table_session_id, new.id),
            'note', nullif(current_setting('ordena.status_note', true), ''))));
  return new;
end $$;
revoke all on function private.table_round_served_log() from public, anon, authenticated;
create trigger orders_table_round_served after update of status on public.orders
  for each row when (new.table_session_id is not null and new.status = 'delivered' and old.status is distinct from 'delivered')
  execute function private.table_round_served_log();

-- Parte de rodada movida para outra comanda (move_table_items, 0045) nasce como pedido novo com a
-- nota "Itens transferidos de ... (rodada #N)". Se a rodada de origem já foi impressa, a parte movida
-- também conta como impressa (a cozinha já recebeu esses itens); se não, sai na próxima impressão.
create or replace function private.table_round_moved_print()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_src bigint;
begin
  if coalesce(current_setting('ordena.round_moved', true), '') = '1' then
    v_src := nullif(substring(new.notes from '\(rodada #([0-9]+)\)$'), '')::bigint;
    if v_src is not null and exists (
         select 1 from public.table_round_prints p join public.orders o on o.id = p.order_id
          where o.tenant_id = new.tenant_id and o.number = v_src) then
      insert into public.table_round_prints(tenant_id, order_id, kind, printed_by)
      values (new.tenant_id, new.id, 'moved', auth.uid()) on conflict (order_id) do nothing;
    end if;
  end if;
  return new;
end $$;
revoke all on function private.table_round_moved_print() from public, anon, authenticated;
create trigger orders_table_round_moved_print after insert on public.orders
  for each row when (new.table_session_id is not null)
  execute function private.table_round_moved_print();

-- 5. Impressão para a cozinha ----------------------------------------------------------------------
-- p_orders nulo: só as rodadas novas (na cozinha e ainda não impressas). Com p_orders: as rodadas
-- escolhidas desta comanda (reimpressão quando já impressas). Devolve só o que vai no papel:
-- comanda/mesa, rodada, responsável, quem lançou e itens. Sem preços, telefone ou dados de contato.
create or replace function public.kitchen_print_rounds(p_session uuid, p_orders uuid[] default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.table_sessions; v_ids uuid[]; v_rounds jsonb; v_reprint boolean;
begin
  v := private.lock_table_session(p_session, 'tables.create');
  if v.status <> 'open' then raise exception 'Esta comanda já foi fechada' using errcode = '22023'; end if;

  if p_orders is null then
    select coalesce(array_agg(o.id order by o.created_at, o.id), '{}') into v_ids
      from public.orders o
     where o.tenant_id = v.tenant_id and o.table_session_id = v.id
       and o.status in ('pending', 'confirmed', 'preparing')
       and o.created_at >= private.kitchen_print_since()
       and not exists (select 1 from public.table_round_prints p where p.order_id = o.id);
  else
    if cardinality(p_orders) = 0 or cardinality(p_orders) > 50 then
      raise exception 'Escolha de 1 a 50 rodadas' using errcode = '22023';
    end if;
    select coalesce(array_agg(o.id order by o.created_at, o.id), '{}') into v_ids
      from public.orders o
     where o.id = any(p_orders) and o.tenant_id = v.tenant_id and o.table_session_id = v.id and o.status <> 'cancelled';
    if cardinality(v_ids) <> (select count(distinct x) from unnest(p_orders) x) then
      raise exception 'Rodada não encontrada nesta comanda' using errcode = 'P0002';
    end if;
  end if;

  if cardinality(v_ids) = 0 then
    return jsonb_build_object('session_id', v.id, 'rounds', '[]'::jsonb);
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'order_id', o.id, 'number', o.number, 'status', o.status, 'created_at', o.created_at,
           'round', private.round_seq(v.tenant_id, v.id, o.id),
           'notes', o.notes,
           'launched_by', private.staff_name(v.tenant_id, o.created_by),
           'reprint', exists (select 1 from public.table_round_prints p where p.order_id = o.id),
           'items', (select coalesce(jsonb_agg(jsonb_build_object('name', oi.name, 'quantity', oi.quantity, 'notes', oi.notes,
                        'addons', (select coalesce(jsonb_agg(jsonb_build_object('id', a->>'id', 'name', a->>'name')), '[]'::jsonb)
                                     from jsonb_array_elements(case when jsonb_typeof(oi.addons) = 'array' then oi.addons else '[]'::jsonb end) a))
                        order by oi.id), '[]'::jsonb)
                       from public.order_items oi where oi.order_id = o.id))
         order by o.created_at, o.id), '[]'::jsonb)
    into v_rounds
    from public.orders o where o.id = any(v_ids);

  v_reprint := exists (select 1 from jsonb_array_elements(v_rounds) r where (r->>'reprint')::boolean);

  insert into public.table_round_prints(tenant_id, order_id, kind, printed_by)
  select v.tenant_id, x, 'printed', auth.uid() from unnest(v_ids) x
  on conflict (order_id) do nothing;

  insert into public.table_session_events(tenant_id, session_id, kind, actor_id, data)
  values (v.tenant_id, v.id, 'kitchen_printed', auth.uid(),
          jsonb_build_object('rounds', (select jsonb_agg((r->>'round')::int) from jsonb_array_elements(v_rounds) r),
                             'orders', to_jsonb(v_ids), 'reprint', v_reprint));

  return jsonb_build_object(
    'session_id', v.id,
    'table', (select jsonb_build_object('label', dt.label, 'kind', dt.kind, 'tab_number', dt.tab_number, 'name', dt.name)
                from public.dining_tables dt where dt.id = v.table_id),
    'customer_first_name', nullif(split_part(trim(coalesce(v.customer_name, '')), ' ', 1), ''),
    'guests', v.guests,
    'responsible', (select coalesce(nullif(trim(tu.display_name), ''), p.full_name)
                      from public.tenant_users tu left join public.profiles p on p.id = tu.user_id where tu.id = v.responsible_id),
    'printed_by', private.staff_name(v.tenant_id, auth.uid()),
    'printed_at', now(),
    'timezone', (select t.timezone from public.tenants t where t.id = v.tenant_id),
    'rounds', v_rounds);
end $$;

-- Situação de cada rodada da comanda: número, impressão (quando e por quem) e entrega ao cliente
-- (lida do histórico de status do pedido, que já guarda quem mudou e quando).
create or replace function public.round_service_state(p_session uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v public.table_sessions;
begin
  select * into v from public.table_sessions where id = p_session;
  if v.id is null or not private.is_tenant_member(v.tenant_id) then
    raise exception 'Comanda não encontrada' using errcode = 'P0002';
  end if;
  perform private.require_can(v.tenant_id, 'tables.view');
  return coalesce((select jsonb_agg(jsonb_build_object(
      'order_id', o.id,
      'round', private.round_seq(v.tenant_id, v.id, o.id),
      'status', o.status,
      'printed_at', p.printed_at,
      'printed_by', private.staff_name(v.tenant_id, p.printed_by),
      'print_kind', p.kind,
      'kitchen_pending', p.id is null and o.status in ('pending', 'confirmed', 'preparing')
                         and o.created_at >= private.kitchen_print_since(),
      'served_at', s.created_at,
      'served_by', private.staff_name(v.tenant_id, s.changed_by),
      'served_note', s.note)
    order by o.created_at, o.id)
    from public.orders o
    left join public.table_round_prints p on p.order_id = o.id
    left join lateral (select h.created_at, h.changed_by, h.note from public.order_status_history h
                        where h.tenant_id = v.tenant_id and h.order_id = o.id and h.to_status = 'delivered'
                        order by h.created_at desc, h.id desc limit 1) s on o.status = 'delivered'
   where o.tenant_id = v.tenant_id and o.table_session_id = v.id), '[]'::jsonb);
end $$;

revoke all on function public.kitchen_print_rounds(uuid, uuid[]), public.round_service_state(uuid) from public, anon;
grant execute on function public.kitchen_print_rounds(uuid, uuid[]), public.round_service_state(uuid) to authenticated, service_role;
