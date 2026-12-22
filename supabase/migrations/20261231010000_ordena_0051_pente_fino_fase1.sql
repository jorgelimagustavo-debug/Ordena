-- ORDENA 0051 — Pente-fino, fase 1 (núcleo operacional e segurança).
-- Só redefine funções e uma policy; nenhuma tabela, coluna ou dado existente é alterado.
--
-- B1  Financeiro no fuso da loja: o lançamento de venda (pedido pago e pagamento de conta de mesa) usava current_date,
--     que no Supabase é UTC. Entre 21h e meia-noite (Brasília) o lançamento caía no dia seguinte. Agora usa
--     private.tenant_today(tenant), que já existe e lê tenants.timezone. Lançamentos antigos não são reescritos.
-- B4  Conferência de estoque no pedido soma todas as linhas do mesmo produto (antes conferia linha a linha).
-- B3  Venda simultânea: a baixa de estoque (pending → confirmed) trava as linhas dos produtos em ordem de id
--     (sem deadlock), soma o pedido por produto e recusa a confirmação se faltar estoque. Duas confirmações
--     ao mesmo tempo da última unidade: a segunda espera a primeira e é recusada com mensagem clara.
-- S4  Papéis personalizados: quem não é proprietário só concede permissões que já possui (RPC e INSERT direto).
--
-- Numeração: 0048–0050 estão reservadas ao branch feat/nexa-wave-3 (ver docs/MIGRATIONS.md).

-- ───────────────────────────── B1 ─────────────────────────────
CREATE OR REPLACE FUNCTION private.order_payment_to_finance()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if new.payment_status = 'paid' and old.payment_status is distinct from 'paid' then
    if new.table_session_id is not null and current_setting('ordena.table_settle', true) = new.table_session_id::text then
      return new;
    end if;
    insert into public.financial_transactions
      (tenant_id, type, category, description, amount, payment_method, status, order_id,
       due_date, confirmed_at, created_by)
    values (new.tenant_id, 'income', 'vendas', 'Pedido #' || new.number, new.total,
            new.payment_method, 'confirmed', new.id, private.tenant_today(new.tenant_id), now(), auth.uid())
    on conflict do nothing;
  elsif new.payment_status = 'refunded' and old.payment_status = 'paid' then
    update public.financial_transactions set status = 'cancelled'
     where tenant_id = new.tenant_id and order_id = new.id and type = 'income' and status <> 'cancelled';
  end if;
  return new;
end $function$;

CREATE OR REPLACE FUNCTION private.add_table_payment(p_session public.table_sessions, p_amount numeric, p_method text, p_tendered numeric, p_split_kind text, p_split_parts integer)
 RETURNS public.table_payments
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_p public.table_payments; v_change numeric := 0;
begin
  if p_method is null or p_method = 'tab' or not exists (
       select 1 from public.tenant_settings ts where ts.tenant_id = p_session.tenant_id and p_method = any(ts.payment_methods)) then
    raise exception 'Forma de pagamento não aceita' using errcode = '22023';
  end if;
  if p_tendered is not null then
    if p_method <> 'cash' then raise exception 'Valor recebido e troco são só para dinheiro' using errcode = '22023'; end if;
    if p_tendered < p_amount then raise exception 'O valor recebido é menor que o pagamento' using errcode = '22023'; end if;
    v_change := p_tendered - p_amount;
  end if;
  insert into public.table_payments(tenant_id, session_id, amount, method, tendered, change_amount, split_kind, split_parts, received_by)
  values (p_session.tenant_id, p_session.id, p_amount, p_method, p_tendered, v_change, p_split_kind, p_split_parts, auth.uid())
  returning * into v_p;
  insert into public.financial_transactions(tenant_id, type, category, description, amount, payment_method, status,
                                            due_date, confirmed_at, created_by, table_payment_id)
  values (p_session.tenant_id, 'income', 'vendas', left(private.table_session_label(p_session) || ' · pagamento da conta', 200),
          p_amount, p_method, 'confirmed', private.tenant_today(p_session.tenant_id), now(), auth.uid(), v_p.id);
  insert into public.table_session_events(tenant_id, session_id, kind, actor_id, data)
  values (p_session.tenant_id, p_session.id, 'payment_added', auth.uid(), jsonb_strip_nulls(jsonb_build_object(
    'amount', p_amount, 'method', p_method, 'split', p_split_kind, 'parts', p_split_parts,
    'change', nullif(v_change, 0))));
  return v_p;
