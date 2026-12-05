-- =============================================================================
-- ORDENA — Migration 0007: Vitrine pública, pedidos, cozinha e entregas
-- Preços SEMPRE recalculados no servidor; o cliente só envia IDs e quantidades.
-- =============================================================================

-- Loja aberta? (override manual ou horários no fuso do estabelecimento)
create or replace function private.is_open(p_tenant uuid)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare
  v_s public.tenant_settings;
  v_tz text;
  v_now timestamp;
  v_day text;
  v_prev text;
  v_t time;
  v_range jsonb;
  v_start time; v_end time;
begin
  select * into v_s from public.tenant_settings where tenant_id = p_tenant;
  if v_s.is_open_override is not null then return v_s.is_open_override; end if;
  if v_s.opening_hours is null or v_s.opening_hours = '{}'::jsonb then return true; end if;
  select timezone into v_tz from public.tenants where id = p_tenant;
  v_now := now() at time zone coalesce(v_tz, 'America/Sao_Paulo');
  v_day := (array['sun','mon','tue','wed','thu','fri','sat'])[extract(dow from v_now)::int + 1];
  v_prev := (array['sun','mon','tue','wed','thu','fri','sat'])[((extract(dow from v_now)::int + 6) % 7) + 1];
  v_t := v_now::time;
  for v_range in select * from jsonb_array_elements(coalesce(v_s.opening_hours->v_day, '[]'::jsonb)) loop
    v_start := (v_range->>0)::time; v_end := (v_range->>1)::time;
    if (v_end > v_start and v_t >= v_start and v_t < v_end)
       or (v_end <= v_start and v_t >= v_start) then return true; end if;
  end loop;
  -- faixa que atravessa a meia-noite iniciada no dia anterior
  for v_range in select * from jsonb_array_elements(coalesce(v_s.opening_hours->v_prev, '[]'::jsonb)) loop
    v_start := (v_range->>0)::time; v_end := (v_range->>1)::time;
    if v_end <= v_start and v_t < v_end then return true; end if;
  end loop;
  return false;
end $$;

-- Preço efetivo com promoção (somente se o plano libera "promotions")
create or replace function private.effective_price(p_tenant uuid, p_product uuid, p_category uuid, p_price numeric)
returns numeric language plpgsql stable security definer set search_path = '' as $$
declare v_best numeric := p_price;
begin
  if not private.has_feature(p_tenant, 'promotions') then return p_price; end if;
  select min(greatest(0, case when pr.discount_type = 'percent'
                              then round(p_price * (1 - pr.discount_value / 100), 2)
                              else p_price - pr.discount_value end))
    into v_best
    from public.promotions pr
   where pr.tenant_id = p_tenant and pr.is_active
     and pr.starts_at <= now() and (pr.ends_at is null or pr.ends_at > now())
     and (pr.product_id = p_product or (pr.product_id is null and pr.category_id = p_category));
  return coalesce(least(v_best, p_price), p_price);
end $$;

