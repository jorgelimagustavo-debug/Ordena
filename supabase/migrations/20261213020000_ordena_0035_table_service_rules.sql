-- =============================================================================
-- ORDENA — Migration 0035: Garçom Mesa, regras da etapa 2
--   1. Rodada de mesa dispensa o pedido mínimo. Vitrine e balcão continuam com a regra intacta:
--      o cálculo passa para private.price_order(..., p_skip_min) — mesma definição atual, com um
--      parâmetro explícito a mais, fechado para clientes — e a assinatura antiga vira só um
--      repasse com p_skip_min = false. Só add_table_round chama com true.
--   2. A vitrine pública (place_order) não aceita mais 'dine_in' (ela só oferece Entrega e Retirada).
--   3. table_menu: o cardápio da mesa, com o mesmo cálculo de preço e disponibilidade da vitrine,
--      para quem lança rodadas (vale também com a loja em preparação ou pausada).
--   4. table_session_detail passa a informar as formas de pagamento aceitas (chave nova).
--   5. table_board mantém no quadro a mesa desativada que ainda tem comanda aberta (até fechar).
-- Patches sobre as definições atuais; falham se o trecho esperado não existir.
-- Nenhuma tabela, coluna, índice ou política de RLS é alterada.
-- =============================================================================

do $$
declare d text; n text;
begin
  d := pg_get_functiondef('private.price_order(uuid, jsonb, text, uuid, text, boolean)'::regprocedure);
  n := replace(d, $r$p_coupon_code text, p_consume_coupon boolean)$r$,
                  $r$p_coupon_code text, p_consume_coupon boolean, p_skip_min boolean)$r$);
  if n = d then raise exception 'price_order: assinatura esperada não encontrada'; end if;
  d := n;
  n := replace(d, $r$  if v_subtotal < v_min then$r$,
    $r$  -- rodada de mesa (add_table_round): sem pedido mínimo; vitrine e balcão seguem a regra
  if p_skip_min then v_min := 0; end if;
  if v_subtotal < v_min then$r$);
  if n = d then raise exception 'price_order: trecho esperado não encontrado'; end if;
  execute n;

  d := pg_get_functiondef('public.place_order(text, text, text, text, text, jsonb, jsonb, uuid, numeric, text, text)'::regprocedure);
  n := replace(d, $r$  if private.is_paused(v_t.id) then$r$,
    $r$  if p_fulfillment is distinct from 'delivery' and p_fulfillment is distinct from 'pickup' then
    raise exception 'Pelo site, a loja recebe pedidos para entrega ou retirada' using errcode = '22023';
  end if;
  if private.is_paused(v_t.id) then$r$);
  if n = d then raise exception 'place_order: trecho esperado não encontrado'; end if;
  execute n;
end $$;

revoke all on function private.price_order(uuid, jsonb, text, uuid, text, boolean, boolean) from public, anon, authenticated;

-- Assinatura antiga: mesmo resultado de antes para vitrine, balcão e cotação (mínimo sempre vale).
create or replace function private.price_order(p_tenant uuid, p_items jsonb, p_fulfillment text,
                                               p_zone uuid, p_coupon_code text, p_consume_coupon boolean)
returns jsonb language sql security definer set search_path = '' as $$
  select private.price_order(p_tenant, p_items, p_fulfillment, p_zone, p_coupon_code, p_consume_coupon, false);
$$;

-- Lançar rodada: igual à 0034, calculando sem pedido mínimo.
create or replace function public.add_table_round(p_session uuid, p_items jsonb, p_notes text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.table_sessions; v_label text; v_quote jsonb; v_order public.orders;
begin
  v := private.lock_table_session(p_session, 'tables.create');
  if v.status <> 'open' then raise exception 'Esta comanda já foi fechada' using errcode = '22023'; end if;
  select label into v_label from public.dining_tables where id = v.table_id;
  v_quote := private.price_order(v.tenant_id, p_items, 'dine_in', null, null, false, true);
  v_order := private.insert_table_order(v, v_label, v_quote, p_notes);
  perform set_config('ordena.status_note', 'Rodada lançada na mesa', true);
  update public.orders set status = 'confirmed' where id = v_order.id;
  return jsonb_build_object('order_id', v_order.id, 'number', v_order.number, 'total', v_order.total);
end $$;

-- Quadro do salão: igual à 0034, e uma mesa desativada com comanda aberta continua no quadro até fechar.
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
     where dt.tenant_id = p_tenant
       and (dt.is_active or exists (select 1 from public.table_sessions ts
                                     where ts.tenant_id = dt.tenant_id and ts.table_id = dt.id and ts.status = 'open'))), '[]'::jsonb);
end $$;

-- Comanda detalhada: igual à 0034, mais as formas de pagamento aceitas pela loja (para fechar a conta).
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
    'payment_methods', (select to_jsonb(ts.payment_methods) from public.tenant_settings ts where ts.tenant_id = v.tenant_id),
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

-- Cardápio para lançar rodadas (mesmo conteúdo e preços da vitrine) + formas de pagamento.
create or replace function public.table_menu(p_tenant uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_can(p_tenant, 'tables.create');
  return private.storefront_payload(p_tenant);
end $$;

revoke all on function public.table_menu(uuid) from public, anon;
grant execute on function public.table_menu(uuid) to authenticated, service_role;