end $function$;

-- ───────────────────────────── B4 ─────────────────────────────
CREATE OR REPLACE FUNCTION private.price_order(p_tenant uuid, p_items jsonb, p_fulfillment text, p_zone uuid, p_coupon_code text, p_consume_coupon boolean, p_skip_min boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_s public.tenant_settings;
  v_item jsonb;
  v_p public.products;
  v_cb public.combos;
  v_qty int;
  v_unit numeric;
  v_addons jsonb;
  v_addons_total numeric;
  v_lines jsonb := '[]'::jsonb;
  v_subtotal numeric := 0;
  v_fee numeric := 0;
  v_min numeric := 0;
  v_discount numeric := 0;
  v_coupon public.coupons;
  v_zone public.delivery_zones;
  v_g record;
  v_addon_ids uuid[];
begin
  select * into v_s from public.tenant_settings where tenant_id = p_tenant;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'O pedido precisa ter ao menos um item' using errcode = '22023';
  end if;
  if jsonb_array_length(p_items) > 60 then
    raise exception 'Itens demais no pedido' using errcode = '22023';
  end if;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_qty := coalesce((v_item->>'quantity')::int, 1);
    if v_qty < 1 or v_qty > 99 then raise exception 'Quantidade inválida' using errcode = '22023'; end if;
    v_addons := '[]'::jsonb; v_addons_total := 0;

    if v_item ? 'combo_id' and v_item->>'combo_id' is not null then
      perform private.require_feature(p_tenant, 'combos');
      select * into v_cb from public.combos
       where id = (v_item->>'combo_id')::uuid and tenant_id = p_tenant and is_active;
      if v_cb.id is null then raise exception 'Combo indisponível' using errcode = '22023'; end if;
      if v_cb.sold_out_until > now() then
        raise exception '% está esgotado hoje', v_cb.name using errcode = '22023';
      end if;
      v_lines := v_lines || jsonb_build_object('combo_id', v_cb.id, 'name', v_cb.name, 'unit_price', v_cb.price,
                   'quantity', v_qty, 'addons', '[]'::jsonb, 'addons_total', 0,
                   'notes', left(v_item->>'notes', 300), 'total', v_cb.price * v_qty);
      v_subtotal := v_subtotal + v_cb.price * v_qty;
      continue;
    end if;

    select * into v_p from public.products
     where id = (v_item->>'product_id')::uuid and tenant_id = p_tenant and is_active;
    if v_p.id is null then raise exception 'Produto indisponível' using errcode = '22023'; end if;
    if v_p.sold_out_until > now() then
      raise exception '% está esgotado hoje', v_p.name using errcode = '22023';
    end if;
    if v_p.track_stock and private.has_feature(p_tenant, 'inventory_management') and v_p.stock_qty < v_qty + coalesce((
         -- B4: soma as linhas anteriores do mesmo produto (o mesmo item pode vir em várias linhas)
         select sum((l->>'quantity')::int) from jsonb_array_elements(v_lines) l where l->>'product_id' = v_p.id::text), 0) then
      raise exception 'Estoque insuficiente para %', v_p.name using errcode = '22023';
    end if;
    v_unit := private.effective_price(p_tenant, v_p.id, v_p.category_id, v_p.price);

    v_addon_ids := coalesce(array(select jsonb_array_elements_text(coalesce(v_item->'addon_ids','[]'::jsonb))::uuid), '{}');
    if exists (select 1 from unnest(v_addon_ids) a
                where not exists (select 1 from public.product_addons pa
                                    join public.product_addon_groups g on g.id = pa.group_id
                                   where pa.id = a and pa.is_active and g.product_id = v_p.id
                                     and pa.tenant_id = p_tenant)) then
      raise exception 'Adicional inválido para %', v_p.name using errcode = '22023';
    end if;
    for v_g in select g.id, g.name, g.min_select, g.max_select,
                      (select count(*) from unnest(v_addon_ids) a
                         join public.product_addons pa on pa.id = a where pa.group_id = g.id) as chosen
                 from public.product_addon_groups g where g.product_id = v_p.id loop
      if v_g.chosen < v_g.min_select or v_g.chosen > v_g.max_select then
        raise exception 'Seleção inválida em "%" (% a %)', v_g.name, v_g.min_select, v_g.max_select
          using errcode = '22023';
      end if;
    end loop;
    select coalesce(jsonb_agg(jsonb_build_object('id', pa.id, 'name', pa.name, 'price', pa.price)), '[]'::jsonb),
           coalesce(sum(pa.price), 0)
      into v_addons, v_addons_total
      from unnest(v_addon_ids) a join public.product_addons pa on pa.id = a;

    v_lines := v_lines || jsonb_build_object('product_id', v_p.id, 'name', v_p.name, 'unit_price', v_unit,
                 'quantity', v_qty, 'addons', v_addons, 'addons_total', v_addons_total,
                 'notes', left(v_item->>'notes', 300), 'total', (v_unit + v_addons_total) * v_qty);
    v_subtotal := v_subtotal + (v_unit + v_addons_total) * v_qty;
  end loop;

  v_min := v_s.min_order_value;
  if p_fulfillment = 'delivery' then
    if not v_s.accepts_delivery then raise exception 'Esta loja não faz entregas' using errcode = '22023'; end if;
    if p_zone is not null then
      select * into v_zone from public.delivery_zones where id = p_zone and tenant_id = p_tenant and is_active;
      if v_zone.id is null then raise exception 'Região de entrega inválida' using errcode = '22023'; end if;
      v_fee := v_zone.fee; v_min := greatest(v_min, v_zone.min_order_value);
    elsif exists (select 1 from public.delivery_zones where tenant_id = p_tenant and is_active) then
      raise exception 'Selecione a região de entrega' using errcode = '22023';
    else
      v_fee := v_s.default_delivery_fee;
    end if;
  elsif p_fulfillment = 'pickup' then
    if not v_s.accepts_pickup then raise exception 'Esta loja não aceita retirada' using errcode = '22023'; end if;
  elsif p_fulfillment <> 'dine_in' then
    raise exception 'Tipo de entrega inválido' using errcode = '22023';
  end if;
  -- rodada de mesa (add_table_round): sem pedido mínimo; vitrine e balcão seguem a regra
  if p_skip_min then v_min := 0; end if;
  if v_subtotal < v_min then
    raise exception 'Pedido mínimo de R$ %', to_char(v_min, 'FM999G990D00') using errcode = '22023';
  end if;

  if nullif(trim(p_coupon_code), '') is not null then
    perform private.require_feature(p_tenant, 'coupons');
    select * into v_coupon from public.coupons
     where tenant_id = p_tenant and code = upper(trim(p_coupon_code)) and is_active
       and starts_at <= now() and (expires_at is null or expires_at > now())
     for update;
    if v_coupon.id is null then raise exception 'Cupom inválido ou expirado' using errcode = '22023'; end if;
    if v_coupon.max_uses is not null and v_coupon.used_count >= v_coupon.max_uses then
      raise exception 'Cupom esgotado' using errcode = '22023';
    end if;
    if v_subtotal < v_coupon.min_order_value then
      raise exception 'Cupom válido para pedidos a partir de R$ %', to_char(v_coupon.min_order_value, 'FM999G990D00')
        using errcode = '22023';
    end if;
    v_discount := case v_coupon.discount_type
                    when 'percent' then round(v_subtotal * v_coupon.discount_value / 100, 2)
                    when 'fixed' then least(v_coupon.discount_value, v_subtotal)
                    else v_fee end;
    if p_consume_coupon then
      update public.coupons set used_count = used_count + 1 where id = v_coupon.id;
    end if;
  end if;

  return jsonb_build_object('lines', v_lines, 'subtotal', v_subtotal, 'delivery_fee', v_fee,
                            'discount', v_discount, 'total', greatest(0, v_subtotal - v_discount + v_fee),
                            'coupon_id', v_coupon.id, 'coupon_code', v_coupon.code);
end $function$;

-- ───────────────────────────── B3 ─────────────────────────────
create or replace function private.orders_stock()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_short record;
begin
  if not private.has_feature(new.tenant_id, 'inventory_management') then return new; end if;
  if new.status = 'confirmed' and old.status = 'pending' then
    -- trava os produtos controlados deste pedido, sempre na mesma ordem (id), antes de conferir e baixar
    perform 1 from public.products p
     where p.tenant_id = new.tenant_id and p.track_stock
       and p.id in (select oi.product_id from public.order_items oi
                     where oi.tenant_id = new.tenant_id and oi.order_id = new.id and oi.product_id is not null)
     order by p.id
       for update;
    -- com a trava, esta leitura já enxerga o que outra confirmação acabou de baixar
    select p.name, p.stock_qty, sum(oi.quantity) as qty into v_short
      from public.order_items oi join public.products p on p.id = oi.product_id and p.tenant_id = oi.tenant_id
     where oi.tenant_id = new.tenant_id and oi.order_id = new.id and p.track_stock
     group by p.id, p.name, p.stock_qty
    having p.stock_qty < sum(oi.quantity)
     order by p.name
     limit 1;
    if found then
      raise exception 'Estoque insuficiente para %: disponível %, no pedido %. Ajuste o estoque ou o pedido antes de confirmar.',
        v_short.name, trim_scale(v_short.stock_qty), v_short.qty
        using errcode = '22023';
    end if;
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

-- ───────────────────────────── S4 ─────────────────────────────
create or replace function public.set_role_permissions(p_role uuid, p_permissions text[])
returns void language plpgsql security definer set search_path = '' as $$
declare v_role public.roles; v_denied text;
begin
  select * into v_role from public.roles where id = p_role;
  if v_role.id is null then raise exception 'Papel não encontrado' using errcode = 'P0002'; end if;
  perform private.require_can(v_role.tenant_id, 'roles.manage');
  if v_role.base_role = 'owner' then
    raise exception 'As permissões do proprietário não são editáveis' using errcode = '42501';
  end if;
  if exists (select 1 from unnest(p_permissions) k where k not in (select key from public.permissions)) then
    raise exception 'Permissão desconhecida' using errcode = '22023';
  end if;
  -- quem não é proprietário só concede o que já possui; o que o papel já tinha pode ser mantido ou retirado
  select k into v_denied
    from unnest(p_permissions) k
   where not private.has_permission(v_role.tenant_id, k)
     and not exists (select 1 from public.role_permissions rp where rp.role_id = p_role and rp.permission_key = k)
   order by k limit 1;
  if v_denied is not null then
    raise exception 'Você só pode conceder permissões que você também possui (%)', v_denied using errcode = '42501';
  end if;
  delete from public.role_permissions where role_id = p_role;
  insert into public.role_permissions(role_id, tenant_id, permission_key)
  select p_role, v_role.tenant_id, k from unnest(p_permissions) k group by k;
end $$;

drop policy if exists role_permissions_write on public.role_permissions;
create policy role_permissions_write on public.role_permissions for insert to authenticated
  with check (private.can_perm(tenant_id, 'roles.manage')
              and private.has_permission(tenant_id, permission_key)
              and not exists (select 1 from public.roles r where r.id = role_permissions.role_id and r.base_role = 'owner'));