-- ---------------------------------------------------------------------------
-- Vitrine pública (anon). Nunca retorna dados pessoais ou administrativos.
-- ---------------------------------------------------------------------------
create or replace function public.get_storefront(p_slug text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_t public.tenants;
  v_s public.tenant_settings;
  v_result jsonb;
begin
  select * into v_t from public.tenants where slug = lower(p_slug);
  if v_t.id is null or v_t.status <> 'active' or not private.has_feature(v_t.id, 'digital_menu') then
    return null;
  end if;
  select * into v_s from public.tenant_settings where tenant_id = v_t.id;

  select jsonb_build_object(
    'tenant', jsonb_build_object('id', v_t.id, 'slug', v_t.slug, 'name', v_t.name,
                                 'whatsapp_enabled', v_t.whatsapp is not null and private.has_feature(v_t.id, 'whatsapp_orders'),
                                 'is_test', v_t.is_test),
    'settings', jsonb_build_object(
        'description', v_s.description, 'logo_path', v_s.logo_path, 'cover_path', v_s.cover_path,
        'primary_color', v_s.primary_color, 'address_line', v_s.address_line,
        'neighborhood', v_s.neighborhood, 'city', v_s.city, 'state', v_s.state,
        'accepts_delivery', v_s.accepts_delivery, 'accepts_pickup', v_s.accepts_pickup,
        'min_order_value', v_s.min_order_value, 'default_delivery_fee', v_s.default_delivery_fee,
        'estimated_minutes', v_s.estimated_minutes, 'opening_hours', v_s.opening_hours,
        'payment_methods', to_jsonb(v_s.payment_methods)),
    'is_open', private.is_open(v_t.id),
    'features', jsonb_build_object(
        'coupons', private.has_feature(v_t.id, 'coupons'),
        'combos', private.has_feature(v_t.id, 'combos'),
        'promotions', private.has_feature(v_t.id, 'promotions')),
    'categories', coalesce((
        select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'description', c.description)
                         order by c.sort_order, c.name)
          from public.categories c
         where c.tenant_id = v_t.id and c.is_active
           and exists (select 1 from public.products p where p.category_id = c.id and p.is_active)), '[]'::jsonb),
    'products', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'id', p.id, 'category_id', p.category_id, 'name', p.name, 'description', p.description,
                 'price', p.price, 'final_price', private.effective_price(v_t.id, p.id, p.category_id, p.price),
                 'image_path', p.image_path, 'is_featured', p.is_featured,
                 'out_of_stock', p.track_stock and p.stock_qty <= 0 and private.has_feature(v_t.id, 'inventory_management'),
                 'addon_groups', coalesce((
                    select jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name, 'min_select', g.min_select,
                             'max_select', g.max_select,
                             'addons', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'price', a.price)
                                                                  order by a.sort_order, a.name)
                                                   from public.product_addons a
                                                  where a.group_id = g.id and a.is_active), '[]'::jsonb))
                             order by g.sort_order)
                      from public.product_addon_groups g where g.product_id = p.id), '[]'::jsonb))
               order by p.is_featured desc, p.sort_order, p.name)
          from public.products p
         where p.tenant_id = v_t.id and p.is_active), '[]'::jsonb),
    'combos', case when private.has_feature(v_t.id, 'combos') then coalesce((
        select jsonb_agg(jsonb_build_object('id', cb.id, 'name', cb.name, 'description', cb.description,
                 'price', cb.price, 'image_path', cb.image_path,
                 'items', (select jsonb_agg(jsonb_build_object('name', p.name, 'quantity', ci.quantity))
                             from public.combo_items ci join public.products p on p.id = ci.product_id
                            where ci.combo_id = cb.id)))
          from public.combos cb where cb.tenant_id = v_t.id and cb.is_active), '[]'::jsonb) else '[]'::jsonb end,
    'delivery_zones', coalesce((
        select jsonb_agg(jsonb_build_object('id', z.id, 'name', z.name, 'fee', z.fee,
                 'min_order_value', z.min_order_value, 'estimated_minutes', z.estimated_minutes)
                 order by z.sort_order, z.name)
          from public.delivery_zones z where z.tenant_id = v_t.id and z.is_active), '[]'::jsonb)
  ) into v_result;
  return v_result;
end $$;

