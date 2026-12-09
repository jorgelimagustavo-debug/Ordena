-- =============================================================================
-- ORDENA — Migration 0025: importação de cardápio por planilha (CSV/Excel), etapa 7
-- Aditiva: duas tabelas novas (rascunho) e funções novas. Nada existente muda.
-- * O arquivo é lido no navegador; só o texto das linhas chega aqui, e o servidor
--   valida e interpreta tudo de novo (preço, tamanhos de campo, quantidade).
-- * Nada vai para products/categories antes de apply_menu_import, que roda numa
--   transação só, respeita o limite do plano (gatilhos de limite existentes) e
--   nunca apaga nem altera nada além do que o dono escolheu na revisão.
-- * Anti-duplicidade: nome normalizado (minúsculas, sem acento, espaços únicos)
--   comparado com os produtos da loja (ativos e inativos) e com o próprio arquivo.
-- =============================================================================

create table public.menu_imports (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants(id) on delete cascade,
  created_by   uuid,
  source_kind  text not null check (source_kind in ('csv','xlsx')),
  file_name    text not null check (length(file_name) between 1 and 200),
  status       text not null default 'review' check (status in ('review','applied','cancelled')),
  total_rows   int not null default 0,
  skipped_rows int not null default 0,
  result       jsonb,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  finished_at  timestamptz,
  unique (tenant_id, id)
);
create index menu_imports_tenant_idx on public.menu_imports(tenant_id, created_at desc);

create table public.menu_import_items (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references public.tenants(id) on delete cascade,
  import_id         uuid not null,
  row_number        int not null,
  category          text check (category is null or length(category) between 1 and 80),
  name              text not null check (length(name) between 1 and 120),
  description       text check (description is null or length(description) <= 1000),
  price             numeric(12,2) check (price is null or price between 0 and 100000),
  price_text        text,
  raw               jsonb not null default '{}'::jsonb,
  issues            text[] not null default '{}',
  decision          text not null default 'create' check (decision in ('create','skip','update')),
  duplicate_of      uuid,
  duplicate_in_file boolean not null default false,
  allow_duplicate   boolean not null default false,
  unique (tenant_id, id),
  foreign key (tenant_id, import_id) references public.menu_imports(tenant_id, id) on delete cascade,
  foreign key (tenant_id, duplicate_of) references public.products(tenant_id, id) on delete set null (duplicate_of)
);
create index menu_import_items_import_idx on public.menu_import_items(import_id, row_number);

alter table public.menu_imports enable row level security;
alter table public.menu_import_items enable row level security;
-- leitura pela equipe que pode cadastrar produtos; escrita só pelas funções abaixo
create policy menu_imports_select on public.menu_imports for select to authenticated
  using (private.has_permission(tenant_id, 'products.create'));
create policy menu_import_items_select on public.menu_import_items for select to authenticated
  using (private.has_permission(tenant_id, 'products.create'));
revoke insert, update, delete, truncate on public.menu_imports, public.menu_import_items from anon, authenticated;
revoke all on public.menu_imports, public.menu_import_items from anon;

-- ---------------------------------------------------------------------------
-- Auxiliares
-- ---------------------------------------------------------------------------
create or replace function private.norm_name(p text)
returns text language sql immutable set search_path = '' as $$
  select nullif(regexp_replace(trim(translate(lower(coalesce(p, '')),
           'áàâãäåéèêëíìîïóòôõöúùûüçñý', 'aaaaaaeeeeiiiiooooouuuucny')), '\s+', ' ', 'g'), '');
$$;

-- Texto de célula: só string/número/booleano, sem caracteres de controle, espaços únicos, com teto.
create or replace function private.cell_text(p jsonb, p_max int)
returns text language sql immutable set search_path = '' as $$
  select nullif(left(regexp_replace(trim(regexp_replace(
           case when jsonb_typeof(p) in ('string','number','boolean') then p #>> '{}' else '' end,
           '[[:cntrl:]]', ' ', 'g')), '\s+', ' ', 'g'), p_max), '');
$$;

