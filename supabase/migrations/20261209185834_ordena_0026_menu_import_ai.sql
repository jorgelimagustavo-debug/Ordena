-- =============================================================================
-- ORDENA — Migration 0026: importação de cardápio por PDF e foto com IA (etapa 8)
-- Aditiva. Reaproveita o rascunho da 0025 (revisão obrigatória, anti-duplicidade,
-- limite do plano, nada apagado) e acrescenta:
-- * bucket PRIVADO tenant-imports (o arquivo é apagado logo depois de lido);
-- * teto de gasto mensal da IA (US$ 10,00), com aviso em 80% e bloqueio em 100%:
--   cada leitura reserva antes o custo máximo possível e acerta o custo real depois;
-- * limites por loja (leituras por dia e gasto por mês) para que uma loja não
--   consuma o orçamento das outras;
-- * itens lidos pela IA guardam o trecho literal lido (source_text) e os tamanhos;
--   a validação anti-invenção acontece no servidor antes de gravar.
-- A chave da IA fica só na Edge Function (variável de ambiente), nunca no banco.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Rascunho: colunas novas
-- ---------------------------------------------------------------------------
alter table public.menu_imports drop constraint menu_imports_source_kind_check;
alter table public.menu_imports add constraint menu_imports_source_kind_check
  check (source_kind in ('csv','xlsx','pdf','image'));
alter table public.menu_imports drop constraint menu_imports_status_check;
alter table public.menu_imports add constraint menu_imports_status_check
  check (status in ('uploaded','processing','review','applied','cancelled','failed'));
