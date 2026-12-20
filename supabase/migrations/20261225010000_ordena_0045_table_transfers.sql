-- =============================================================================
-- ORDENA — Migration 0045: Transferências e correções das comandas (ORDENA Comandas, fase 3)
-- Aditiva, sobre as comandas (0034, 0035, 0042, 0044):
--   * transfer_session: leva a comanda inteira (rodadas, pagamentos, desconto, histórico) para outra
--     mesa livre ou para uma comanda numerada livre (reaproveita o cartão ou cria o número), com motivo
--     opcional. transfer_table (0034) continua existindo, igual;
--   * move_table_items: move itens (ou parte da quantidade) para outra comanda aberta, para uma mesa
--     (abre a mesa se estiver livre) ou para uma comanda numerada. Rodada levada inteira muda de comanda;
--     parte de uma rodada vira uma rodada nova no destino com o mesmo status na cozinha;
--   * correct_table_item: diminui a quantidade ou remove um item, com motivo obrigatório. Remover o
--     último item de uma rodada cancela a rodada (o estoque volta pela regra que já existe);
--   * tudo só com a comanda aberta e só em rodadas NÃO pagas: nenhuma receita existe para elas, então o
--     Financeiro não muda e nada é duplicado. Item já pago numa divisão por itens não sai da comanda;
--     a conta de origem nunca fica menor que o já pago;
--   * travas: comandas, pedidos e itens com FOR UPDATE (origem e destino em ordem fixa), cartões de
--     comanda com o mesmo advisory lock do open_tab;
--   * linha do tempo: itens transferidos (saída e entrada), item corrigido, item removido e rodada
--     cancelada; a troca de mesa passa a guardar o motivo.
-- Permissão existente: tables.manage (Gerente/Proprietário). O Garçom (tables.view + tables.create) não
-- transfere, não move e não corrige itens. Nenhuma permissão, recurso de plano ou extensão nova.
-- =============================================================================

-- 1. Linha do tempo: novos tipos de evento (os antigos continuam) ---------------------------------
alter table public.table_session_events drop constraint table_session_events_kind_check;
alter table public.table_session_events add constraint table_session_events_kind_check
  check (kind in ('opened', 'round_added', 'transferred', 'bill_requested', 'bill_request_cancelled',
                  'responsible_changed', 'info_updated', 'closed', 'cancelled',
                  'payment_added', 'payment_refunded', 'discount_set', 'service_fee_set', 'force_closed',
                  'items_moved_out', 'items_moved_in', 'item_corrected', 'item_removed', 'round_cancelled'));

-- 2. Gatilhos da linha do tempo -------------------------------------------------------------------
-- Igual à 0042, mais o motivo da troca de mesa (marcado na transação por transfer_session).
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
    values (new.tenant_id, new.id, 'transferred', auth.uid(), jsonb_strip_nulls(jsonb_build_object(
      'from', (select label from public.dining_tables where id = old.table_id),
      'to', (select label from public.dining_tables where id = new.table_id),
      'reason', nullif(current_setting('ordena.event_reason', true), ''))));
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

-- Igual à 0042, mas a rodada criada por uma transferência de itens não aparece como "rodada lançada"
-- (ela já entra na linha do tempo como "itens recebidos").
create or replace function private.table_round_log()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.table_session_id is not null and coalesce(current_setting('ordena.round_moved', true), '') <> '1' then
    insert into public.table_session_events(tenant_id, session_id, kind, actor_id, data)
    values (new.tenant_id, new.table_session_id, 'round_added', auth.uid(),
            jsonb_build_object('order_id', new.id, 'number', new.number, 'total', new.total));
  end if;
  return new;
end $$;

-- 3. Auxiliares (uso interno) -----------------------------------------------------------------------

