-- =============================================================================
-- ORDENA — Migration 0022: base do redesign da loja (etapa 1)
-- Somente acréscimos. Lojas existentes continuam publicadas e com o mesmo cardápio.
--  * tenant_settings: segment, onboarding (progresso do assistente), storefront_published
--    (padrão true: só o assistente novo cria lojas "em preparação"), welcome_message(+hash)
--  * pedidos da loja pública recusados enquanto a loja estiver em preparação
--  * get_storefront: + settings.segment, + best_sellers, + resposta "preparing"
--  * storage_assets: o caminho do arquivo precisa estar na pasta da própria loja
-- =============================================================================

alter table public.tenant_settings
  add column if not exists segment text
    check (segment in ('pizzaria','hamburgueria','restaurante','sorveteria','cafeteria','outro')),
  add column if not exists onboarding jsonb not null default '{}'::jsonb
    check (jsonb_typeof(onboarding) = 'object' and pg_column_size(onboarding) <= 4096),
  add column if not exists storefront_published boolean not null default true,
  add column if not exists welcome_message text check (length(welcome_message) <= 4000),
  add column if not exists welcome_message_hash text check (length(welcome_message_hash) <= 128);

comment on column public.tenant_settings.storefront_published is
  'false = loja em preparação (assistente de criação não concluído): vitrine sem cardápio e sem pedidos online';
comment on column public.tenant_settings.welcome_message is
  'Mensagem de boas-vindas editada pelo lojista; null = gerada automaticamente com os dados da loja';
comment on column public.tenant_settings.welcome_message_hash is
  'Impressão dos dados da loja quando a mensagem foi editada; diferente da atual = dados mudaram depois da edição';

-- Pedido online em loja não publicada é recusado no banco (pedido manual da equipe continua permitido).
create or replace function private.guard_storefront_published()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.source = 'storefront' and exists (
       select 1 from public.tenant_settings s
        where s.tenant_id = new.tenant_id and not s.storefront_published) then
    raise exception 'Esta loja ainda está em preparação e não recebe pedidos online' using errcode = 'P0403';
  end if;
  return new;
end $$;
revoke all on function private.guard_storefront_published() from public, anon, authenticated;
drop trigger if exists orders_storefront_published on public.orders;
create trigger orders_storefront_published before insert on public.orders
  for each row execute function private.guard_storefront_published();

-- Registro de arquivo só na pasta da própria loja (<tenant_id>/...).
drop policy if exists storage_assets_insert on public.storage_assets;
create policy storage_assets_insert on public.storage_assets for insert to authenticated
  with check ((private.has_permission(tenant_id, 'products.edit') or private.has_permission(tenant_id, 'settings.edit'))
              and split_part(path, '/', 1) = tenant_id::text);

create or replace function public.get_storefront(p_slug text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  -- Loja em preparação (assistente de criação ainda não concluído): só o nome, sem cardápio.
  if not coalesce(v_s.storefront_published, true) then
    return jsonb_build_object('preparing', true,
      'tenant', jsonb_build_object('slug', v_t.slug, 'name', v_t.name, 'is_test', v_t.is_test));
  end if;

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