alter table public.menu_imports
  add column storage_path text check (storage_path is null or storage_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(pdf|jpg|png|webp)$'),
  add column mime_type text check (mime_type is null or mime_type in ('application/pdf','image/jpeg','image/png','image/webp')),
  add column file_size int check (file_size is null or file_size between 1 and 10485760),
  add column file_deleted_at timestamptz,
  add column processing_started_at timestamptz,
  add column ai_model text,
  add column ai_input_tokens int,
  add column ai_output_tokens int,
  add column ai_cost_usd numeric(12,6),
  add column error text check (error is null or length(error) <= 300);

alter table public.menu_import_items
  add column source_text text check (source_text is null or length(source_text) <= 600),
  add column sizes jsonb not null default '[]'::jsonb
    check (jsonb_typeof(sizes) = 'array' and jsonb_array_length(sizes) <= 8),
  add column ai_issues text[] not null default '{}';

-- ---------------------------------------------------------------------------
-- 2. Configuração e consumo da IA (schema privado: não exposto pela API)
-- ---------------------------------------------------------------------------
create table private.ai_settings (
  id                        boolean primary key default true check (id),
  enabled                   boolean not null default true,
  provider                  text not null default 'gemini',
  model                     text not null default 'gemini-3.5-flash-lite',
  monthly_cap_usd           numeric(10,2) not null default 10.00 check (monthly_cap_usd >= 0),
  warn_ratio                numeric(4,3) not null default 0.800 check (warn_ratio > 0 and warn_ratio < 1),
  usd_per_m_input           numeric(10,4) not null default 0.30 check (usd_per_m_input > 0),
  usd_per_m_output          numeric(10,4) not null default 2.50 check (usd_per_m_output > 0),
  max_output_tokens         int not null default 16384 check (max_output_tokens between 1024 and 65536),
  est_input_tokens_per_page int not null default 2000 check (est_input_tokens_per_page > 0),
  max_pages                 int not null default 10 check (max_pages between 1 and 50),
  tenant_daily_limit        int not null default 5 check (tenant_daily_limit >= 0),
  tenant_monthly_usd        numeric(10,2) not null default 2.00 check (tenant_monthly_usd >= 0),
  updated_at                timestamptz not null default now()
);
insert into private.ai_settings default values;

create table private.ai_usage_months (
  month        date primary key,
  spent_usd    numeric(12,6) not null default 0 check (spent_usd >= 0),
  reserved_usd numeric(12,6) not null default 0 check (reserved_usd >= 0),
  calls        int not null default 0,
  warned_at    timestamptz,
  blocked_at   timestamptz
);

create table private.ai_calls (
  id            uuid primary key default gen_random_uuid(),
  import_id     uuid not null,
  tenant_id     uuid not null,
  month         date not null,
  status        text not null default 'reserved' check (status in ('reserved','settled','released')),
  reserved_usd  numeric(12,6) not null,
  cost_usd      numeric(12,6),
  input_tokens  int,
  output_tokens int,
  created_at    timestamptz not null default now(),
  settled_at    timestamptz
);
create index ai_calls_tenant_idx on private.ai_calls(tenant_id, month);
create index ai_calls_reserved_idx on private.ai_calls(created_at) where status = 'reserved';
revoke all on private.ai_settings, private.ai_usage_months, private.ai_calls from public, anon, authenticated;

create or replace function private.ai_month() returns date language sql stable set search_path = '' as $$
  select (date_trunc('month', now() at time zone 'UTC'))::date;
$$;

-- custo máximo possível de uma leitura (entrada estimada pelo nº máximo de páginas + saída máxima em dobro,
-- porque o raciocínio do modelo também é cobrado como saída)
create or replace function private.ai_estimate() returns numeric language sql stable set search_path = '' as $$
  select round(((s.max_pages * s.est_input_tokens_per_page + 4000) * s.usd_per_m_input
               + 2 * s.max_output_tokens * s.usd_per_m_output) / 1000000.0, 6)
    from private.ai_settings s;
$$;

-- reservas esquecidas (função interrompida) são liberadas depois de 15 minutos
create or replace function private.ai_release_stale() returns void language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  for r in select * from private.ai_calls where status = 'reserved' and created_at < now() - interval '15 minutes' for update skip locked loop
    update private.ai_calls set status = 'released', settled_at = now() where id = r.id;
    update private.ai_usage_months set reserved_usd = greatest(reserved_usd - r.reserved_usd, 0) where month = r.month;
    update public.menu_imports set status = 'failed', error = 'A leitura demorou demais e foi interrompida. Tente de novo.',
           finished_at = now(), updated_at = now()
     where id = r.import_id and status = 'processing';
  end loop;
  update public.menu_imports set status = 'failed', error = 'O envio do arquivo não foi concluído.', finished_at = now(), updated_at = now()
   where status = 'uploaded' and created_at < now() - interval '1 hour';
end $$;

-- situação da IA para uma loja: motivo do bloqueio (ou null se disponível)
create or replace function private.ai_state(p_tenant uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  s private.ai_settings; m private.ai_usage_months;
  v_est numeric; v_today int; v_tenant_usd numeric; v_reason text;
begin
  select * into s from private.ai_settings;
  select * into m from private.ai_usage_months where month = private.ai_month();
  v_est := private.ai_estimate();
  select count(*) into v_today from public.menu_imports
   where tenant_id = p_tenant and source_kind in ('pdf','image') and created_at > now() - interval '1 day';
  select coalesce(sum(coalesce(cost_usd, reserved_usd)) filter (where status <> 'released'), 0) into v_tenant_usd
    from private.ai_calls where tenant_id = p_tenant and month = private.ai_month();
  v_reason := case
    when not s.enabled then 'disabled'
    when coalesce(m.spent_usd, 0) >= s.monthly_cap_usd
      or coalesce(m.spent_usd, 0) + coalesce(m.reserved_usd, 0) + v_est > s.monthly_cap_usd then 'budget'
    when v_tenant_usd + v_est > s.tenant_monthly_usd then 'tenant_monthly'
    when v_today >= s.tenant_daily_limit then 'tenant_daily'
  end;
  return jsonb_build_object('available', v_reason is null, 'reason', v_reason,
    'daily_used', v_today, 'daily_limit', s.tenant_daily_limit, 'max_pages', s.max_pages, 'max_mb', 10);
end $$;

-- acerta o custo real de uma leitura e registra os avisos de 80% e 100% (uma vez por mês)
create or replace function private.ai_settle(p_call uuid, p_in int, p_out int) returns numeric
language plpgsql security definer set search_path = '' as $$
declare c private.ai_calls; s private.ai_settings; m private.ai_usage_months; v_cost numeric;
begin
  select * into c from private.ai_calls where id = p_call for update;
  if c.id is null or c.status <> 'reserved' then return null; end if;
  select * into s from private.ai_settings;
  v_cost := round((greatest(coalesce(p_in, 0), 0) * s.usd_per_m_input + greatest(coalesce(p_out, 0), 0) * s.usd_per_m_output) / 1000000.0, 6);
  update private.ai_calls set status = 'settled', cost_usd = v_cost, input_tokens = p_in, output_tokens = p_out, settled_at = now()
   where id = p_call;
  update private.ai_usage_months set spent_usd = spent_usd + v_cost, reserved_usd = greatest(reserved_usd - c.reserved_usd, 0)
   where month = c.month returning * into m;
  if m.warned_at is null and m.spent_usd >= s.monthly_cap_usd * s.warn_ratio then
    update private.ai_usage_months set warned_at = now() where month = c.month;
    insert into public.audit_logs(tenant_id, action, entity, entity_id, after)
    values (null, 'ai_budget_warning', 'ai_budget', c.month::text,
            jsonb_build_object('spent_usd', m.spent_usd, 'cap_usd', s.monthly_cap_usd, 'ratio', s.warn_ratio));
  end if;
  if m.blocked_at is null and m.spent_usd + private.ai_estimate() > s.monthly_cap_usd then
    update private.ai_usage_months set blocked_at = now() where month = c.month;
    insert into public.audit_logs(tenant_id, action, entity, entity_id, after)
    values (null, 'ai_budget_blocked', 'ai_budget', c.month::text,
            jsonb_build_object('spent_usd', m.spent_usd, 'cap_usd', s.monthly_cap_usd));
  end if;
  return v_cost;
end $$;

revoke all on function private.ai_month(), private.ai_estimate(), private.ai_release_stale(), private.ai_state(uuid),
  private.ai_settle(uuid, int, int) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Rascunho: funções da 0025 ajustadas (diferenças mínimas, comentadas)
-- ---------------------------------------------------------------------------
-- (mudança) os avisos da leitura por IA (ai_issues) entram junto com os recalculados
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
    ]::text[], null) || i.ai_issues
   where i.import_id = p_import;
