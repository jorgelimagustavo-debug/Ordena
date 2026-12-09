-- =============================================================================
-- ORDENA — Migration 0023: assistente de criação de loja (etapa 5 do redesign)
-- -----------------------------------------------------------------------------
--  * create_tenant (cadastro self-service) ganha p_segment e passa a criar a loja
--    EM PREPARAÇÃO (storefront_published = false) com o progresso do assistente.
--    admin_create_tenant e sim_create_tenant NÃO mudam (continuam publicadas).
--    Lojas existentes NÃO são alteradas (sem backfill).
--  * storefront_readiness(tenant): o que falta para publicar (mesma regra no painel e no servidor).
--  * publish_storefront(tenant): publica, só com settings.edit e sem pendências.
--  * get_storefront_preview(slug): o cardápio completo da loja em preparação para a equipe
--    da própria loja (settings.view), marcado como prévia. Pedidos continuam recusados
--    pelo gatilho orders_storefront_published.
--  * get_storefront: corpo movido para private.storefront_payload, saída idêntica.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Vitrine: corpo compartilhado entre a vitrine pública e a prévia da equipe
-- ---------------------------------------------------------------------------
create or replace function private.storefront_payload(p_tenant uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare
  v_t public.tenants;
  v_s public.tenant_settings;
  v_result jsonb;
begin
  select * into v_t from public.tenants where id = p_tenant;
  select * into v_s from public.tenant_settings where tenant_id = v_t.id;
  select jsonb_build_object(
    'tenant', jsonb_build_object('id', v_t.id, 'slug', v_t.slug, 'name', v_t.name,
                                 'whatsapp_enabled', private.store_whatsapp(v_t) is not null,
                                 'is_test', v_t.is_test),
    'settings', jsonb_build_object(
        'description', v_s.description, 'logo_path', v_s.logo_path, 'cover_path', v_s.cover_path,
        'primary_color', v_s.primary_color, 'segment', v_s.segment, 'address_line', v_s.address_line,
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
          from public.delivery_zones z where z.tenant_id = v_t.id and z.is_active), '[]'::jsonb),
    -- Mais vendidos: só a ordem dos produtos (sem quantidades, valores ou clientes), últimos 60 dias,
    -- pedidos não cancelados, mínimo de 3 pedidos distintos por produto.
    'best_sellers', coalesce((
        select jsonb_agg(x.product_id order by x.qty desc, x.product_id)
          from (select oi.product_id, sum(oi.quantity) qty
                  from public.order_items oi
                  join public.orders o on o.tenant_id = oi.tenant_id and o.id = oi.order_id
                  join public.products p on p.tenant_id = oi.tenant_id and p.id = oi.product_id and p.is_active
                 where oi.tenant_id = v_t.id and o.created_at > now() - interval '60 days' and o.status <> 'cancelled'
                 group by oi.product_id
                having count(distinct oi.order_id) >= 3
                 order by qty desc, oi.product_id
                 limit 6) x), '[]'::jsonb)
  ) into v_result;
  return v_result;
end $function$;
revoke all on function private.storefront_payload(uuid) from public, anon, authenticated;

create or replace function public.get_storefront(p_slug text)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare
  v_t public.tenants;
  v_s public.tenant_settings;
begin
  select * into v_t from public.tenants where slug = lower(p_slug);
  if v_t.id is null or v_t.status <> 'active' or not private.has_feature(v_t.id, 'digital_menu') then
    return null;
  end if;
  select * into v_s from public.tenant_settings where tenant_id = v_t.id;
  -- Loja em preparação (assistente de criação ainda não concluído): só o nome, sem cardápio.
  if not coalesce(v_s.storefront_published, true) then
    return jsonb_build_object('preparing', true,
      'tenant', jsonb_build_object('slug', v_t.slug, 'name', v_t.name, 'is_test', v_t.is_test));
  end if;
  return private.storefront_payload(v_t.id);
end $function$;

-- Prévia da loja em preparação, só para a equipe da própria loja (settings.view).
create or replace function public.get_storefront_preview(p_slug text)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare
  v_t public.tenants;
  v_published boolean;
begin
  if auth.uid() is null then raise exception 'Autenticação necessária' using errcode = '42501'; end if;
  select * into v_t from public.tenants where slug = lower(p_slug);
  if v_t.id is null or v_t.status <> 'active' or not private.has_feature(v_t.id, 'digital_menu') then
    return null;
  end if;
  perform private.require_permission(v_t.id, 'settings.view');
  select storefront_published into v_published from public.tenant_settings where tenant_id = v_t.id;
  return private.storefront_payload(v_t.id)
         || jsonb_build_object('preview', true, 'published', coalesce(v_published, true));
end $function$;