-- Cartão de comanda pelo número, com o mesmo advisory lock do open_tab: reaproveita o cartão ou cria.
create or replace function private.tab_for_number(p_tenant uuid, p_number int)
returns public.dining_tables language plpgsql security definer set search_path = '' as $$
declare v_t public.dining_tables; v_label text;
begin
  if p_number is null or p_number < 1 or p_number > 9999 then
    raise exception 'Número da comanda inválido (1 a 9999)' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('ordena.tabs.' || p_tenant::text, 0));
  select * into v_t from public.dining_tables where tenant_id = p_tenant and kind = 'tab' and tab_number = p_number for update;
  if v_t.id is null then
    v_label := 'Comanda ' || lpad(p_number::text, 2, '0');
    if exists (select 1 from public.dining_tables where tenant_id = p_tenant and lower(trim(label)) = lower(v_label)) then
      raise exception 'Já existe uma mesa chamada %', v_label using errcode = '23505';
    end if;
    insert into public.dining_tables(tenant_id, label, kind, tab_number, sort_order)
    values (p_tenant, v_label, 'tab', p_number, p_number) returning * into v_t;
  elsif not v_t.is_active then
    raise exception '% está desativada', v_t.label using errcode = '22023';
  end if;
  return v_t;
end $$;
revoke all on function private.tab_for_number(uuid, int) from public, anon, authenticated;

-- Destino escolhido: uma mesa da loja (travada) ou um número de comanda.
create or replace function private.transfer_target(p_tenant uuid, p_table uuid, p_tab_number int)
returns public.dining_tables language plpgsql security definer set search_path = '' as $$
declare v_t public.dining_tables;
begin
  if (p_table is null) = (p_tab_number is null) then
    raise exception 'Escolha uma mesa ou um número de comanda de destino' using errcode = '22023';
  end if;
  if p_tab_number is not null then return private.tab_for_number(p_tenant, p_tab_number); end if;
  select * into v_t from public.dining_tables where id = p_table and tenant_id = p_tenant for update;
  if v_t.id is null then raise exception 'Mesa não encontrada' using errcode = 'P0002'; end if;
  if not v_t.is_active then raise exception '% está desativada', v_t.label using errcode = '22023'; end if;
  return v_t;
end $$;
revoke all on function private.transfer_target(uuid, uuid, int) from public, anon, authenticated;

create or replace function private.reason_or_null(p_reason text, p_required boolean)
returns text language plpgsql immutable set search_path = '' as $$
declare v text := nullif(trim(regexp_replace(coalesce(p_reason, ''), '\s+', ' ', 'g')), '');
begin
  if v is null and p_required then raise exception 'Informe o motivo' using errcode = '22023'; end if;
  if v is not null and (length(v) < 3 or length(v) > 200) then
    raise exception 'O motivo precisa ter de 3 a 200 caracteres' using errcode = '22023';
  end if;
  return v;
end $$;
revoke all on function private.reason_or_null(text, boolean) from public, anon, authenticated;

-- Quantidade do item já paga numa divisão por itens (pagamentos ativos).
create or replace function private.item_paid_quantity(p_item uuid)
returns int language sql stable security definer set search_path = '' as $$
  select coalesce(sum(pi.quantity), 0)::int from public.table_payment_items pi
    join public.table_payments p on p.id = pi.payment_id and p.status = 'paid'
   where pi.order_item_id = p_item;
$$;
revoke all on function private.item_paid_quantity(uuid) from public, anon, authenticated;

-- Recalcula os valores do pedido pelos itens (rodadas de mesa não têm frete nem cupom).
create or replace function private.recalc_order_totals(p_order uuid)
returns void language sql security definer set search_path = '' as $$
  update public.orders o set subtotal = s.v, total = greatest(s.v - o.discount + o.delivery_fee, 0)
    from (select coalesce(sum(oi.total), 0) v from public.order_items oi where oi.order_id = p_order) s
   where o.id = p_order;
$$;
revoke all on function private.recalc_order_totals(uuid) from public, anon, authenticated;