end $$;

-- (mudança) rascunhos de PDF/foto em andamento também contam no limite de 5 pendentes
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
  v_file := coalesce(private.cell_text(to_jsonb(regexp_replace(coalesce(p_file_name, ''), '^.*[\\/]', '')), 200), 'planilha');

  update public.menu_imports set status = 'cancelled', finished_at = now(), updated_at = now(),
         result = jsonb_build_object('reason', 'expired')
   where tenant_id = p_tenant and status = 'review' and created_at < now() - interval '7 days';
  if (select count(*) from public.menu_imports where tenant_id = p_tenant and status in ('uploaded','processing','review')) >= 5 then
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
  update public.menu_import_items set decision = 'skip'
   where import_id = v_id and (duplicate_of is not null or duplicate_in_file);

  insert into public.audit_logs(tenant_id, actor_user_id, action, entity, entity_id, after)
  values (p_tenant, auth.uid(), 'import_created', 'menu_imports', v_id::text,
          jsonb_build_object('kind', p_kind, 'file_name', v_file, 'rows', jsonb_array_length(p_rows), 'items', v_n));
  return v_id;
end $$;

-- (mudança) informar o preço à mão desfaz os tamanhos lidos e tira os avisos de preço da IA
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
    update public.menu_import_items set price = v_price, price_text = private.cell_text(p_patch->'price', 40),
           sizes = '[]'::jsonb,
           ai_issues = array(select x from unnest(ai_issues) x where x not in ('price_unverified','ambiguous_price','sizes_unverified'))
     where id = p_item;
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
    update public.menu_import_items set decision = 'create', allow_duplicate = false where id = p_item;
  end if;
  update public.menu_imports set updated_at = now() where id = v_it.import_id;
  select * into v_it from public.menu_import_items where id = p_item;
  return to_jsonb(v_it);
end $$;

