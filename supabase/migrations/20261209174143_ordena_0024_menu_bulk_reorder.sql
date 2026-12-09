-- =============================================================================
-- ORDENA — Migration 0024: edição em massa e reordenação do cardápio (etapa 6)
-- Só funções novas; nenhuma tabela, coluna, política ou função existente muda.
-- * bulk_update_products: ativar, desativar, destacar, tirar destaque, mover de
--   categoria e ajustar preço (com prévia calculada no servidor). NÃO exclui:
--   excluir continua individual e com confirmação. Pedidos antigos guardam nome e
--   preço congelados em order_items, então nada disso altera o histórico.
-- * reorder_categories / reorder_products: grava a ordem exibida no painel.
-- Permissão products.edit + recurso do plano (require_can), loja ativa, tudo
-- filtrado por tenant_id (as funções são security definer).
-- =============================================================================

-- Cálculo dos novos valores (sem gravar): usado pela prévia e pela aplicação.
create or replace function private.bulk_product_calc(p_tenant uuid, p_ids uuid[], p_action text,
                                                     p_cat uuid, p_mode text, p_amount numeric)
returns table (id uuid, name text, price numeric, new_price numeric, is_active boolean, new_active boolean,
               is_featured boolean, new_featured boolean, category_id uuid, new_category uuid,
               sort_order int, new_sort int)
language sql stable security definer set search_path = '' as $$
  with base as (
    select p.*, row_number() over (order by p.sort_order, p.name, p.id) as rn
      from public.products p
     where p.tenant_id = p_tenant and p.id = any(p_ids)
  ), tail as (
    select coalesce(max(x.sort_order), 0) as mx
      from public.products x
     where x.tenant_id = p_tenant and x.category_id is not distinct from p_cat and not (x.id = any(p_ids))
  )
  select b.id, b.name, b.price,
         case when p_action = 'price' then
           case p_mode when 'percent' then round(b.price * (1 + p_amount / 100), 2)
                       when 'amount'  then round(b.price + p_amount, 2)
                       else round(p_amount, 2) end
         else b.price end,
         b.is_active,
         case p_action when 'activate' then true when 'deactivate' then false else b.is_active end,
         b.is_featured,
         case p_action when 'feature' then true when 'unfeature' then false else b.is_featured end,
         b.category_id,
         case when p_action = 'move' then p_cat else b.category_id end,
         b.sort_order,
         -- produto movido vai para o fim da categoria de destino, na ordem em que estava
         case when p_action = 'move' and b.category_id is distinct from p_cat
              then (select mx from tail) + 10 * b.rn::int else b.sort_order end
    from base b
$$;
revoke all on function private.bulk_product_calc(uuid, uuid[], text, uuid, text, numeric) from public, anon, authenticated;

create or replace function private.require_active_tenant(p_tenant uuid)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.tenants where id = p_tenant and status = 'active') then
    raise exception using errcode = 'P0403', message = 'Loja indisponível para alterações.';
  end if;
end $$;
revoke all on function private.require_active_tenant(uuid) from public, anon, authenticated;