-- ---------------------------------------------------------------------------
-- Cálculo do pedido (compartilhado por vitrine e lançamento manual)
-- ---------------------------------------------------------------------------
create or replace function private.price_order(p_tenant uuid, p_items jsonb, p_fulfillment text,
                                               p_zone uuid, p_coupon_code text, p_consume_coupon boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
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
      v_lines := v_lines || jsonb_build_object('combo_id', v_cb.id, 'name', v_cb.name, 'unit_price', v_cb.price,
                   'quantity', v_qty, 'addons', '[]'::jsonb, 'addons_total', 0,
                   'notes', left(v_item->>'notes', 300), 'total', v_cb.price * v_qty);
      v_subtotal := v_subtotal + v_cb.price * v_qty;
      continue;
    end if;

    select * into v_p from public.products
     where id = (v_item->>'product_id')::uuid and tenant_id = p_tenant and is_active;
    if v_p.id is null then raise exception 'Produto indisponível' using errcode = '22023'; end if;
    if v_p.track_stock and private.has_feature(p_tenant, 'inventory_management') and v_p.stock_qty < v_qty then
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
end $$;

create or replace function private.insert_order(p_tenant uuid, p_quote jsonb, p_customer_name text,
     p_phone text, p_fulfillment text, p_address jsonb, p_zone uuid, p_payment_method text,
     p_change_for numeric, p_notes text, p_source text)
returns public.orders language plpgsql security definer set search_path = '' as $$
declare
  v_customer uuid;
  v_number bigint;
  v_order public.orders;
  v_line jsonb;
begin
  if p_payment_method <> all (select unnest(payment_methods) from public.tenant_settings where tenant_id = p_tenant) then
    raise exception 'Forma de pagamento não aceita' using errcode = '22023';
  end if;
  if p_fulfillment = 'delivery' and (p_address is null or coalesce(trim(p_address->>'street'), '') = '') then
    raise exception 'Informe o endereço de entrega' using errcode = '22023';
  end if;

  insert into public.customers(tenant_id, name, phone)
  values (p_tenant, left(trim(p_customer_name), 120), p_phone)
  on conflict (tenant_id, phone) do update set name = excluded.name
  returning id into v_customer;

  if p_fulfillment = 'delivery' and not exists (
       select 1 from public.customer_addresses
        where tenant_id = p_tenant and customer_id = v_customer
          and street = p_address->>'street' and coalesce(number,'') = coalesce(p_address->>'number','')) then
    insert into public.customer_addresses(tenant_id, customer_id, street, number, complement, neighborhood,
                                          city, reference, zone_id)
    values (p_tenant, v_customer, p_address->>'street', p_address->>'number', p_address->>'complement',
            p_address->>'neighborhood', p_address->>'city', p_address->>'reference', p_zone);
  end if;

  update public.tenant_order_counters set last_number = last_number + 1
   where tenant_id = p_tenant returning last_number into v_number;

  insert into public.orders(tenant_id, number, customer_id, customer_name, customer_phone, fulfillment,
       address, zone_id, subtotal, discount, delivery_fee, total, coupon_id, coupon_code, payment_method,
       change_for, notes, source, created_by)
  values (p_tenant, v_number, v_customer, left(trim(p_customer_name), 120), p_phone, p_fulfillment,
          case when p_fulfillment = 'delivery' then p_address end, p_zone,
          (p_quote->>'subtotal')::numeric, (p_quote->>'discount')::numeric, (p_quote->>'delivery_fee')::numeric,
          (p_quote->>'total')::numeric, nullif(p_quote->>'coupon_id','')::uuid, p_quote->>'coupon_code',
          p_payment_method, p_change_for, left(p_notes, 500), p_source, auth.uid())
  returning * into v_order;

  for v_line in select * from jsonb_array_elements(p_quote->'lines') loop
    insert into public.order_items(tenant_id, order_id, product_id, combo_id, name, unit_price, quantity,
                                   addons, addons_total, notes, total)
    values (p_tenant, v_order.id, nullif(v_line->>'product_id','')::uuid, nullif(v_line->>'combo_id','')::uuid,
            v_line->>'name', (v_line->>'unit_price')::numeric, (v_line->>'quantity')::int,
            v_line->'addons', (v_line->>'addons_total')::numeric, v_line->>'notes', (v_line->>'total')::numeric);
  end loop;
  return v_order;
end $$;

create or replace function private.whatsapp_message(p_order public.orders, p_tenant_name text)
returns text language sql stable security definer set search_path = '' as $$
  select concat_ws(E'\n',
    '*Novo pedido #' || p_order.number || ' — ' || p_tenant_name || '*',
    '',
    (select string_agg(oi.quantity || 'x ' || oi.name
             || case when jsonb_array_length(oi.addons) > 0 then ' (+ ' ||
                  (select string_agg(a->>'name', ', ') from jsonb_array_elements(oi.addons) a) || ')' else '' end
             || ' — R$ ' || to_char(oi.total, 'FM999G990D00')
             || case when oi.notes is not null and oi.notes <> '' then E'\n   Obs: ' || oi.notes else '' end,
             E'\n')
       from public.order_items oi where oi.order_id = p_order.id),
    '',
    'Subtotal: R$ ' || to_char(p_order.subtotal, 'FM999G990D00'),
    case when p_order.discount > 0 then 'Desconto: -R$ ' || to_char(p_order.discount, 'FM999G990D00') end,
    case when p_order.fulfillment = 'delivery' then 'Entrega: R$ ' || to_char(p_order.delivery_fee, 'FM999G990D00') end,
    '*Total: R$ ' || to_char(p_order.total, 'FM999G990D00') || '*',
    '',
    'Cliente: ' || p_order.customer_name,
    case p_order.fulfillment when 'delivery' then 'Entrega em: ' || concat_ws(', ',
            p_order.address->>'street', p_order.address->>'number', p_order.address->>'complement',
            p_order.address->>'neighborhood', p_order.address->>'reference')
         when 'pickup' then 'Retirada no local' else 'Consumo no local' end,
    'Pagamento: ' || p_order.payment_method
       || case when p_order.change_for is not null then ' (troco para R$ ' || to_char(p_order.change_for, 'FM999G990D00') || ')' else '' end,
    case when p_order.notes is not null and p_order.notes <> '' then 'Observações: ' || p_order.notes end
  );
$$;

-- Prévia de valores (sem gravar) — usada no carrinho
create or replace function public.quote_order(p_slug text, p_items jsonb, p_fulfillment text,
                                              p_zone_id uuid default null, p_coupon_code text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_t public.tenants;
begin
  select * into v_t from public.tenants where slug = lower(p_slug);
  if v_t.id is null or v_t.status <> 'active' or not private.has_feature(v_t.id, 'digital_menu') then
    raise exception 'Loja indisponível' using errcode = 'P0002';
  end if;
  return private.price_order(v_t.id, p_items, p_fulfillment, p_zone_id, p_coupon_code, false);
end $$;

-- Pedido da vitrine: gravado ANTES de abrir o WhatsApp. Status inicial "pending":
-- o estabelecimento confirma no painel (abrir o WhatsApp não confirma pedido).
create or replace function public.place_order(
  p_slug text, p_customer_name text, p_customer_phone text, p_fulfillment text,
  p_payment_method text, p_items jsonb, p_address jsonb default null, p_zone_id uuid default null,
  p_change_for numeric default null, p_notes text default null, p_coupon_code text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_t public.tenants;
  v_phone text := private.normalize_phone(p_customer_phone);
  v_quote jsonb;
  v_order public.orders;
  v_recent int;
  v_limit int := coalesce((private.setting('order_rate_limit_per_phone'))::text::int, 5);
begin
  select * into v_t from public.tenants where slug = lower(p_slug);
  if v_t.id is null or v_t.status <> 'active' or not private.has_feature(v_t.id, 'digital_menu') then
    raise exception 'Loja indisponível' using errcode = 'P0002';
  end if;
  if not private.has_feature(v_t.id, 'order_management') and not private.has_feature(v_t.id, 'whatsapp_orders') then
    raise exception 'Esta loja não está recebendo pedidos online' using errcode = 'P0403';
  end if;
  if not private.is_open(v_t.id) then
    raise exception 'A loja está fechada no momento' using errcode = '22023';
  end if;
  if coalesce(length(trim(p_customer_name)), 0) < 2 then
    raise exception 'Informe seu nome' using errcode = '22023';
  end if;
  if v_phone is null or length(v_phone) < 10 or length(v_phone) > 15 then
    raise exception 'Telefone inválido' using errcode = '22023';
  end if;
  if length(v_phone) in (10, 11) then v_phone := '55' || v_phone; end if;

  select count(*) into v_recent from public.orders
   where tenant_id = v_t.id and customer_phone = v_phone and created_at > now() - interval '10 minutes';
  if v_recent >= v_limit then
    raise exception 'Muitos pedidos em sequência. Aguarde alguns minutos.' using errcode = '54000';
  end if;

  v_quote := private.price_order(v_t.id, p_items, p_fulfillment, p_zone_id, p_coupon_code, true);
  v_order := private.insert_order(v_t.id, v_quote, p_customer_name, v_phone, p_fulfillment, p_address,
                                  p_zone_id, p_payment_method, p_change_for, p_notes, 'storefront');

  return jsonb_build_object(
    'order_id', v_order.id, 'number', v_order.number, 'public_token', v_order.public_token,
    'total', v_order.total, 'status', v_order.status,
    'whatsapp_number', case when private.has_feature(v_t.id, 'whatsapp_orders') then v_t.whatsapp end,
    'whatsapp_message', private.whatsapp_message(v_order, v_t.name));
end $$;

-- Acompanhamento público pelo token (sem dados pessoais)
create or replace function public.get_order_public(p_token uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('number', o.number, 'status', o.status, 'total', o.total,
           'fulfillment', o.fulfillment, 'created_at', o.created_at, 'tenant_name', t.name, 'tenant_slug', t.slug,
           'history', (select jsonb_agg(jsonb_build_object('status', h.to_status, 'at', h.created_at) order by h.created_at)
                         from public.order_status_history h where h.order_id = o.id))
    from public.orders o join public.tenants t on t.id = o.tenant_id
   where o.public_token = p_token;
$$;

create or replace function public.mark_whatsapp_opened(p_token uuid)
returns void language sql security definer set search_path = '' as $$
  update public.orders set whatsapp_opened_at = coalesce(whatsapp_opened_at, now())
   where public_token = p_token and created_at > now() - interval '1 day';
$$;

-- Pedido manual (balcão/telefone)
create or replace function public.create_manual_order(
  p_tenant uuid, p_customer_name text, p_customer_phone text, p_fulfillment text,
  p_payment_method text, p_items jsonb, p_address jsonb default null, p_zone_id uuid default null,
  p_change_for numeric default null, p_notes text default null, p_coupon_code text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_quote jsonb; v_order public.orders; v_phone text := private.normalize_phone(p_customer_phone);
begin
  perform private.require_can(p_tenant, 'orders.create');
  if v_phone is null or length(v_phone) < 10 then raise exception 'Telefone inválido' using errcode = '22023'; end if;
  if length(v_phone) in (10, 11) then v_phone := '55' || v_phone; end if;
  v_quote := private.price_order(p_tenant, p_items, p_fulfillment, p_zone_id, p_coupon_code, true);
  v_order := private.insert_order(p_tenant, v_quote, p_customer_name, v_phone, p_fulfillment, p_address,
                                  p_zone_id, p_payment_method, p_change_for, p_notes, 'manual');
  return v_order.id;
end $$;

-- ---------------------------------------------------------------------------
-- Status do pedido (máquina de estados + permissões por transição)
-- ---------------------------------------------------------------------------
create or replace function public.update_order_status(p_order uuid, p_status text, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_o public.orders;
  v_ok boolean := false;
begin
  select * into v_o from public.orders where id = p_order for update;
  if v_o.id is null or not private.is_tenant_member(v_o.tenant_id) then
    raise exception 'Pedido não encontrado' using errcode = 'P0002';
  end if;
  perform private.require_feature(v_o.tenant_id, 'order_management');

  if v_o.status in ('delivered','cancelled') then
    raise exception 'Pedido já finalizado' using errcode = '22023';
  end if;

  v_ok := case
    when p_status = 'confirmed' and v_o.status = 'pending'
      then private.has_permission(v_o.tenant_id, 'orders.confirm')
    when p_status = 'preparing' and v_o.status = 'confirmed'
      then private.has_permission(v_o.tenant_id, 'orders.edit') or private.has_permission(v_o.tenant_id, 'kitchen.update')
    when p_status = 'ready' and v_o.status in ('confirmed','preparing')
      then private.has_permission(v_o.tenant_id, 'orders.edit') or private.has_permission(v_o.tenant_id, 'kitchen.update')
    when p_status = 'out_for_delivery' and v_o.status = 'ready' and v_o.fulfillment = 'delivery'
      then private.has_permission(v_o.tenant_id, 'orders.edit')
    when p_status = 'delivered' and (v_o.status = 'out_for_delivery'
                                     or (v_o.status = 'ready' and v_o.fulfillment <> 'delivery'))
      then private.has_permission(v_o.tenant_id, 'orders.edit')
    when p_status = 'cancelled'
      then private.has_permission(v_o.tenant_id, 'orders.cancel')
    else null end;

  if v_ok is null then
    raise exception 'Transição de status inválida: % → %', v_o.status, p_status using errcode = '22023';
  elsif not v_ok then
    raise exception 'Você não tem permissão para esta mudança de status' using errcode = '42501';
  end if;

  perform set_config('ordena.status_note', coalesce(p_note, ''), true);
  update public.orders
     set status = p_status,
         cancel_reason = case when p_status = 'cancelled' then coalesce(p_note, cancel_reason) else cancel_reason end
   where id = p_order;
  if p_status = 'cancelled' then
    update public.deliveries set status = 'cancelled' where order_id = p_order and status in ('assigned','picked_up');
    if v_o.coupon_id is not null then
      update public.coupons set used_count = greatest(0, used_count - 1) where id = v_o.coupon_id;
    end if;
  end if;
end $$;

-- Pagamento do pedido confirmado (gera receita no financeiro via gatilho)
create or replace function public.set_order_payment(p_order uuid, p_status text, p_method text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v_o public.orders;
begin
  select * into v_o from public.orders where id = p_order for update;
  if v_o.id is null or not private.is_tenant_member(v_o.tenant_id) then
    raise exception 'Pedido não encontrado' using errcode = 'P0002';
  end if;
  if p_status = 'paid' then
    perform private.require_can(v_o.tenant_id, 'orders.confirm');
    if v_o.status = 'cancelled' then raise exception 'Pedido cancelado' using errcode = '22023'; end if;
  elsif p_status = 'refunded' then
    perform private.require_can(v_o.tenant_id, 'orders.cancel');
    if v_o.payment_status <> 'paid' then raise exception 'Pedido não está pago' using errcode = '22023'; end if;
  elsif p_status = 'unpaid' then
    perform private.require_can(v_o.tenant_id, 'orders.confirm');
    if v_o.payment_status = 'paid' then
      raise exception 'Para desfazer um pagamento, registre estorno' using errcode = '22023';
    end if;
  else
    raise exception 'Status de pagamento inválido' using errcode = '22023';
  end if;
  update public.orders set payment_status = p_status, payment_method = coalesce(p_method, payment_method)
   where id = p_order;
end $$;

-- Fila da cozinha: sem telefone/endereço do cliente
create or replace function public.kitchen_queue(p_tenant uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_can(p_tenant, 'kitchen.view');
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', o.id, 'number', o.number, 'status', o.status, 'fulfillment', o.fulfillment,
             'notes', o.notes, 'created_at', o.created_at, 'customer_first_name', split_part(o.customer_name, ' ', 1),
             'items', (select jsonb_agg(jsonb_build_object('name', oi.name, 'quantity', oi.quantity,
                                         'addons', oi.addons, 'notes', oi.notes))
                         from public.order_items oi where oi.order_id = o.id))
           order by o.created_at)
      from public.orders o
     where o.tenant_id = p_tenant and o.status in ('confirmed','preparing','ready')), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------------------
-- Entregas
-- ---------------------------------------------------------------------------
create or replace function public.assign_delivery(p_order uuid, p_courier uuid, p_fee numeric default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_o public.orders; v_id uuid;
begin
  select * into v_o from public.orders where id = p_order;
  if v_o.id is null or not private.is_tenant_member(v_o.tenant_id) then
    raise exception 'Pedido não encontrado' using errcode = 'P0002';
  end if;
  perform private.require_can(v_o.tenant_id, 'deliveries.manage');
  if v_o.fulfillment <> 'delivery' then raise exception 'Pedido não é para entrega' using errcode = '22023'; end if;
  if v_o.status in ('delivered','cancelled','pending') then
    raise exception 'Pedido não pode ser atribuído neste status (%)', v_o.status using errcode = '22023';
  end if;
  if not exists (select 1 from public.couriers where id = p_courier and tenant_id = v_o.tenant_id and is_active) then
    raise exception 'Entregador inválido' using errcode = '22023';
  end if;
  insert into public.deliveries(tenant_id, order_id, courier_id, fee, assigned_by)
  values (v_o.tenant_id, p_order, p_courier, coalesce(p_fee, v_o.delivery_fee), auth.uid())
  on conflict (tenant_id, order_id) do update
     set courier_id = excluded.courier_id, status = 'assigned', fee = excluded.fee,
         assigned_by = excluded.assigned_by, assigned_at = now(), picked_up_at = null, delivered_at = null
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.courier_my_deliveries(p_tenant uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_member uuid := private.member_id(p_tenant);
begin
  perform private.require_can(p_tenant, 'deliveries.update_own');
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', d.id, 'status', d.status, 'fee', d.fee, 'assigned_at', d.assigned_at,
             'delivered_at', d.delivered_at,
             'order', jsonb_build_object('number', o.number, 'customer_name', o.customer_name,
                        'customer_phone', o.customer_phone, 'address', o.address, 'total', o.total,
                        'payment_method', o.payment_method, 'payment_status', o.payment_status,
                        'change_for', o.change_for, 'notes', o.notes, 'status', o.status))
           order by d.assigned_at desc)
      from public.deliveries d
      join public.couriers c on c.id = d.courier_id
      join public.orders o on o.id = d.order_id
     where d.tenant_id = p_tenant and c.tenant_user_id = v_member
       and (d.status in ('assigned','picked_up') or d.assigned_at > now() - interval '2 days')), '[]'::jsonb);
end $$;

create or replace function public.courier_update_delivery(p_delivery uuid, p_status text, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v_d public.deliveries; v_mine boolean; v_o public.orders;
begin
  select * into v_d from public.deliveries where id = p_delivery for update;
  if v_d.id is null then raise exception 'Entrega não encontrada' using errcode = 'P0002'; end if;
  select exists (select 1 from public.couriers c where c.id = v_d.courier_id
                   and c.tenant_user_id = private.member_id(v_d.tenant_id)) into v_mine;
  if v_mine then
    perform private.require_can(v_d.tenant_id, 'deliveries.update_own');
  else
    perform private.require_can(v_d.tenant_id, 'deliveries.manage');
  end if;
  if not ((v_d.status = 'assigned' and p_status in ('picked_up','failed'))
       or (v_d.status = 'picked_up' and p_status in ('delivered','failed'))) then
    raise exception 'Transição inválida: % → %', v_d.status, p_status using errcode = '22023';
  end if;
  update public.deliveries set status = p_status, notes = coalesce(p_note, notes),
         picked_up_at = case when p_status = 'picked_up' then now() else picked_up_at end,
         delivered_at = case when p_status = 'delivered' then now() else delivered_at end
   where id = p_delivery;

  -- reflete no pedido (como sistema, registrando o autor no histórico)
  select * into v_o from public.orders where id = v_d.order_id for update;
  perform set_config('ordena.status_note', coalesce(p_note, ''), true);
  if p_status = 'picked_up' and v_o.status in ('confirmed','preparing','ready') then
    update public.orders set status = 'out_for_delivery' where id = v_o.id;
  elsif p_status = 'delivered' and v_o.status <> 'cancelled' then
    update public.orders set status = 'delivered' where id = v_o.id;
  end if;
end $$;

revoke all on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated, service_role;
grant execute on function private.has_feature(uuid, text) to anon;