-- (mudança) produtos criados um a um para poder criar o grupo "Tamanho" dos itens com tamanhos lidos;
-- a ordem e o resultado são os mesmos da 0025 para itens sem tamanhos
create or replace function public.apply_menu_import(p_import uuid, p_activate boolean default true)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_imp public.menu_imports;
  s jsonb;
  v_created int := 0; v_updated int; v_cats int; v_skipped int; v_sized int := 0;
  v_result jsonb;
  r record; v_cat uuid; v_sort int; v_pid uuid; v_gid uuid; sz record;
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
  if exists (select 1 from public.menu_import_items where import_id = p_import
              and (decision = 'update' or (decision = 'create' and jsonb_array_length(sizes) > 0))) then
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
  if not (s->>'fits_products')::boolean or not (s->>'fits_categories')::boolean then
    raise exception using errcode = 'P0402',
      message = case when not (s->>'fits_products')::boolean
        then format('Limite de produtos do plano: a loja tem %s de %s e a importação criaria %s.', s->>'products_used', s->>'products_max', s->>'create')
        else format('Limite de categorias do plano: a loja tem %s de %s e a importação criaria %s.', s->>'categories_used', s->>'categories_max', s->>'new_categories') end,
      detail = jsonb_build_object('code', 'limit_reached',
        'limit', case when not (s->>'fits_products')::boolean then 'max_products' else 'max_categories' end)::text,
      hint = 'Desmarque alguns itens ou faça upgrade do plano. Nada foi importado.';
  end if;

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

  for r in select * from public.menu_import_items i where i.import_id = p_import and i.decision = 'create' order by i.row_number loop
    v_cat := (select c.id from public.categories c where c.tenant_id = v_imp.tenant_id
               and private.norm_name(c.name) = private.norm_name(r.category) order by c.created_at, c.id limit 1);
    v_sort := (select coalesce(max(p.sort_order), 0) from public.products p
                where p.tenant_id = v_imp.tenant_id and p.category_id is not distinct from v_cat) + 10;
    insert into public.products(tenant_id, category_id, name, description, price, is_active, sort_order)
    values (v_imp.tenant_id, v_cat, r.name, r.description, r.price, coalesce(p_activate, true), v_sort)
    returning id into v_pid;
    v_created := v_created + 1;
    if jsonb_array_length(r.sizes) >= 2 then
      insert into public.product_addon_groups(tenant_id, product_id, name, min_select, max_select, sort_order)
      values (v_imp.tenant_id, v_pid, 'Tamanho', 1, 1, 0) returning id into v_gid;
      for sz in select x->>'label' lbl, (x->>'price')::numeric pr, o from jsonb_array_elements(r.sizes) with ordinality t(x, o) loop
        insert into public.product_addons(tenant_id, group_id, name, price, sort_order)
        values (v_imp.tenant_id, v_gid, left(sz.lbl, 80), greatest(sz.pr - r.price, 0), sz.o::int);
      end loop;
      v_sized := v_sized + 1;
    end if;
  end loop;

  update public.products p set price = i.price
    from public.menu_import_items i
   where i.import_id = p_import and i.decision = 'update' and p.tenant_id = v_imp.tenant_id
     and p.id = i.duplicate_of and p.price is distinct from i.price;
  get diagnostics v_updated = row_count;

  select count(*) into v_skipped from public.menu_import_items where import_id = p_import and decision = 'skip';
  v_result := jsonb_build_object('created', v_created, 'updated', v_updated, 'skipped', v_skipped,
                                 'categories_created', v_cats, 'activated', coalesce(p_activate, true));
  if v_sized > 0 then v_result := v_result || jsonb_build_object('with_sizes', v_sized); end if;
  update public.menu_imports set status = 'applied', result = coalesce(result, '{}'::jsonb) - 'reason' || v_result,
         finished_at = now(), updated_at = now()
   where id = p_import;
  insert into public.audit_logs(tenant_id, actor_user_id, action, entity, entity_id, before, after)
  values (v_imp.tenant_id, auth.uid(), 'import_applied', 'menu_imports', p_import::text,
          (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'price', i.price)), '[]')
             from public.menu_import_items i join public.products p on p.id = i.duplicate_of
            where i.import_id = p_import and i.decision = 'update'),
          v_result);
  return v_result;
end $$;

-- (mudança) também cancela envio não processado ou leitura que falhou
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
  if v_imp.status not in ('review','uploaded','failed') then
    raise exception using errcode = '22023', message = 'Esta importação já foi concluída ou cancelada.';
  end if;
  update public.menu_imports set status = 'cancelled', finished_at = now(), updated_at = now(),
         result = coalesce(result, '{}'::jsonb) || jsonb_build_object('reason', 'cancelled')
   where id = p_import;
  insert into public.audit_logs(tenant_id, actor_user_id, action, entity, entity_id)
  values (v_imp.tenant_id, auth.uid(), 'import_cancelled', 'menu_imports', p_import::text);
  return jsonb_build_object('cancelled', true)
      || case when v_imp.storage_path is not null and v_imp.file_deleted_at is null
              then jsonb_build_object('storage_path', v_imp.storage_path) else '{}'::jsonb end;
end $$;