create or replace function public.bulk_update_products(p_tenant uuid, p_ids uuid[], p_action text,
                                                       p_value jsonb default '{}'::jsonb,
                                                       p_dry_run boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_ids uuid[];
  v_n int;
  v_found int;
  v_cat uuid;
  v_mode text;
  v_amount numeric;
  v_items jsonb;
  v_before jsonb;
  v_changed int;
begin
  if auth.uid() is null then
    raise exception using errcode = '42501', message = 'Faça login para continuar.';
  end if;
  perform private.require_can(p_tenant, 'products.edit');
  perform private.require_active_tenant(p_tenant);

  v_ids := array(select distinct u from unnest(coalesce(p_ids, '{}')) u where u is not null);
  v_n := cardinality(v_ids);
  if v_n = 0 or v_n > 500 then
    raise exception using errcode = '22023', message = 'Selecione de 1 a 500 produtos.';
  end if;
  if p_action is null or p_action not in ('activate','deactivate','feature','unfeature','move','price') then
    raise exception using errcode = '22023', message = 'Ação em massa inválida.';
  end if;
  p_value := coalesce(p_value, '{}'::jsonb);

  if p_action = 'move' then
    if nullif(p_value->>'category_id', '') is not null then
      begin v_cat := (p_value->>'category_id')::uuid;
      exception when others then raise exception using errcode = '22023', message = 'Categoria inválida.'; end;
      if not exists (select 1 from public.categories c where c.tenant_id = p_tenant and c.id = v_cat) then
        raise exception using errcode = '22023', message = 'Categoria inválida.';
      end if;
    end if;
  elsif p_action = 'price' then
    v_mode := p_value->>'mode';
    begin v_amount := (p_value->>'value')::numeric;
    exception when others then v_amount := null; end;
    if v_mode is null or v_mode not in ('percent','amount','set') or v_amount is null
       or (v_mode = 'percent' and (v_amount < -90 or v_amount > 300 or v_amount = 0))
       or (v_mode = 'amount' and (abs(v_amount) > 100000 or v_amount = 0))
       or (v_mode = 'set' and (v_amount < 0 or v_amount > 100000)) then
      raise exception using errcode = '22023', message = 'Ajuste de preço inválido.';
    end if;
  end if;

  -- trava as linhas e exige que todas sejam desta loja (nada é aplicado pela metade)
  select count(*) into v_found from (
    select 1 from public.products p where p.tenant_id = p_tenant and p.id = any(v_ids) for update
  ) s;
  if v_found <> v_n then
    raise exception using errcode = '22023', message = 'Alguns produtos não foram encontrados nesta loja. Recarregue a página.';
  end if;

  if p_action = 'price' then
    if exists (select 1 from private.bulk_product_calc(p_tenant, v_ids, p_action, v_cat, v_mode, v_amount) c
                where c.new_price < 0 or c.new_price > 100000) then
      raise exception using errcode = '22023',
        message = 'O ajuste deixaria algum preço negativo ou acima de R$ 100.000,00.';
    end if;
  end if;

  if p_dry_run then
    select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'price', c.price, 'new_price', c.new_price)
                              order by c.name), '[]')
      into v_items
      from private.bulk_product_calc(p_tenant, v_ids, p_action, v_cat, v_mode, v_amount) c;
    return jsonb_build_object('dry_run', true, 'count', v_n, 'items', v_items);
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'price', c.price, 'is_active', c.is_active,
                                               'is_featured', c.is_featured, 'category_id', c.category_id,
                                               'sort_order', c.sort_order)), '[]')
    into v_before
    from private.bulk_product_calc(p_tenant, v_ids, p_action, v_cat, v_mode, v_amount) c
   where (c.new_price, c.new_active, c.new_featured, c.new_category, c.new_sort)
         is distinct from (c.price, c.is_active, c.is_featured, c.category_id, c.sort_order);

  update public.products p
     set price = c.new_price, is_active = c.new_active, is_featured = c.new_featured,
         category_id = c.new_category, sort_order = c.new_sort
    from private.bulk_product_calc(p_tenant, v_ids, p_action, v_cat, v_mode, v_amount) c
   where p.tenant_id = p_tenant and p.id = c.id
     and (c.new_price, c.new_active, c.new_featured, c.new_category, c.new_sort)
         is distinct from (c.price, c.is_active, c.is_featured, c.category_id, c.sort_order);
  get diagnostics v_changed = row_count;

  if v_changed > 0 then
    insert into public.audit_logs(tenant_id, actor_user_id, action, entity, entity_id, before, after)
    values (p_tenant, auth.uid(), 'bulk_update', 'products', null, v_before,
            jsonb_build_object('action', p_action, 'value', p_value, 'selected', v_n, 'changed', v_changed));
  end if;
  return jsonb_build_object('selected', v_n, 'changed', v_changed);
end $$;