-- A conta da comanda não pode ficar menor do que já foi pago.
create or replace function private.assert_bill_not_overpaid(p_session uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v public.table_sessions; b record;
begin
  select * into v from public.table_sessions where id = p_session;
  select * into b from private.table_bill_numbers(v);
  if b.balance < -0.004 then
    raise exception 'Com essa mudança a conta de % fica menor que o já pago (%). Estorne um pagamento antes.',
      private.table_session_label(v), private.brl(b.paid) using errcode = '22023';
  end if;
end $$;
revoke all on function private.assert_bill_not_overpaid(uuid) from public, anon, authenticated;

-- Ajuste de estoque de uma correção/transferência: só quando o pedido já deu baixa (venda registrada).
-- Usa o motivo 'sale' do próprio pedido, para que o cancelamento posterior devolva só o que sobrou.
create or replace function private.order_stock_shift(p_order public.orders, p_product uuid, p_delta numeric, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_product is null or p_delta = 0 then return; end if;
  if exists (select 1 from public.stock_movements sm where sm.tenant_id = p_order.tenant_id and sm.order_id = p_order.id
                and sm.product_id = p_product and sm.reason = 'sale') then
    insert into public.stock_movements(tenant_id, product_id, qty_delta, reason, order_id, note, created_by)
    values (p_order.tenant_id, p_product, p_delta, 'sale', p_order.id, left(p_note, 200), auth.uid());
  end if;
end $$;
revoke all on function private.order_stock_shift(public.orders, uuid, numeric, text) from public, anon, authenticated;

-- 4. Transferir a comanda inteira ----------------------------------------------------------------
create or replace function public.transfer_session(p_session uuid, p_table uuid default null, p_tab_number int default null,
                                                   p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.table_sessions; v_t public.dining_tables; v_reason text;
begin
  v := private.lock_table_session(p_session, 'tables.manage');
  if v.status <> 'open' then raise exception 'Esta comanda já foi fechada' using errcode = '22023'; end if;
  v_reason := private.reason_or_null(p_reason, false);
  v_t := private.transfer_target(v.tenant_id, p_table, p_tab_number);
  if v_t.id = v.table_id then raise exception 'A comanda já está em %', v_t.label using errcode = '22023'; end if;
  if exists (select 1 from public.table_sessions where tenant_id = v.tenant_id and table_id = v_t.id and status = 'open') then
    raise exception '% já está ocupada. Para juntar, mova os itens.', v_t.label using errcode = '23505';
  end if;
  perform set_config('ordena.event_reason', coalesce(v_reason, ''), true);
  update public.table_sessions set table_id = v_t.id where id = v.id;
  perform set_config('ordena.event_reason', '', true);
  update public.dining_tables set manual_status = 'available' where id = v_t.id and manual_status <> 'available';
  update public.orders set customer_name = left(v_t.label, 120)
   where tenant_id = v.tenant_id and table_session_id = v.id;
  return jsonb_build_object('session_id', v.id, 'table_id', v_t.id, 'label', v_t.label);
end $$;

-- 5. Mover itens para outra comanda ou mesa --------------------------------------------------------
create or replace function public.move_table_items(p_session uuid, p_items jsonb, p_target_session uuid default null,
                                                   p_target_table uuid default null, p_target_tab_number int default null,
                                                   p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.table_sessions; d public.table_sessions; v_t public.dining_tables; v_reason text; v_src_label text; v_dst_label text;
  v_it jsonb; v_oi public.order_items; v_o public.orders; v_q int; v_paid int; v_order uuid; v_new public.orders; v_number bigint;
  v_moved jsonb := '[]'::jsonb; v_whole boolean; v_part numeric;
begin
  if (p_target_session is not null)::int + (p_target_table is not null)::int + (p_target_tab_number is not null)::int <> 1 then
    raise exception 'Escolha um destino: comanda aberta, mesa ou número de comanda' using errcode = '22023';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Escolha os itens que vão mudar de comanda' using errcode = '22023';
  end if;
  if (select count(distinct x->>'id') from jsonb_array_elements(p_items) x) <> jsonb_array_length(p_items) then
    raise exception 'Item repetido na lista' using errcode = '22023';
  end if;
  v_reason := private.reason_or_null(p_reason, false);

  -- travas em ordem fixa quando as duas comandas já existem (evita espera cruzada)
  if p_target_session is not null and p_target_session < p_session then
    perform 1 from public.table_sessions where id = p_target_session for update;
  end if;
  v := private.lock_table_session(p_session, 'tables.manage');
  if v.status <> 'open' then raise exception 'Esta comanda já foi fechada' using errcode = '22023'; end if;

  if p_target_session is not null then
    select * into d from public.table_sessions where id = p_target_session and tenant_id = v.tenant_id for update;
    if d.id is null then raise exception 'Comanda de destino não encontrada' using errcode = 'P0002'; end if;
  else
    v_t := private.transfer_target(v.tenant_id, p_target_table, p_target_tab_number);
    select * into d from public.table_sessions where tenant_id = v.tenant_id and table_id = v_t.id and status = 'open' for update;
    if d.id is null then
      perform private.require_can(v.tenant_id, 'tables.create');
      d.id := private.open_session(v_t, null, null, null, null, null);
      select * into d from public.table_sessions where id = d.id;
    end if;
  end if;
  if d.status <> 'open' then raise exception 'A comanda de destino já foi fechada' using errcode = '22023'; end if;
  if d.id = v.id then raise exception 'Escolha outra comanda de destino' using errcode = '22023'; end if;
  v_src_label := private.table_session_label(v);
  v_dst_label := private.table_session_label(d);

  -- valida e trava cada item (só rodadas não pagas desta comanda; nada já pago por itens)
  create temporary table if not exists pg_temp.ordena_move(order_id uuid, item_id uuid, qty int) on commit drop;
  truncate pg_temp.ordena_move;
  for v_it in select * from jsonb_array_elements(p_items) loop
    begin
      v_order := null;
      select oi.* into v_oi from public.order_items oi where oi.id = (v_it->>'id')::uuid and oi.tenant_id = v.tenant_id;
    exception when invalid_text_representation then
      raise exception 'Item não encontrado nesta comanda' using errcode = 'P0002';
    end;
    if v_oi.id is null then raise exception 'Item não encontrado nesta comanda' using errcode = 'P0002'; end if;
    select * into v_o from public.orders where id = v_oi.order_id and tenant_id = v.tenant_id and table_session_id = v.id for update;
    if v_o.id is null then raise exception 'Item não encontrado nesta comanda' using errcode = 'P0002'; end if;
    if v_o.status = 'cancelled' then raise exception 'A rodada #% foi cancelada', v_o.number using errcode = '22023'; end if;
    if v_o.payment_status <> 'unpaid' then
      raise exception 'A rodada #% já foi paga e não pode mudar de comanda', v_o.number using errcode = '22023';
    end if;
    select * into v_oi from public.order_items where id = v_oi.id for update;
    v_q := coalesce((v_it->>'quantity')::int, v_oi.quantity);
    v_paid := private.item_paid_quantity(v_oi.id);
    if v_q < 1 or v_q > v_oi.quantity - v_paid then
      raise exception '%: quantidade inválida (já paga ou maior que a pedida)', v_oi.name using errcode = '22023';
    end if;
    insert into pg_temp.ordena_move values (v_o.id, v_oi.id, v_q);
    v_moved := v_moved || jsonb_build_object('name', v_oi.name, 'quantity', v_q, 'round', v_o.number);
  end loop;

  perform set_config('ordena.round_moved', '1', true);
  for v_order in select distinct m.order_id from pg_temp.ordena_move m loop
    select * into v_o from public.orders where id = v_order;
    -- rodada inteira (todos os itens, quantidade cheia, nada pago por itens): muda de comanda
    v_whole := not exists (
      select 1 from public.order_items oi
        left join pg_temp.ordena_move m on m.item_id = oi.id
       where oi.order_id = v_order and (m.item_id is null or m.qty < oi.quantity or private.item_paid_quantity(oi.id) > 0));
    if v_whole then
      update public.orders set table_session_id = d.id, customer_name = left(v_dst_label, 120) where id = v_order;
    else
      update public.tenant_order_counters set last_number = last_number + 1
       where tenant_id = v.tenant_id returning last_number into v_number;
      insert into public.orders(tenant_id, number, customer_id, customer_name, customer_phone, fulfillment,
           address, zone_id, subtotal, discount, delivery_fee, total, coupon_id, coupon_code, payment_method,
           change_for, notes, source, created_by, table_session_id, status)
      values (v.tenant_id, v_number, null, left(v_dst_label, 120), '', 'dine_in', null, null, 0, 0, 0, 0, null, null,
              'tab', null, left('Itens transferidos de ' || v_src_label || ' (rodada #' || v_o.number || ')', 500),
              'manual', auth.uid(), d.id, v_o.status)
      returning * into v_new;
      for v_oi in select oi.* from public.order_items oi join pg_temp.ordena_move m on m.item_id = oi.id
                   where oi.order_id = v_order order by oi.id loop
        select m.qty into v_q from pg_temp.ordena_move m where m.item_id = v_oi.id;
        v_part := case when v_q = v_oi.quantity then v_oi.total else round(v_oi.total * v_q / v_oi.quantity, 2) end;
        insert into public.order_items(tenant_id, order_id, product_id, combo_id, name, unit_price, quantity,
                                       addons, addons_total, notes, total)
        values (v.tenant_id, v_new.id, v_oi.product_id, v_oi.combo_id, v_oi.name, v_oi.unit_price, v_q,
                v_oi.addons, v_oi.addons_total, v_oi.notes, v_part);
        if v_q = v_oi.quantity then
          delete from public.order_items where id = v_oi.id;
        else
          update public.order_items set quantity = quantity - v_q, total = total - v_part where id = v_oi.id;
        end if;
        if exists (select 1 from public.stock_movements sm where sm.tenant_id = v.tenant_id and sm.order_id = v_order
                      and sm.product_id = v_oi.product_id and sm.reason = 'sale') then
          perform private.order_stock_shift(v_o, v_oi.product_id, v_q, 'Transferido para ' || v_dst_label);
          insert into public.stock_movements(tenant_id, product_id, qty_delta, reason, order_id, note, created_by)
          values (v.tenant_id, v_oi.product_id, -v_q, 'sale', v_new.id, left('Transferido de ' || v_src_label, 200), auth.uid());
        end if;
      end loop;
      perform private.recalc_order_totals(v_order);
      perform private.recalc_order_totals(v_new.id);
    end if;
  end loop;
  perform set_config('ordena.round_moved', '', true);

  perform private.assert_bill_not_overpaid(v.id);
  insert into public.table_session_events(tenant_id, session_id, kind, actor_id, data)
  values (v.tenant_id, v.id, 'items_moved_out', auth.uid(),
          jsonb_strip_nulls(jsonb_build_object('to', v_dst_label, 'items', v_moved, 'reason', v_reason)));
  insert into public.table_session_events(tenant_id, session_id, kind, actor_id, data)
  values (v.tenant_id, d.id, 'items_moved_in', auth.uid(),
          jsonb_strip_nulls(jsonb_build_object('from', v_src_label, 'items', v_moved, 'reason', v_reason)));
  return jsonb_build_object('target_session_id', d.id, 'target_label', v_dst_label, 'items', jsonb_array_length(v_moved));
end $$;

-- 6. Corrigir (diminuir) ou remover um item --------------------------------------------------------
create or replace function public.correct_table_item(p_item uuid, p_quantity int, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_oi public.order_items; v_o public.orders; v public.table_sessions; v_reason text; v_paid int; v_new_total numeric;
  v_left int;
begin
  select * into v_oi from public.order_items where id = p_item;
  if v_oi.id is null then raise exception 'Item não encontrado' using errcode = 'P0002'; end if;
  select * into v_o from public.orders where id = v_oi.order_id;
  if v_o.table_session_id is null or not private.is_tenant_member(v_o.tenant_id) then
    raise exception 'Item não encontrado' using errcode = 'P0002';
  end if;
  v := private.lock_table_session(v_o.table_session_id, 'tables.manage');
  if v.status <> 'open' then raise exception 'Esta comanda já foi fechada' using errcode = '22023'; end if;
  select * into v_o from public.orders where id = v_oi.order_id for update;
  select * into v_oi from public.order_items where id = p_item for update;
  if v_o.status = 'cancelled' then raise exception 'A rodada #% já foi cancelada', v_o.number using errcode = '22023'; end if;
  if v_o.payment_status <> 'unpaid' then
    raise exception 'A rodada #% já foi paga e não pode ser corrigida', v_o.number using errcode = '22023';
  end if;
  v_reason := private.reason_or_null(p_reason, true);
  v_paid := private.item_paid_quantity(v_oi.id);
  if p_quantity is null or p_quantity < 0 or p_quantity >= v_oi.quantity then
    raise exception 'Informe uma quantidade menor que %. Para aumentar, lance uma rodada nova.', v_oi.quantity using errcode = '22023';
  end if;
  if p_quantity < v_paid then
    raise exception '% já tem % pago na divisão por itens', v_oi.name, v_paid using errcode = '22023';
  end if;

  select count(*) into v_left from public.order_items where order_id = v_o.id and id <> v_oi.id;
  if p_quantity = 0 and v_left = 0 then
    -- último item da rodada: a rodada é cancelada (o estoque volta pela regra existente)
    perform set_config('ordena.status_note', left('Rodada cancelada na comanda: ' || v_reason, 200), true);
    update public.orders set status = 'cancelled', cancel_reason = left(v_reason, 500) where id = v_o.id;
    perform set_config('ordena.status_note', '', true);
    insert into public.table_session_events(tenant_id, session_id, kind, actor_id, data)
    values (v.tenant_id, v.id, 'round_cancelled', auth.uid(), jsonb_build_object(
      'number', v_o.number, 'name', v_oi.name, 'quantity', v_oi.quantity, 'amount', v_o.total, 'reason', v_reason));
  else
    if p_quantity = 0 then
      delete from public.order_items where id = v_oi.id;
      v_new_total := 0;
    else
      v_new_total := round(v_oi.total * p_quantity / v_oi.quantity, 2);
      update public.order_items set quantity = p_quantity, total = v_new_total where id = v_oi.id;
    end if;
    perform private.order_stock_shift(v_o, v_oi.product_id, v_oi.quantity - p_quantity, 'Correção na comanda: ' || v_reason);
    perform private.recalc_order_totals(v_o.id);
    insert into public.table_session_events(tenant_id, session_id, kind, actor_id, data)
    values (v.tenant_id, v.id, case when p_quantity = 0 then 'item_removed' else 'item_corrected' end, auth.uid(), jsonb_build_object(
      'number', v_o.number, 'name', v_oi.name, 'from', v_oi.quantity, 'to', p_quantity,
      'amount', v_oi.total - v_new_total, 'reason', v_reason));
  end if;
  perform private.assert_bill_not_overpaid(v.id);
  return jsonb_build_object('order_id', v_o.id, 'quantity', p_quantity,
    'round_cancelled', p_quantity = 0 and v_left = 0,
    'round_total', (select total from public.orders where id = v_o.id));
end $$;

revoke all on function public.transfer_session(uuid, uuid, int, text),
  public.move_table_items(uuid, jsonb, uuid, uuid, int, text),
  public.correct_table_item(uuid, int, text)
  from public, anon;
grant execute on function public.transfer_session(uuid, uuid, int, text),
  public.move_table_items(uuid, jsonb, uuid, uuid, int, text),
  public.correct_table_item(uuid, int, text)
  to authenticated, service_role;