-- Preço: número da planilha ou texto no formato brasileiro ("R$ 1.234,56", "12,5", "12.50").
-- Vazio -> null; inválido ou fora de 0..100000 -> 'NaN'.
create or replace function private.parse_price(p jsonb)
returns numeric language plpgsql immutable set search_path = '' as $$
declare s text; v numeric;
begin
  if p is null or jsonb_typeof(p) = 'null' then return null; end if;
  if jsonb_typeof(p) = 'number' then
    v := (p #>> '{}')::numeric;
  elsif jsonb_typeof(p) = 'string' then
    s := regexp_replace(p #>> '{}', '(R\$|r\$|\s)', '', 'g');
    if s = '' then return null; end if;
    if s !~ '^[0-9.,]+$' then return 'NaN'; end if;
    if s like '%,%' then
      if length(s) - length(replace(s, ',', '')) > 1 then return 'NaN'; end if;
      s := replace(replace(s, '.', ''), ',', '.');
    elsif s ~ '^[0-9]{1,3}(\.[0-9]{3})+$' then
      s := replace(s, '.', '');
    end if;
    if s !~ '^[0-9]+(\.[0-9]+)?$' then return 'NaN'; end if;
    v := s::numeric;
  else
    return 'NaN';
  end if;
  if v < 0 or v > 100000 then return 'NaN'; end if;
  return round(v, 2);
end $$;

-- Recalcula duplicados e pendências do rascunho (não muda decisões).
create or replace function private.menu_import_refresh(p_import uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_tenant uuid;
begin
  select tenant_id into v_tenant from public.menu_imports where id = p_import;
  update public.menu_import_items i set
    duplicate_of = (select p.id from public.products p
                     where p.tenant_id = v_tenant and private.norm_name(p.name) = private.norm_name(i.name)
                     order by p.is_active desc, p.created_at, p.id limit 1),
    duplicate_in_file = exists (select 1 from public.menu_import_items j
                                 where j.import_id = i.import_id and j.row_number < i.row_number
                                   and private.norm_name(j.name) = private.norm_name(i.name))
   where i.import_id = p_import;
  update public.menu_import_items i set issues = array_remove(array[
      case when i.price is null and i.price_text is null then 'missing_price' end,
      case when i.price is null and i.price_text is not null then 'invalid_price' end,
      case when i.duplicate_of is not null then 'duplicate_existing' end,
      case when i.duplicate_in_file then 'duplicate_in_file' end
    ]::text[], null)
   where i.import_id = p_import;
end $$;

create or replace function private.menu_import_preview(p_import uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  with imp as (select * from public.menu_imports where id = p_import),
  it as (select * from public.menu_import_items where import_id = p_import),
  newcats as (
    select distinct private.norm_name(it.category) k from it
     where it.decision = 'create' and it.category is not null
       and not exists (select 1 from public.categories c, imp
                        where c.tenant_id = imp.tenant_id and private.norm_name(c.name) = private.norm_name(it.category))
  )
  select jsonb_build_object(
    'status', imp.status,
    'create', (select count(*) from it where decision = 'create'),
    'update', (select count(*) from it where decision = 'update'),
    'skip', (select count(*) from it where decision = 'skip'),
    'skipped_rows', imp.skipped_rows,
    'total_rows', imp.total_rows,
    'missing_price', (select count(*) from it where decision in ('create','update') and price is null),
    'unconfirmed_duplicates', (select count(*) from it where decision = 'create' and not allow_duplicate
                                  and (duplicate_of is not null or duplicate_in_file)),
    'invalid_updates', (select count(*) from it where decision = 'update' and duplicate_of is null),
    'new_categories', (select count(*) from newcats),
    'products_used', (select count(*) from public.products p where p.tenant_id = imp.tenant_id),
    'products_max', private.limit_of(imp.tenant_id, 'max_products'),
    'categories_used', (select count(*) from public.categories c where c.tenant_id = imp.tenant_id),
    'categories_max', private.limit_of(imp.tenant_id, 'max_categories'))
  from imp;
$$;

revoke all on function private.norm_name(text) from public, anon, authenticated;
revoke all on function private.cell_text(jsonb, int) from public, anon, authenticated;
revoke all on function private.parse_price(jsonb) from public, anon, authenticated;
revoke all on function private.menu_import_refresh(uuid) from public, anon, authenticated;
revoke all on function private.menu_import_preview(uuid) from public, anon, authenticated;

-- Acrescenta ao resumo se cabe no plano e se pode ser aplicado.
create or replace function private.menu_import_summary(p_import uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare s jsonb; v_fits_p boolean; v_fits_c boolean;
begin
  s := private.menu_import_preview(p_import);
  v_fits_p := (s->>'products_max')::int = -1
              or (s->>'products_used')::int + (s->>'create')::int <= (s->>'products_max')::int;
  v_fits_c := (s->>'categories_max')::int = -1
              or (s->>'categories_used')::int + (s->>'new_categories')::int <= (s->>'categories_max')::int;
  return s || jsonb_build_object('fits_products', v_fits_p, 'fits_categories', v_fits_c,
    'ready', s->>'status' = 'review' and (s->>'create')::int + (s->>'update')::int > 0
             and (s->>'missing_price')::int = 0 and (s->>'unconfirmed_duplicates')::int = 0
             and (s->>'invalid_updates')::int = 0 and v_fits_p and v_fits_c);
end $$;
revoke all on function private.menu_import_summary(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- RPCs
-- ---------------------------------------------------------------------------
create or replace function public.create_menu_import(p_tenant uuid, p_kind text, p_file_name text, p_rows jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_n int;
  v_file text;
begin
  if auth.uid() is null then
    raise exception using errcode = '42501', message = 'Faça login para continuar.';
  end if;
  perform private.require_can(p_tenant, 'products.create');
  perform private.require_active_tenant(p_tenant);
  if p_kind is null or p_kind not in ('csv','xlsx') then
    raise exception using errcode = '22023', message = 'Formato de arquivo não suportado. Use CSV ou Excel (.xlsx).';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception using errcode = '22023', message = 'Planilha inválida.';
  end if;
  v_n := jsonb_array_length(p_rows);
  if v_n = 0 or v_n > 1000 then
    raise exception using errcode = '22023', message = 'A planilha precisa ter de 1 a 1.000 linhas de produtos.';
  end if;
  if exists (select 1 from jsonb_array_elements(p_rows) e where jsonb_typeof(e) <> 'object') then
    raise exception using errcode = '22023', message = 'Planilha inválida.';
  end if;
  -- só o nome do arquivo, sem caminho nem caracteres de controle
  v_file := coalesce(private.cell_text(to_jsonb(regexp_replace(coalesce(p_file_name, ''), '^.*[\\/]', '')), 200), 'planilha');

  -- rascunhos esquecidos expiram em 7 dias; limites contra abuso
  update public.menu_imports set status = 'cancelled', finished_at = now(), updated_at = now(),
         result = jsonb_build_object('reason', 'expired')
   where tenant_id = p_tenant and status = 'review' and created_at < now() - interval '7 days';
  if (select count(*) from public.menu_imports where tenant_id = p_tenant and status = 'review') >= 5 then
    raise exception using errcode = 'P0429', message = 'Há 5 importações aguardando revisão. Conclua ou cancele uma antes de enviar outra.';
  end if;
  if (select count(*) from public.menu_imports where tenant_id = p_tenant and created_at > now() - interval '1 day') >= 20 then
    raise exception using errcode = 'P0429', message = 'Limite de 20 importações por dia atingido. Tente amanhã.';
  end if;

  insert into public.menu_imports(tenant_id, created_by, source_kind, file_name, total_rows)
  values (p_tenant, auth.uid(), p_kind, v_file, v_n) returning id into v_id;

  insert into public.menu_import_items(tenant_id, import_id, row_number, category, name, description, price, price_text, raw)
  select p_tenant, v_id, r.ord::int,
         private.cell_text(r.e->'category', 80),
         private.cell_text(r.e->'name', 120),
         private.cell_text(r.e->'description', 1000),
         nullif(private.parse_price(r.e->'price'), 'NaN'),
         private.cell_text(r.e->'price', 40),
         jsonb_build_object('category', private.cell_text(r.e->'category', 200), 'name', private.cell_text(r.e->'name', 200),
                            'description', private.cell_text(r.e->'description', 1000), 'price', private.cell_text(r.e->'price', 40))
    from jsonb_array_elements(p_rows) with ordinality r(e, ord)
   where private.cell_text(r.e->'name', 120) is not null;
  get diagnostics v_n = row_count;
  if v_n = 0 then
    raise exception using errcode = '22023', message = 'Nenhuma linha com nome de produto foi encontrada. Confira a coluna do nome.';
  end if;
  update public.menu_imports set skipped_rows = total_rows - v_n where id = v_id;

  perform private.menu_import_refresh(v_id);
  -- padrão seguro: duplicados ficam como "ignorar" até o dono decidir
  update public.menu_import_items set decision = 'skip'
   where import_id = v_id and (duplicate_of is not null or duplicate_in_file);

  insert into public.audit_logs(tenant_id, actor_user_id, action, entity, entity_id, after)
  values (p_tenant, auth.uid(), 'import_created', 'menu_imports', v_id::text,
          jsonb_build_object('kind', p_kind, 'file_name', v_file, 'rows', jsonb_array_length(p_rows), 'items', v_n));
  return v_id;
end $$;

create or replace function public.update_menu_import_item(p_item uuid, p_patch jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_it public.menu_import_items;
  v_imp public.menu_imports;
  v_name text; v_cat text; v_desc text; v_price numeric; v_dec text;
begin
  if auth.uid() is null then
    raise exception using errcode = '42501', message = 'Faça login para continuar.';
  end if;
  select * into v_it from public.menu_import_items where id = p_item;
  if v_it.id is null then
    raise exception using errcode = '42501', message = 'Você não tem permissão para executar esta ação.';
  end if;
  perform private.require_can(v_it.tenant_id, 'products.create');
  perform private.require_active_tenant(v_it.tenant_id);
  select * into v_imp from public.menu_imports where id = v_it.import_id for update;
  if v_imp.status <> 'review' then
    raise exception using errcode = '22023', message = 'Esta importação já foi concluída ou cancelada.';
  end if;
  p_patch := coalesce(p_patch, '{}'::jsonb);
  if jsonb_typeof(p_patch) <> 'object' then
    raise exception using errcode = '22023', message = 'Alteração inválida.';
  end if;

  if p_patch ? 'name' then
    v_name := private.cell_text(p_patch->'name', 120);
    if v_name is null then raise exception using errcode = '22023', message = 'O nome não pode ficar vazio.'; end if;
    update public.menu_import_items set name = v_name where id = p_item;
  end if;
  if p_patch ? 'category' then
    v_cat := private.cell_text(p_patch->'category', 80);
    update public.menu_import_items set category = v_cat where id = p_item;
  end if;
  if p_patch ? 'description' then
    v_desc := private.cell_text(p_patch->'description', 1000);
    update public.menu_import_items set description = v_desc where id = p_item;
  end if;
  if p_patch ? 'price' then
    v_price := private.parse_price(p_patch->'price');
    if v_price = 'NaN' then raise exception using errcode = '22023', message = 'Preço inválido. Use, por exemplo, 29,90.'; end if;
    update public.menu_import_items set price = v_price, price_text = private.cell_text(p_patch->'price', 40) where id = p_item;
  end if;
  perform private.menu_import_refresh(v_it.import_id);
  select * into v_it from public.menu_import_items where id = p_item;

  if p_patch ? 'decision' then
    v_dec := p_patch->>'decision';
    if v_dec is null or v_dec not in ('create','skip','update') then
      raise exception using errcode = '22023', message = 'Decisão inválida.';
    end if;
    if v_dec = 'update' and v_it.duplicate_of is null then
      raise exception using errcode = '22023', message = 'Só é possível atualizar o preço de um produto que já existe.';
    end if;
    update public.menu_import_items
       set decision = v_dec,
           allow_duplicate = (v_dec = 'create' and (duplicate_of is not null or duplicate_in_file))
     where id = p_item;
  elsif v_it.decision = 'update' and v_it.duplicate_of is null then
    -- o nome mudou e deixou de corresponder a um produto existente
    update public.menu_import_items set decision = 'create', allow_duplicate = false where id = p_item;
  end if;
  update public.menu_imports set updated_at = now() where id = v_it.import_id;
  select * into v_it from public.menu_import_items where id = p_item;
  return to_jsonb(v_it);
end $$;

create or replace function public.menu_import_summary(p_import uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_tenant uuid; v_status text;
begin
  if auth.uid() is null then
    raise exception using errcode = '42501', message = 'Faça login para continuar.';
  end if;
  select tenant_id, status into v_tenant, v_status from public.menu_imports where id = p_import;
  if v_tenant is null then
    raise exception using errcode = '42501', message = 'Você não tem permissão para executar esta ação.';
  end if;
  perform private.require_permission(v_tenant, 'products.create');
  -- produtos podem ter sido cadastrados ou excluídos depois do envio: recalcula duplicados
  if v_status = 'review' then perform private.menu_import_refresh(p_import); end if;
  return private.menu_import_summary(p_import);
end $$;

create or replace function public.apply_menu_import(p_import uuid, p_activate boolean default true)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_imp public.menu_imports;
  s jsonb;
  v_created int; v_updated int; v_cats int; v_skipped int;
  v_result jsonb;
begin
  if auth.uid() is null then
    raise exception using errcode = '42501', message = 'Faça login para continuar.';
  end if;
  select * into v_imp from public.menu_imports where id = p_import for update;
  if v_imp.id is null then
    raise exception using errcode = '42501', message = 'Você não tem permissão para executar esta ação.';
  end if;
  perform private.require_can(v_imp.tenant_id, 'products.create');
  perform private.require_active_tenant(v_imp.tenant_id);
  if v_imp.status <> 'review' then
    raise exception using errcode = '22023', message = 'Esta importação já foi concluída ou cancelada.';
  end if;
  if exists (select 1 from public.menu_import_items where import_id = p_import and decision = 'update') then
    perform private.require_can(v_imp.tenant_id, 'products.edit');
  end if;

  perform private.menu_import_refresh(p_import);
  s := private.menu_import_summary(p_import);
  if (s->>'create')::int + (s->>'update')::int = 0 then
    raise exception using errcode = '22023', message = 'Nenhum produto marcado para criar ou atualizar.';
  end if;
  if (s->>'missing_price')::int > 0 then
    raise exception using errcode = '22023', message = format('Informe o preço de %s produto(s) antes de importar.', s->>'missing_price');
  end if;
  if (s->>'unconfirmed_duplicates')::int > 0 or (s->>'invalid_updates')::int > 0 then
    raise exception using errcode = '40001', message = 'O cardápio mudou desde o envio: revise os itens marcados como duplicados.';
  end if;
  -- limites do plano: mensagem clara antes; os gatilhos de limite garantem de qualquer forma (tudo ou nada)
  if not (s->>'fits_products')::boolean or not (s->>'fits_categories')::boolean then
    raise exception using errcode = 'P0402',
      message = case when not (s->>'fits_products')::boolean
        then format('Limite de produtos do plano: a loja tem %s de %s e a importação criaria %s.', s->>'products_used', s->>'products_max', s->>'create')
        else format('Limite de categorias do plano: a loja tem %s de %s e a importação criaria %s.', s->>'categories_used', s->>'categories_max', s->>'new_categories') end,
      detail = jsonb_build_object('code', 'limit_reached',
        'limit', case when not (s->>'fits_products')::boolean then 'max_products' else 'max_categories' end)::text,
      hint = 'Desmarque alguns itens ou faça upgrade do plano. Nada foi importado.';
  end if;

  -- categorias novas (reaproveita pelo nome normalizado, inclusive ocultas)
  with wanted as (
    select distinct on (private.norm_name(i.category)) i.category, private.norm_name(i.category) k, i.row_number
      from public.menu_import_items i
     where i.import_id = p_import and i.decision = 'create' and i.category is not null
       and not exists (select 1 from public.categories c where c.tenant_id = v_imp.tenant_id
                        and private.norm_name(c.name) = private.norm_name(i.category))
     order by private.norm_name(i.category), i.row_number
  ), base as (select coalesce(max(sort_order), 0) mx from public.categories where tenant_id = v_imp.tenant_id)
  insert into public.categories(tenant_id, name, sort_order)
  select v_imp.tenant_id, w.category, (select mx from base) + 10 * row_number() over (order by w.row_number)
    from wanted w;
  get diagnostics v_cats = row_count;

  -- produtos novos, no fim de cada categoria, na ordem da planilha
  with src as (
    select i.*, (select c.id from public.categories c where c.tenant_id = v_imp.tenant_id
                   and private.norm_name(c.name) = private.norm_name(i.category)
                   order by c.created_at, c.id limit 1) as cat_id
      from public.menu_import_items i
     where i.import_id = p_import and i.decision = 'create'
  ), numbered as (
    select s2.*, row_number() over (partition by s2.cat_id order by s2.row_number) rn,
           (select coalesce(max(p.sort_order), 0) from public.products p
             where p.tenant_id = v_imp.tenant_id and p.category_id is not distinct from s2.cat_id) mx
      from src s2
  )
  insert into public.products(tenant_id, category_id, name, description, price, is_active, sort_order)
  select v_imp.tenant_id, n.cat_id, n.name, n.description, n.price, coalesce(p_activate, true), n.mx + 10 * n.rn::int
    from numbered n;
  get diagnostics v_created = row_count;

  -- atualizar preço dos existentes escolhidos (só o preço; nada mais muda)
  update public.products p set price = i.price
    from public.menu_import_items i
   where i.import_id = p_import and i.decision = 'update' and p.tenant_id = v_imp.tenant_id
     and p.id = i.duplicate_of and p.price is distinct from i.price;
  get diagnostics v_updated = row_count;

  select count(*) into v_skipped from public.menu_import_items where import_id = p_import and decision = 'skip';
  v_result := jsonb_build_object('created', v_created, 'updated', v_updated, 'skipped', v_skipped,
                                 'categories_created', v_cats, 'activated', coalesce(p_activate, true));
  update public.menu_imports set status = 'applied', result = v_result, finished_at = now(), updated_at = now()
   where id = p_import;
  insert into public.audit_logs(tenant_id, actor_user_id, action, entity, entity_id, before, after)
  values (v_imp.tenant_id, auth.uid(), 'import_applied', 'menu_imports', p_import::text,
          (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'price', i.price)), '[]')
             from public.menu_import_items i join public.products p on p.id = i.duplicate_of
            where i.import_id = p_import and i.decision = 'update'),
          v_result);
  return v_result;
end $$;

create or replace function public.cancel_menu_import(p_import uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_imp public.menu_imports;
begin
  if auth.uid() is null then
    raise exception using errcode = '42501', message = 'Faça login para continuar.';
  end if;
  select * into v_imp from public.menu_imports where id = p_import for update;
  if v_imp.id is null then
    raise exception using errcode = '42501', message = 'Você não tem permissão para executar esta ação.';
  end if;
  perform private.require_can(v_imp.tenant_id, 'products.create');
  if v_imp.status <> 'review' then
    raise exception using errcode = '22023', message = 'Esta importação já foi concluída ou cancelada.';
  end if;
  update public.menu_imports set status = 'cancelled', finished_at = now(), updated_at = now(),
         result = jsonb_build_object('reason', 'cancelled')
   where id = p_import;
  insert into public.audit_logs(tenant_id, actor_user_id, action, entity, entity_id)
  values (v_imp.tenant_id, auth.uid(), 'import_cancelled', 'menu_imports', p_import::text);
  return jsonb_build_object('cancelled', true);
end $$;

revoke all on function public.create_menu_import(uuid, text, text, jsonb) from public, anon;
revoke all on function public.update_menu_import_item(uuid, jsonb) from public, anon;
revoke all on function public.menu_import_summary(uuid) from public, anon;
revoke all on function public.apply_menu_import(uuid, boolean) from public, anon;
revoke all on function public.cancel_menu_import(uuid) from public, anon;
grant execute on function public.create_menu_import(uuid, text, text, jsonb) to authenticated, service_role;
grant execute on function public.update_menu_import_item(uuid, jsonb) to authenticated, service_role;
grant execute on function public.menu_import_summary(uuid) to authenticated, service_role;
grant execute on function public.apply_menu_import(uuid, boolean) to authenticated, service_role;
grant execute on function public.cancel_menu_import(uuid) to authenticated, service_role;