-- Ordem completa: a lista precisa ter exatamente os itens atuais (evita sobrescrever
-- uma mudança feita em outra aba/aparelho; nesse caso pede para recarregar).
create or replace function public.reorder_categories(p_tenant uuid, p_ids uuid[])
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_n int; v_changed int; v_before jsonb;
begin
  if auth.uid() is null then
    raise exception using errcode = '42501', message = 'Faça login para continuar.';
  end if;
  perform private.require_can(p_tenant, 'products.edit');
  perform private.require_active_tenant(p_tenant);
  v_n := coalesce(cardinality(p_ids), 0);
  perform 1 from public.categories c where c.tenant_id = p_tenant for update;
  if v_n = 0 or v_n <> (select count(distinct u) from unnest(p_ids) u where u is not null)
     or v_n <> (select count(*) from public.categories c where c.tenant_id = p_tenant)
     or v_n <> (select count(*) from public.categories c where c.tenant_id = p_tenant and c.id = any(p_ids)) then
    raise exception using errcode = '40001', message = 'O cardápio foi alterado em outro lugar. Recarregue a página.';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'sort_order', c.sort_order)), '[]') into v_before
    from public.categories c where c.tenant_id = p_tenant;
  update public.categories c set sort_order = o.ord::int * 10
    from unnest(p_ids) with ordinality o(id, ord)
   where c.tenant_id = p_tenant and c.id = o.id and c.sort_order is distinct from o.ord::int * 10;
  get diagnostics v_changed = row_count;
  if v_changed > 0 then
    insert into public.audit_logs(tenant_id, actor_user_id, action, entity, entity_id, before, after)
    values (p_tenant, auth.uid(), 'reorder', 'categories', null, v_before, jsonb_build_object('order', to_jsonb(p_ids)));
  end if;
  return jsonb_build_object('changed', v_changed);
end $$;

-- p_category nulo = produtos sem categoria
create or replace function public.reorder_products(p_tenant uuid, p_category uuid, p_ids uuid[])
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_n int; v_changed int; v_before jsonb;
begin
  if auth.uid() is null then
    raise exception using errcode = '42501', message = 'Faça login para continuar.';
  end if;
  perform private.require_can(p_tenant, 'products.edit');
  perform private.require_active_tenant(p_tenant);
  v_n := coalesce(cardinality(p_ids), 0);
  perform 1 from public.products p where p.tenant_id = p_tenant and p.category_id is not distinct from p_category for update;
  if v_n = 0 or v_n <> (select count(distinct u) from unnest(p_ids) u where u is not null)
     or v_n <> (select count(*) from public.products p where p.tenant_id = p_tenant and p.category_id is not distinct from p_category)
     or v_n <> (select count(*) from public.products p where p.tenant_id = p_tenant and p.category_id is not distinct from p_category and p.id = any(p_ids)) then
    raise exception using errcode = '40001', message = 'O cardápio foi alterado em outro lugar. Recarregue a página.';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'sort_order', p.sort_order)), '[]') into v_before
    from public.products p where p.tenant_id = p_tenant and p.category_id is not distinct from p_category;
  update public.products p set sort_order = o.ord::int * 10
    from unnest(p_ids) with ordinality o(id, ord)
   where p.tenant_id = p_tenant and p.id = o.id and p.sort_order is distinct from o.ord::int * 10;
  get diagnostics v_changed = row_count;
  if v_changed > 0 then
    insert into public.audit_logs(tenant_id, actor_user_id, action, entity, entity_id, before, after)
    values (p_tenant, auth.uid(), 'reorder', 'products', p_category::text, v_before, jsonb_build_object('order', to_jsonb(p_ids)));
  end if;
  return jsonb_build_object('changed', v_changed);
end $$;

revoke all on function public.bulk_update_products(uuid, uuid[], text, jsonb, boolean) from public, anon;
revoke all on function public.reorder_categories(uuid, uuid[]) from public, anon;
revoke all on function public.reorder_products(uuid, uuid, uuid[]) from public, anon;
grant execute on function public.bulk_update_products(uuid, uuid[], text, jsonb, boolean) to authenticated, service_role;
grant execute on function public.reorder_categories(uuid, uuid[]) to authenticated, service_role;
grant execute on function public.reorder_products(uuid, uuid, uuid[]) to authenticated, service_role;