-- ---------------------------------------------------------------------------
-- Prontidão e publicação
-- ---------------------------------------------------------------------------
-- Pendências que impedem publicar (códigos estáveis; o painel traduz).
create or replace function private.storefront_missing(p_tenant uuid)
returns text[] language sql stable security definer set search_path = '' as $$
  select array_remove(array[
    case when not exists (select 1 from public.products p where p.tenant_id = p_tenant and p.is_active)
          and not exists (select 1 from public.combos c where c.tenant_id = p_tenant and c.is_active)
         then 'menu' end,
    case when not coalesce(s.accepts_delivery or s.accepts_pickup, false) then 'fulfillment' end,
    case when coalesce(cardinality(s.payment_methods), 0) = 0 then 'payment' end
  ], null)
  from public.tenant_settings s where s.tenant_id = p_tenant;
$$;
revoke all on function private.storefront_missing(uuid) from public, anon, authenticated;

create or replace function public.storefront_readiness(p_tenant uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_s public.tenant_settings;
begin
  perform private.require_permission(p_tenant, 'settings.view');
  select * into v_s from public.tenant_settings where tenant_id = p_tenant;
  return jsonb_build_object(
    'published', v_s.storefront_published,
    'missing', to_jsonb(coalesce(private.storefront_missing(p_tenant), '{}')),
    'onboarding', v_s.onboarding);
end $$;

create or replace function public.publish_storefront(p_tenant uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_missing text[];
  v_status text;
begin
  perform private.require_permission(p_tenant, 'settings.edit');
  select status into v_status from public.tenants where id = p_tenant;
  if v_status is distinct from 'active' then
    raise exception 'A loja precisa estar ativa para ser publicada.' using errcode = 'P0403';
  end if;
  v_missing := private.storefront_missing(p_tenant);
  if cardinality(v_missing) > 0 then
    raise exception using errcode = 'P0422',
      message = 'Ainda falta concluir itens obrigatórios antes de publicar.',
      detail = jsonb_build_object('code', 'storefront_not_ready', 'missing', to_jsonb(v_missing))::text;
  end if;
  update public.tenant_settings
     set storefront_published = true,
         onboarding = coalesce(onboarding, '{}'::jsonb)
                      || jsonb_build_object('completed_at', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
   where tenant_id = p_tenant and not storefront_published;
  return jsonb_build_object('published', true);
end $$;

-- ---------------------------------------------------------------------------
-- Cadastro self-service: loja nasce em preparação, com o segmento escolhido
-- ---------------------------------------------------------------------------
drop function if exists public.create_tenant(text, text, text, text);
create or replace function public.create_tenant(p_name text, p_slug text, p_whatsapp text default null,
                                                p_plan_code text default null, p_segment text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_count int;
  v_max int := coalesce((private.setting('max_tenants_per_owner'))::text::int, 1);
  v_tenant uuid;
begin
  if v_uid is null then raise exception 'Autenticação necessária' using errcode = '42501'; end if;
  if p_segment is not null and p_segment not in ('pizzaria','hamburgueria','restaurante','sorveteria','cafeteria','outro') then
    raise exception 'Tipo de estabelecimento inválido' using errcode = '22023';
  end if;
  select count(*) into v_count from public.tenants where owner_user_id = v_uid and not is_test;
  if v_count >= v_max and not private.is_platform_admin() then
    raise exception 'Limite de estabelecimentos por conta atingido (%).', v_max using errcode = 'P0402';
  end if;
  insert into public.profiles(id) values (v_uid) on conflict do nothing;
  v_tenant := private.provision_tenant(p_name, lower(p_slug), v_uid,
           coalesce(p_plan_code, private.setting('signup_plan_code') #>> '{}', 'basic'),
           p_whatsapp, false);
  -- Etapa 1 do assistente concluída: a loja fica em preparação até a revisão final.
  update public.tenant_settings
     set storefront_published = false,
         segment = p_segment,
         onboarding = jsonb_build_object('v', 1, 'step', 2, 'done', jsonb_build_array('basics'))
   where tenant_id = v_tenant;
  return v_tenant;
end $$;

grant execute on function public.create_tenant(text, text, text, text, text) to authenticated, service_role;
grant execute on function public.get_storefront_preview(text) to authenticated, service_role;
grant execute on function public.storefront_readiness(uuid) to authenticated, service_role;
grant execute on function public.publish_storefront(uuid) to authenticated, service_role;
revoke execute on function public.create_tenant(text, text, text, text, text) from public, anon;
revoke execute on function public.get_storefront_preview(text) from public, anon;
revoke execute on function public.storefront_readiness(uuid) from public, anon;
revoke execute on function public.publish_storefront(uuid) from public, anon;