-- ---------------------------------------------------------------------------
-- 4. RPCs da leitura por IA
-- ---------------------------------------------------------------------------
-- Situação para a tela (sem valores em dólar: o orçamento é da plataforma)
create or replace function public.ai_import_status(p_tenant uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception using errcode = '42501', message = 'Faça login para continuar.';
  end if;
  perform private.require_permission(p_tenant, 'products.create');
  return private.ai_state(p_tenant);
end $$;

-- Cria o rascunho e devolve o caminho no bucket privado onde o navegador pode enviar o arquivo (uma vez)
create or replace function public.create_ai_menu_import(p_tenant uuid, p_kind text, p_file_name text, p_mime text, p_size int)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_id uuid := gen_random_uuid(); v_file text; v_ext text; v_state jsonb;
begin
  if auth.uid() is null then
    raise exception using errcode = '42501', message = 'Faça login para continuar.';
  end if;
  perform private.require_can(p_tenant, 'products.create');
  perform private.require_active_tenant(p_tenant);
  v_ext := case
    when p_kind = 'pdf' and p_mime = 'application/pdf' then 'pdf'
    when p_kind = 'image' and p_mime = 'image/jpeg' then 'jpg'
    when p_kind = 'image' and p_mime = 'image/png' then 'png'
    when p_kind = 'image' and p_mime = 'image/webp' then 'webp' end;
  if v_ext is null then
    raise exception using errcode = '22023', message = 'Envie um PDF ou uma foto (JPG, PNG ou WebP).';
  end if;
  if p_size is null or p_size < 1 or p_size > 10485760 then
    raise exception using errcode = '22023', message = 'O arquivo precisa ter até 10 MB.';
  end if;
  v_file := coalesce(private.cell_text(to_jsonb(regexp_replace(coalesce(p_file_name, ''), '^.*[\\/]', '')), 200), 'cardapio');

  perform private.ai_release_stale();
  update public.menu_imports set status = 'cancelled', finished_at = now(), updated_at = now(),
         result = jsonb_build_object('reason', 'expired')
   where tenant_id = p_tenant and status = 'review' and created_at < now() - interval '7 days';
  if (select count(*) from public.menu_imports where tenant_id = p_tenant and status in ('uploaded','processing','review')) >= 5 then
    raise exception using errcode = 'P0429', message = 'Há 5 importações aguardando revisão. Conclua ou cancele uma antes de enviar outra.';
  end if;
  if (select count(*) from public.menu_imports where tenant_id = p_tenant and created_at > now() - interval '1 day') >= 20 then
    raise exception using errcode = 'P0429', message = 'Limite de 20 importações por dia atingido. Tente amanhã.';
  end if;
  v_state := private.ai_state(p_tenant);
  if not (v_state->>'available')::boolean then
    raise exception using errcode = 'P0402',
      message = case v_state->>'reason'
        when 'budget' then 'A leitura por IA atingiu o limite deste mês. Use uma planilha (CSV ou Excel) ou cadastre os produtos manualmente.'
        when 'disabled' then 'A leitura por IA está desativada no momento. Use uma planilha (CSV ou Excel) ou cadastre os produtos manualmente.'
        when 'tenant_monthly' then 'Esta loja atingiu o limite mensal de leituras por IA. Use uma planilha (CSV ou Excel) ou cadastre os produtos manualmente.'
        else format('Esta loja já fez %s leituras por IA hoje (limite diário). Tente amanhã ou use uma planilha (CSV ou Excel).', v_state->>'daily_used') end,
      detail = jsonb_build_object('code', 'ai_unavailable', 'reason', v_state->>'reason')::text;
  end if;

  insert into public.menu_imports(id, tenant_id, created_by, source_kind, file_name, status, storage_path, mime_type, file_size)
  values (v_id, p_tenant, auth.uid(), p_kind, v_file, 'uploaded', p_tenant || '/' || v_id || '.' || v_ext, p_mime, p_size);
  insert into public.audit_logs(tenant_id, actor_user_id, action, entity, entity_id, after)
  values (p_tenant, auth.uid(), 'import_created', 'menu_imports', v_id::text,
          jsonb_build_object('kind', p_kind, 'file_name', v_file, 'size', p_size));
  return jsonb_build_object('id', v_id, 'path', p_tenant || '/' || v_id || '.' || v_ext);
end $$;

-- Chamada pela Edge Function COM o token do usuário: confere permissão e limites, reserva o custo máximo e
-- marca "lendo". Devolve ok=false (sem exceção) quando bloqueado, para que a marcação persista.
create or replace function public.ai_import_begin(p_import uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_imp public.menu_imports; v_state jsonb; v_est numeric; v_call uuid; s private.ai_settings; m private.ai_usage_months;
begin
  if auth.uid() is null then
    raise exception using errcode = '42501', message = 'Faça login para continuar.';
  end if;
  perform private.ai_release_stale();
  select * into v_imp from public.menu_imports where id = p_import for update;
  if v_imp.id is null then
    raise exception using errcode = '42501', message = 'Você não tem permissão para executar esta ação.';
  end if;
  perform private.require_can(v_imp.tenant_id, 'products.create');
  perform private.require_active_tenant(v_imp.tenant_id);
  if v_imp.source_kind not in ('pdf','image') or v_imp.status <> 'uploaded' or v_imp.storage_path is null then
    raise exception using errcode = '22023', message = 'Esta importação não está aguardando leitura.';
  end if;
  select * into s from private.ai_settings;
  v_est := private.ai_estimate();
  insert into private.ai_usage_months(month) values (private.ai_month()) on conflict do nothing;
  select * into m from private.ai_usage_months where month = private.ai_month() for update;
  -- loja: limite diário conta o próprio envio, então compara com "maior que"
  v_state := private.ai_state(v_imp.tenant_id);
  if not s.enabled or m.spent_usd + m.reserved_usd + v_est > s.monthly_cap_usd
     or (v_state->>'reason') = 'tenant_monthly'
     or (v_state->>'daily_used')::int > s.tenant_daily_limit then
    update public.menu_imports set status = 'failed', finished_at = now(), updated_at = now(),
           error = case when not s.enabled then 'A leitura por IA está desativada no momento.'
                        when m.spent_usd + m.reserved_usd + v_est > s.monthly_cap_usd then 'A leitura por IA atingiu o limite deste mês.'
                        else 'Esta loja atingiu o limite de leituras por IA.' end
     where id = p_import;
    if m.spent_usd + m.reserved_usd + v_est > s.monthly_cap_usd and m.blocked_at is null and m.reserved_usd = 0 then
      update private.ai_usage_months set blocked_at = now() where month = m.month;
    end if;
    return jsonb_build_object('ok', false, 'reason', case when not s.enabled then 'disabled'
      when m.spent_usd + m.reserved_usd + v_est > s.monthly_cap_usd then 'budget' else 'tenant' end);
  end if;
  insert into private.ai_calls(import_id, tenant_id, month, reserved_usd)
  values (p_import, v_imp.tenant_id, m.month, v_est) returning id into v_call;
  update private.ai_usage_months set reserved_usd = reserved_usd + v_est, calls = calls + 1 where month = m.month;
  update public.menu_imports set status = 'processing', processing_started_at = now(), updated_at = now(), ai_model = s.model
   where id = p_import;
  return jsonb_build_object('ok', true, 'call_id', v_call, 'tenant_id', v_imp.tenant_id, 'storage_path', v_imp.storage_path,
    'mime_type', v_imp.mime_type, 'model', s.model, 'max_output_tokens', s.max_output_tokens, 'max_pages', s.max_pages);
end $$;

-- Somente a Edge Function (chave de serviço): grava o resultado já validado, acerta o custo e libera a reserva.
-- p_result: {ok, error, usage:{input_tokens, output_tokens}, file_deleted, items:[{category, name, description,
--            price, sizes:[{label, price}], source_text, ai_issues[]}], stats:{read, discarded}}
create or replace function public.ai_import_finish(p_import uuid, p_call uuid, p_result jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_imp public.menu_imports; c private.ai_calls; v_cost numeric; v_n int := 0; v_in int; v_out int;
  v_ok boolean; v_err text;
begin
  select * into v_imp from public.menu_imports where id = p_import for update;
  select * into c from private.ai_calls where id = p_call;
  if v_imp.id is null or c.id is null or c.import_id <> p_import then
    raise exception using errcode = '22023', message = 'Leitura não encontrada.';
  end if;
  p_result := coalesce(p_result, '{}'::jsonb);
  v_in := least(greatest(coalesce((p_result#>>'{usage,input_tokens}')::int, 0), 0), 10000000);
  v_out := least(greatest(coalesce((p_result#>>'{usage,output_tokens}')::int, 0), 0), 10000000);
  -- custo: acerta pelo uso real; sem resposta do modelo, nada foi cobrado e a reserva só é liberada
  if c.status = 'reserved' then
    if coalesce((p_result#>>'{usage,billed}')::boolean, v_in + v_out > 0) then
      v_cost := private.ai_settle(p_call, v_in, v_out);
    else
      update private.ai_calls set status = 'released', settled_at = now() where id = p_call;
      update private.ai_usage_months set reserved_usd = greatest(reserved_usd - c.reserved_usd, 0) where month = c.month;
      v_cost := 0;
    end if;
  end if;
  if coalesce((p_result->>'file_deleted')::boolean, false) then
    update public.menu_imports set file_deleted_at = coalesce(file_deleted_at, now()) where id = p_import;
  end if;
  if v_imp.status <> 'processing' then
    return jsonb_build_object('status', v_imp.status, 'cost_usd', v_cost);
  end if;

  v_ok := coalesce((p_result->>'ok')::boolean, false) and jsonb_typeof(p_result->'items') = 'array';
  if v_ok then
    insert into public.menu_import_items(tenant_id, import_id, row_number, category, name, description, price, price_text,
                                         raw, source_text, sizes, ai_issues)
    select v_imp.tenant_id, p_import, r.ord::int,
           private.cell_text(r.e->'category', 80),
           private.cell_text(r.e->'name', 120),
           private.cell_text(r.e->'description', 1000),
           nullif(private.parse_price(r.e->'price'), 'NaN'),
           null,
           jsonb_build_object('source', 'ai'),
           private.cell_text(r.e->'source_text', 600),
           coalesce((select jsonb_agg(jsonb_build_object('label', private.cell_text(z->'label', 40),
                                                         'price', nullif(private.parse_price(z->'price'), 'NaN')) order by o)
                       from jsonb_array_elements(case when jsonb_typeof(r.e->'sizes') = 'array' then r.e->'sizes' else '[]' end)
                            with ordinality t(z, o)
                      where o <= 8 and private.cell_text(z->'label', 40) is not null
                        and nullif(private.parse_price(z->'price'), 'NaN') is not null), '[]'::jsonb),
           array(select x from jsonb_array_elements_text(case when jsonb_typeof(r.e->'ai_issues') = 'array' then r.e->'ai_issues' else '[]' end) x
                  where x in ('price_unverified','ambiguous_price','sizes_unverified','description_removed','category_removed','low_confidence'))
      from jsonb_array_elements(p_result->'items') with ordinality r(e, ord)
     where r.ord <= 1000 and jsonb_typeof(r.e) = 'object' and private.cell_text(r.e->'name', 120) is not null;
    get diagnostics v_n = row_count;
    -- tamanhos só valem com 2 ou mais; o preço base é o menor deles
    update public.menu_import_items set sizes = '[]'::jsonb where import_id = p_import and jsonb_array_length(sizes) < 2;
    update public.menu_import_items i set price = (select min((x->>'price')::numeric) from jsonb_array_elements(i.sizes) x)
     where import_id = p_import and jsonb_array_length(sizes) >= 2;
  end if;

  if v_n = 0 then
    v_err := case when v_ok then 'Não encontramos nenhum produto com nome legível no arquivo. Tente uma foto mais nítida ou use uma planilha.'
                  else coalesce(private.cell_text(p_result->'error', 300), 'Não foi possível ler o arquivo. Tente de novo ou use uma planilha.') end;
    update public.menu_imports set status = 'failed', error = v_err, finished_at = now(), updated_at = now(),
           ai_input_tokens = v_in, ai_output_tokens = v_out, ai_cost_usd = v_cost
     where id = p_import;
    return jsonb_build_object('status', 'failed', 'error', v_err, 'cost_usd', v_cost);
  end if;

  perform private.menu_import_refresh(p_import);
  update public.menu_import_items set decision = 'skip'
   where import_id = p_import and (duplicate_of is not null or duplicate_in_file);
  update public.menu_imports set status = 'review', total_rows = v_n,
         skipped_rows = least(greatest(coalesce((p_result#>>'{stats,discarded}')::int, 0), 0), 100000),
         result = jsonb_build_object('ai', true, 'read', coalesce((p_result#>>'{stats,read}')::int, v_n),
                                     'discarded', coalesce((p_result#>>'{stats,discarded}')::int, 0)),
         ai_input_tokens = v_in, ai_output_tokens = v_out, ai_cost_usd = v_cost, updated_at = now()
   where id = p_import;
  return jsonb_build_object('status', 'review', 'items', v_n, 'cost_usd', v_cost);
end $$;

-- Arquivos que ainda estão no bucket e já podem sair (rede de segurança da limpeza)
create or replace function public.ai_import_stale_files()
returns table(id uuid, storage_path text) language plpgsql security definer set search_path = '' as $$
begin
  perform private.ai_release_stale();
  return query select m.id, m.storage_path from public.menu_imports m
   where m.storage_path is not null and m.file_deleted_at is null
     and (m.status not in ('uploaded','processing') or m.created_at < now() - interval '1 hour')
   order by m.created_at limit 50;
end $$;

create or replace function public.ai_import_files_deleted(p_ids uuid[])
returns int language sql security definer set search_path = '' as $$
  with u as (update public.menu_imports set file_deleted_at = now()
              where id = any(p_ids) and file_deleted_at is null and storage_path is not null returning 1)
  select count(*)::int from u;
$$;

-- Painel da plataforma: gasto do mês e configuração (somente administradores da plataforma)
create or replace function public.platform_ai_usage()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare s private.ai_settings; m private.ai_usage_months;
begin
  perform private.require_platform_admin();
  select * into s from private.ai_settings;
  select * into m from private.ai_usage_months where month = private.ai_month();
  return jsonb_build_object(
    'enabled', s.enabled, 'provider', s.provider, 'model', s.model, 'cap_usd', s.monthly_cap_usd, 'warn_ratio', s.warn_ratio,
    'usd_per_m_input', s.usd_per_m_input, 'usd_per_m_output', s.usd_per_m_output,
    'tenant_daily_limit', s.tenant_daily_limit, 'tenant_monthly_usd', s.tenant_monthly_usd, 'max_pages', s.max_pages,
    'month', private.ai_month(), 'spent_usd', coalesce(m.spent_usd, 0), 'reserved_usd', coalesce(m.reserved_usd, 0),
    'calls', coalesce(m.calls, 0), 'warned_at', m.warned_at, 'blocked_at', m.blocked_at,
    'blocked', coalesce(m.spent_usd, 0) + coalesce(m.reserved_usd, 0) + private.ai_estimate() > s.monthly_cap_usd,
    'history', (select coalesce(jsonb_agg(jsonb_build_object('month', h.month, 'spent_usd', h.spent_usd, 'calls', h.calls) order by h.month desc), '[]')
                  from (select * from private.ai_usage_months order by month desc limit 6) h),
    'top_tenants', (select coalesce(jsonb_agg(jsonb_build_object('slug', t.slug, 'spent_usd', x.usd, 'calls', x.n) order by x.usd desc), '[]')
                      from (select tenant_id, sum(coalesce(cost_usd, 0)) usd, count(*) n from private.ai_calls
                             where month = private.ai_month() group by tenant_id order by 2 desc limit 5) x
                      join public.tenants t on t.id = x.tenant_id));
end $$;

revoke all on function public.ai_import_status(uuid), public.create_ai_menu_import(uuid, text, text, text, int),
  public.ai_import_begin(uuid), public.ai_import_finish(uuid, uuid, jsonb), public.ai_import_stale_files(),
  public.ai_import_files_deleted(uuid[]), public.platform_ai_usage() from public, anon, authenticated;
grant execute on function public.ai_import_status(uuid), public.create_ai_menu_import(uuid, text, text, text, int),
  public.ai_import_begin(uuid), public.platform_ai_usage() to authenticated, service_role;
grant execute on function public.ai_import_finish(uuid, uuid, jsonb), public.ai_import_stale_files(),
  public.ai_import_files_deleted(uuid[]) to service_role;

-- ---------------------------------------------------------------------------
-- 5. Bucket privado tenant-imports (somente quando o Storage do Supabase existir)
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from information_schema.tables where table_schema = 'storage' and table_name = 'buckets') then
    insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
    values ('tenant-imports', 'tenant-imports', false, 10485760,
            array['application/pdf','image/jpeg','image/png','image/webp'])
    on conflict (id) do nothing;
    -- envio: só no caminho exato reservado por create_ai_menu_import, uma vez, por quem pode cadastrar produtos
    execute $p$
      create policy "tenant_imports_insert" on storage.objects for insert to authenticated
      with check (bucket_id = 'tenant-imports'
        and exists (select 1 from public.menu_imports m
                     where m.storage_path = name and m.status = 'uploaded' and m.file_deleted_at is null
                       and private.has_permission(m.tenant_id, 'products.create')))
    $p$;
    -- listar/remover (o Storage exige SELECT para remover): só a pasta da própria loja
    execute $p$
      create policy "tenant_imports_select" on storage.objects for select to authenticated
      using (bucket_id = 'tenant-imports'
        and (storage.foldername(name))[1] ~ '^[0-9a-f-]{36}$'
        and private.has_permission(((storage.foldername(name))[1])::uuid, 'products.create'))
    $p$;
    execute $p$
      create policy "tenant_imports_delete" on storage.objects for delete to authenticated
      using (bucket_id = 'tenant-imports'
        and (storage.foldername(name))[1] ~ '^[0-9a-f-]{36}$'
        and private.has_permission(((storage.foldername(name))[1])::uuid, 'products.create'))
    $p$;
  end if;
end $$;
