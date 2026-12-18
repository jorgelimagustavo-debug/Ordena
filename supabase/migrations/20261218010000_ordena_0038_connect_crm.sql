-- =============================================================================
-- ORDENA — Migration 0038: CONNECT CRM (gestão de clientes e relacionamento)
-- Escopo: módulo nativo sobre os dados que já existem (customers, orders, order_items, coupons,
-- customer_interactions). Liberado pelo recurso de plano `crm`, que já existe e já está só nos planos
-- PRO e MASTER: nenhum plano, preço ou direito muda.
-- Aditiva:
--   * customers.birth_date (nula; só quando o cliente informa);
--   * customer_interactions ganha campaign_id e coupon_id (nulas) e os tipos coupon, birthday e profile
--     (os tipos antigos continuam válidos);
--   * tabelas novas crm_settings (critérios por loja) e crm_campaigns (campanhas), com RLS desde a criação;
--   * 4 permissões novas do recurso crm (histórico, campanhas, critérios, exportação); papéis de sistema
--     "gerente" das lojas reais existentes recebem as 4 (só inclusões; a morge e as lojas de teste ficam de fora);
--   * funções novas (crm_*), todas com checagem de recurso + permissão e isolamento por loja.
-- Nada é apagado nem reescrito; nenhuma função, política ou gatilho existente muda; pedidos e cupons
-- seguem as mesmas regras (o CRM não interfere no preço nem na validação do cupom).
-- Erros "não encontrado" usam PT404.
-- =============================================================================

-- 1. Cliente: data de nascimento (opcional) -------------------------------------------------
alter table public.customers add column if not exists birth_date date
  check (birth_date is null or birth_date >= date '1900-01-01');
comment on column public.customers.birth_date is 'Data de nascimento informada pelo cliente (opcional; usada só para aniversariantes no CONNECT CRM).';

-- 2. Campanhas -------------------------------------------------------------------------------
create table if not exists public.crm_campaigns (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references public.tenants(id) on delete cascade,
  name             text not null check (char_length(btrim(name)) between 1 and 80),
  description      text check (description is null or char_length(description) <= 500),
  audience         text not null check (audience in ('all', 'new', 'recurrent', 'frequent', 'vip', 'inactive',
                                                     'at_risk', 'high_ticket', 'birthday', 'product', 'recovery')),
  audience_params  jsonb not null default '{}'::jsonb check (jsonb_typeof(audience_params) = 'object'),
  message          text not null check (char_length(message) between 1 and 1000),
  coupon_id        uuid,
  status           text not null default 'draft' check (status in ('draft', 'active', 'finished', 'archived')),
  created_by       uuid references auth.users(id) default auth.uid(),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, coupon_id) references public.coupons(tenant_id, id) on delete set null (coupon_id)
);
create index if not exists crm_campaigns_tenant_idx on public.crm_campaigns(tenant_id, created_at desc);
create index if not exists crm_campaigns_coupon_ix on public.crm_campaigns(tenant_id, coupon_id);
create index if not exists crm_campaigns_created_by_ix on public.crm_campaigns(created_by);
create trigger crm_campaigns_touch before update on public.crm_campaigns
  for each row execute function private.touch_updated_at();

-- 3. Linha do tempo: campanha e cupom ligados à interação ------------------------------------
alter table public.customer_interactions add column if not exists campaign_id uuid;
alter table public.customer_interactions add column if not exists coupon_id uuid;
alter table public.customer_interactions drop constraint if exists customer_interactions_campaign_fkey;
alter table public.customer_interactions add constraint customer_interactions_campaign_fkey
  foreign key (tenant_id, campaign_id) references public.crm_campaigns(tenant_id, id) on delete set null (campaign_id);
alter table public.customer_interactions drop constraint if exists customer_interactions_coupon_fkey;
alter table public.customer_interactions add constraint customer_interactions_coupon_fkey
  foreign key (tenant_id, coupon_id) references public.coupons(tenant_id, id) on delete set null (coupon_id);
alter table public.customer_interactions drop constraint customer_interactions_type_check;
alter table public.customer_interactions add constraint customer_interactions_type_check
  check (type in ('note', 'call', 'whatsapp', 'complaint', 'feedback', 'campaign', 'coupon', 'birthday', 'profile'));
create index if not exists customer_interactions_campaign_ix on public.customer_interactions(tenant_id, campaign_id) where campaign_id is not null;
create index if not exists customer_interactions_coupon_ix on public.customer_interactions(tenant_id, coupon_id) where coupon_id is not null;

-- 4. Critérios de segmentação por loja ------------------------------------------------------
create or replace function private.crm_valid_tiers(p jsonb)
returns boolean language plpgsql immutable set search_path = '' as $$
declare e jsonb;
begin
  if jsonb_typeof(p) <> 'array' or jsonb_array_length(p) > 6 then return false; end if;
  for e in select * from jsonb_array_elements(p) loop
    if jsonb_typeof(e) <> 'object'
       or jsonb_typeof(e->'name') <> 'string' or char_length(btrim(e->>'name')) not between 1 and 30
       or jsonb_typeof(e->'min_orders') <> 'number' or (e->>'min_orders')::numeric < 1 or (e->>'min_orders')::numeric > 100000
       or jsonb_typeof(e->'min_spent') <> 'number' or (e->>'min_spent')::numeric < 0
       or (e ? 'max_avg_gap_days' and jsonb_typeof(e->'max_avg_gap_days') not in ('number', 'null'))
       or (e ? 'min_days_customer' and jsonb_typeof(e->'min_days_customer') not in ('number', 'null')) then
      return false;
    end if;
  end loop;
  return true;
end $$;

create table if not exists public.crm_settings (
  tenant_id              uuid primary key references public.tenants(id) on delete cascade,
  inactive_days          int not null default 60 check (inactive_days between 7 and 730),
  new_days               int not null default 30 check (new_days between 1 and 365),
  recovery_windows       int[] not null default '{15,30,45,60,90}'
                         check (cardinality(recovery_windows) between 1 and 8 and 1 <= all(recovery_windows) and 730 >= all(recovery_windows)),
  frequent_min_orders    int not null default 3 check (frequent_min_orders between 2 and 1000),
  frequent_max_gap_days  int not null default 30 check (frequent_max_gap_days between 1 and 365),
  at_risk_factor         numeric(4,2) not null default 2 check (at_risk_factor between 1.2 and 10),
  high_ticket_min        numeric(12,2) check (high_ticket_min is null or high_ticket_min > 0),
  vip_tiers              jsonb not null default '[
    {"name": "Bronze", "min_orders": 3,  "min_spent": 150,  "max_avg_gap_days": null, "min_days_customer": null},
    {"name": "Prata",  "min_orders": 5,  "min_spent": 400,  "max_avg_gap_days": null, "min_days_customer": null},
    {"name": "Ouro",   "min_orders": 10, "min_spent": 1000, "max_avg_gap_days": null, "min_days_customer": null},
    {"name": "VIP",    "min_orders": 20, "min_spent": 2500, "max_avg_gap_days": null, "min_days_customer": null}]'::jsonb
                         check (private.crm_valid_tiers(vip_tiers)),
  updated_at             timestamptz not null default now(),
  updated_by             uuid references auth.users(id) default auth.uid()
);
create index if not exists crm_settings_updated_by_ix on public.crm_settings(updated_by);
create trigger crm_settings_touch before update on public.crm_settings
  for each row execute function private.touch_updated_at();

-- registro de alterações (mesma função de auditoria das tabelas de planos)
create trigger audit_crm_settings after insert or update or delete on public.crm_settings
  for each row execute function private.audit_row();
create trigger audit_crm_campaigns after insert or update or delete on public.crm_campaigns
  for each row execute function private.audit_row();

-- 5. Permissões (recurso crm, que já existe só no PRO e no MASTER) ---------------------------
insert into public.permissions(key, module, action, feature_key, description, sort_order) values
  ('crm.history',   'crm', 'view',   'crm', 'Ver histórico de compras, preferências e linha do tempo do cliente', 62),
  ('crm.campaigns', 'crm', 'manage', 'crm', 'Criar e gerenciar campanhas de relacionamento', 63),
  ('crm.settings',  'crm', 'manage', 'crm', 'Configurar segmentos, recuperação e categorias VIP', 64),
  ('crm.export',    'crm', 'view',   'crm', 'Exportar relatórios e listas de clientes do CRM', 65)
on conflict (key) do nothing;

insert into public.role_templates(base_role, permission_key) values
  ('manager', 'crm.history'), ('manager', 'crm.campaigns'), ('manager', 'crm.settings'), ('manager', 'crm.export')
on conflict do nothing;

-- Lojas existentes: o papel de sistema "gerente" recebe as mesmas 4 (só inclusões). A loja morge e as lojas de
-- teste (is_test) ficam de fora; lojas novas recebem pelo modelo do gerente.
insert into public.role_permissions(role_id, tenant_id, permission_key)
select r.id, r.tenant_id, rt.permission_key
  from public.roles r
  join public.tenants t on t.id = r.tenant_id
  join public.role_templates rt on rt.base_role = r.base_role
   and rt.permission_key in ('crm.history', 'crm.campaigns', 'crm.settings', 'crm.export')
 where r.is_system and r.key = 'manager' and r.base_role = 'manager'
   and t.id <> '2ea6de69-6406-473a-b9bf-fef3956b01e7' and t.slug <> 'morge' and not t.is_test
on conflict do nothing;

-- 6. RLS --------------------------------------------------------------------------------------
alter table public.crm_campaigns enable row level security;
alter table public.crm_settings enable row level security;

create policy crm_campaigns_select on public.crm_campaigns for select to authenticated
  using (private.can_perm(tenant_id, 'crm.view'));
create policy crm_campaigns_insert on public.crm_campaigns for insert to authenticated
  with check (private.can_perm(tenant_id, 'crm.campaigns') and created_by = (select auth.uid()));
create policy crm_campaigns_update on public.crm_campaigns for update to authenticated
  using (private.can_perm(tenant_id, 'crm.campaigns')) with check (private.can_perm(tenant_id, 'crm.campaigns'));
create policy crm_campaigns_delete on public.crm_campaigns for delete to authenticated
  using (private.can_perm(tenant_id, 'crm.campaigns'));

create policy crm_settings_select on public.crm_settings for select to authenticated
  using (private.can_perm(tenant_id, 'crm.view'));
create policy crm_settings_insert on public.crm_settings for insert to authenticated
  with check (private.can_perm(tenant_id, 'crm.settings'));
create policy crm_settings_update on public.crm_settings for update to authenticated
  using (private.can_perm(tenant_id, 'crm.settings')) with check (private.can_perm(tenant_id, 'crm.settings'));

revoke all on public.crm_campaigns, public.crm_settings from public, anon, authenticated;
grant select, insert, update, delete on public.crm_campaigns to authenticated;
grant select, insert, update on public.crm_settings to authenticated;
grant all on public.crm_campaigns, public.crm_settings to service_role;

-- 7. Telefone: mesma normalização da vitrine e chave para achar duplicados --------------------
create or replace function private.crm_phone(p text)
returns text language sql immutable set search_path = '' as $$
  select case when length(d) in (10, 11) then '55' || d else nullif(d, '') end
    from (select ltrim(regexp_replace(coalesce(p, ''), '[^0-9]', '', 'g'), '0') d) x;
$$;

-- Números brasileiros: DDD + 8 últimos dígitos (o mesmo celular com e sem o 9 extra cai na mesma chave).
create or replace function private.crm_phone_key(p text)
returns text language sql immutable set search_path = '' as $$
  select case when d ~ '^55[1-9][0-9]9?[0-9]{8}$' then substr(d, 3, 2) || right(d, 8) else d end
    from (select private.crm_phone(p) d) x;
$$;

-- 8. Base do módulo: critérios + clientes com indicadores (só da loja pedida) ----------------
create or replace function public.crm_dataset(p_tenant uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_can(p_tenant, 'crm.view');
  perform private.require_can(p_tenant, 'customers.view');
  return jsonb_build_object(
    'now', now(),
    'timezone', (select timezone from public.tenants where id = p_tenant),
    'store_name', (select name from public.tenants where id = p_tenant),
    'settings', (select to_jsonb(s) - 'tenant_id' - 'updated_by' from public.crm_settings s where s.tenant_id = p_tenant),
    'total', (select count(*) from public.customers where tenant_id = p_tenant),
    'customers', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', c.id, 'name', c.name, 'phone', c.phone, 'email', c.email, 'birth_date', c.birth_date,
        'consent', c.marketing_consent, 'tags', c.tags, 'orders_count', c.orders_count, 'total_spent', c.total_spent,
        'first_order_at', c.first_order_at, 'last_order_at', c.last_order_at, 'created_at', c.created_at,
        'last_contact_at', (select max(i.created_at) from public.customer_interactions i
                             where i.tenant_id = c.tenant_id and i.customer_id = c.id
                               and i.type in ('whatsapp', 'call', 'campaign', 'coupon', 'birthday'))
      ) order by c.last_order_at desc nulls last), '[]'::jsonb)
      from (select * from public.customers where tenant_id = p_tenant
             order by last_order_at desc nulls last, created_at desc limit 10000) c)
  );
end $$;

-- 9. Indicadores de um período (pedidos não cancelados de clientes identificados) -------------
create or replace function private.crm_period_stats(p_tenant uuid, p_from timestamptz, p_to timestamptz, p_inactive int)
returns jsonb language sql stable security definer set search_path = '' as $$
  with o as (
    select customer_id, total, created_at,
           lag(created_at) over (partition by customer_id order by created_at) prev_at
      from public.orders
     where tenant_id = p_tenant and customer_id is not null and status <> 'cancelled' and created_at < p_to
  ), p as (select * from o where created_at >= p_from),
  b as (
    select customer_id, count(*) n, sum(total) total,
           bool_or(prev_at is null) first_ever,
           bool_or(prev_at is not null and created_at - prev_at >= make_interval(days => p_inactive)) recovered
      from p group by customer_id
  )
  select jsonb_build_object(
    'orders', (select count(*) from p),
    'revenue', (select coalesce(sum(total), 0) from p),
    'buyers', (select count(*) from b),
    'new', (select count(*) from b where first_ever),
    'returning', (select count(*) from b where not first_ever),
    'recovered', (select count(*) from b where recovered),
    'repeat_in_period', (select count(*) from b where n >= 2));
$$;

create or replace function public.crm_period(p_tenant uuid, p_from timestamptz, p_to timestamptz)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_inactive int; v_tz text; v_len interval;
begin
  perform private.require_can(p_tenant, 'crm.view');
  if p_from is null or p_to is null or p_to <= p_from or p_to - p_from > interval '400 days' then
    raise exception 'Período inválido (até 400 dias)' using errcode = '22023';
  end if;
  select coalesce((select inactive_days from public.crm_settings where tenant_id = p_tenant), 60) into v_inactive;
  select timezone into v_tz from public.tenants where id = p_tenant;
  v_len := p_to - p_from;
  return jsonb_build_object(
    'from', p_from, 'to', p_to,
    'current', private.crm_period_stats(p_tenant, p_from, p_to, v_inactive),
    'previous', private.crm_period_stats(p_tenant, p_from - v_len, p_from, v_inactive),
    'evolution', (
      with o as (
        select customer_id, total, date_trunc('month', created_at at time zone v_tz) m,
               row_number() over (partition by customer_id order by created_at) rn
          from public.orders
         where tenant_id = p_tenant and customer_id is not null and status <> 'cancelled'
      ), mm as (
        select generate_series(date_trunc('month', now() at time zone v_tz) - interval '11 months',
                               date_trunc('month', now() at time zone v_tz), interval '1 month') m
      )
      select coalesce(jsonb_agg(jsonb_build_object(
               'month', to_char(mm.m, 'YYYY-MM'),
               'new', (select count(*) from o where o.rn = 1 and o.m = mm.m),
               'buyers', (select count(distinct o.customer_id) from o where o.m = mm.m),
               'revenue', (select coalesce(sum(o.total), 0) from o where o.m = mm.m)) order by mm.m), '[]'::jsonb)
        from mm));
end $$;

-- 10. Perfil completo do cliente ----------------------------------------------------------------
create or replace function public.crm_customer_profile(p_customer uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_c public.customers; v_hist boolean;
begin
  select * into v_c from public.customers where id = p_customer;
  if v_c.id is null then raise exception 'Cliente não encontrado' using errcode = 'PT404'; end if;
  perform private.require_can(v_c.tenant_id, 'crm.view');
  perform private.require_can(v_c.tenant_id, 'customers.view');
  v_hist := private.can_perm(v_c.tenant_id, 'crm.history');
  return jsonb_build_object(
    'customer', to_jsonb(v_c),
    'history_allowed', v_hist,
    'avg_gap_days', case when v_c.orders_count > 1 then
        round((extract(epoch from (v_c.last_order_at - v_c.first_order_at)) / 86400 / (v_c.orders_count - 1))::numeric, 1) end,
    'addresses', (select coalesce(jsonb_agg(jsonb_build_object('street', a.street, 'number', a.number, 'complement', a.complement,
                    'neighborhood', a.neighborhood, 'city', a.city) order by a.created_at desc), '[]'::jsonb)
                    from public.customer_addresses a where a.tenant_id = v_c.tenant_id and a.customer_id = v_c.id),
    'orders', case when v_hist then (select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'number', o.number, 'total', o.total,
                    'status', o.status, 'created_at', o.created_at, 'coupon_code', o.coupon_code, 'discount', o.discount)
                    order by o.created_at desc), '[]'::jsonb)
                    from (select * from public.orders where tenant_id = v_c.tenant_id and customer_id = v_c.id
                           order by created_at desc limit 100) o) end,
    'products', case when v_hist then (select coalesce(jsonb_agg(x order by (x->>'qty')::int desc, x->>'name'), '[]'::jsonb) from (
                    select jsonb_build_object('name', min(oi.name), 'product_id', oi.product_id, 'category', min(cat.name),
                           'qty', sum(oi.quantity), 'orders', count(distinct o.id), 'last_at', max(o.created_at)) x
                      from public.order_items oi
                      join public.orders o on o.tenant_id = oi.tenant_id and o.id = oi.order_id
                      left join public.products p on p.tenant_id = oi.tenant_id and p.id = oi.product_id
                      left join public.categories cat on cat.tenant_id = p.tenant_id and cat.id = p.category_id
                     where oi.tenant_id = v_c.tenant_id and o.customer_id = v_c.id and o.status <> 'cancelled'
                     group by coalesce(oi.product_id::text, oi.combo_id::text, 'n:' || oi.name), oi.product_id
                     order by sum(oi.quantity) desc limit 30) s) end,
    'categories', case when v_hist then (select coalesce(jsonb_agg(jsonb_build_object('name', n, 'qty', q) order by q desc), '[]'::jsonb) from (
                    select coalesce(cat.name, case when oi.combo_id is not null then 'Combos' end) n, sum(oi.quantity) q
                      from public.order_items oi
                      join public.orders o on o.tenant_id = oi.tenant_id and o.id = oi.order_id
                      left join public.products p on p.tenant_id = oi.tenant_id and p.id = oi.product_id
                      left join public.categories cat on cat.tenant_id = p.tenant_id and cat.id = p.category_id
                     where oi.tenant_id = v_c.tenant_id and o.customer_id = v_c.id and o.status <> 'cancelled'
                     group by 1 having coalesce(cat.name, case when oi.combo_id is not null then 'Combos' end) is not null
                     order by 2 desc limit 10) s) end,
    'coupons_granted', (select coalesce(jsonb_agg(jsonb_build_object('at', i.created_at, 'coupon_id', i.coupon_id, 'code', cp.code,
                    'description', cp.description, 'discount_type', cp.discount_type, 'discount_value', cp.discount_value,
                    'expires_at', cp.expires_at, 'is_active', cp.is_active,
                    'used', exists (select 1 from public.orders o where o.tenant_id = v_c.tenant_id and o.customer_id = v_c.id
                                      and o.coupon_id = i.coupon_id and o.status <> 'cancelled' and o.created_at >= i.created_at))
                    order by i.created_at desc), '[]'::jsonb)
                    from public.customer_interactions i
                    left join public.coupons cp on cp.tenant_id = i.tenant_id and cp.id = i.coupon_id
                   where i.tenant_id = v_c.tenant_id and i.customer_id = v_c.id and i.type = 'coupon'),
    'campaigns', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'status', c.status, 'last_at', x.last_at,
                    'contacts', x.n) order by x.last_at desc), '[]'::jsonb)
                    from (select campaign_id, max(created_at) last_at, count(*) n from public.customer_interactions
                           where tenant_id = v_c.tenant_id and customer_id = v_c.id and campaign_id is not null group by campaign_id) x
                    join public.crm_campaigns c on c.tenant_id = v_c.tenant_id and c.id = x.campaign_id),
    'timeline', (select coalesce(jsonb_agg(s.e order by (s.e->>'at')::timestamptz desc), '[]'::jsonb) from (
                  select u.e from (
                    select jsonb_build_object('at', v_c.created_at, 'kind', 'created', 'title', 'Cliente cadastrado', 'detail', null) e
                    union all
                    select jsonb_build_object('at', i.created_at, 'kind', i.type, 'title', i.content,
                             'detail', (select c.name from public.crm_campaigns c where c.tenant_id = i.tenant_id and c.id = i.campaign_id))
                      from public.customer_interactions i where i.tenant_id = v_c.tenant_id and i.customer_id = v_c.id
                    union all
                    select jsonb_build_object('at', o.created_at, 'kind', 'order', 'title', 'Novo pedido #' || o.number,
                             'detail', o.total::text)
                      from public.orders o where v_hist and o.tenant_id = v_c.tenant_id and o.customer_id = v_c.id
                    union all
                    select jsonb_build_object('at', h.created_at, 'kind', case h.to_status when 'delivered' then 'delivered' else 'cancelled' end,
                             'title', case h.to_status when 'delivered' then 'Compra concluída · pedido #' else 'Pedido cancelado · #' end || o.number,
                             'detail', o.total::text)
                      from public.order_status_history h
                      join public.orders o on o.tenant_id = h.tenant_id and o.id = h.order_id
                     where v_hist and h.tenant_id = v_c.tenant_id and o.customer_id = v_c.id and h.to_status in ('delivered', 'cancelled')
                    union all
                    select jsonb_build_object('at', o.created_at, 'kind', 'coupon_used', 'title', 'Cupom ' || o.coupon_code || ' utilizado no pedido #' || o.number,
                             'detail', o.discount::text)
                      from public.orders o where v_hist and o.tenant_id = v_c.tenant_id and o.customer_id = v_c.id
                       and o.coupon_code is not null and o.status <> 'cancelled'
                  ) u order by (u.e->>'at')::timestamptz desc limit 300) s)
  );
end $$;

-- 11. Quem compra um produto (público de campanha) --------------------------------------------
create or replace function public.crm_product_buyers(p_tenant uuid, p_product uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_can(p_tenant, 'crm.view');
  return (select coalesce(jsonb_agg(jsonb_build_object('customer_id', x.customer_id, 'qty', x.qty, 'last_at', x.last_at)), '[]'::jsonb)
    from (select o.customer_id, sum(oi.quantity) qty, max(o.created_at) last_at
            from public.order_items oi
            join public.orders o on o.tenant_id = oi.tenant_id and o.id = oi.order_id
           where oi.tenant_id = p_tenant and oi.product_id = p_product and o.status <> 'cancelled' and o.customer_id is not null
           group by o.customer_id) x);
end $$;

-- 12. Resultado de uma campanha (contatos registrados + pedidos nos 30 dias seguintes) ---------
create or replace function public.crm_campaign_results(p_campaign uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v public.crm_campaigns;
begin
  select * into v from public.crm_campaigns where id = p_campaign;
  if v.id is null then raise exception 'Campanha não encontrada' using errcode = 'PT404'; end if;
  perform private.require_can(v.tenant_id, 'crm.view');
  return (
    with ct as (
      select customer_id, min(created_at) first_at, count(*) n from public.customer_interactions
       where tenant_id = v.tenant_id and campaign_id = v.id group by customer_id
    ), ord as (
      select o.customer_id, o.total, o.coupon_id from public.orders o join ct on ct.customer_id = o.customer_id
       where o.tenant_id = v.tenant_id and o.status <> 'cancelled'
         and o.created_at >= ct.first_at and o.created_at < ct.first_at + interval '30 days'
    )
    select jsonb_build_object(
      'contacted', (select count(*) from ct),
      'contacts', (select coalesce(sum(n), 0) from ct),
      'contacted_ids', (select coalesce(jsonb_agg(customer_id), '[]'::jsonb) from ct),
      'buyers', (select count(distinct customer_id) from ord),
      'orders', (select count(*) from ord),
      'revenue', (select coalesce(sum(total), 0) from ord),
      'coupon_uses', case when v.coupon_id is null then null else
          (select count(*) from public.orders o where o.tenant_id = v.tenant_id and o.coupon_id = v.coupon_id
              and o.status <> 'cancelled' and o.created_at >= v.created_at) end,
      'coupon_uses_contacted', case when v.coupon_id is null then null else
          (select count(*) from ord where ord.coupon_id = v.coupon_id) end));
end $$;

-- 13. Cadastrar / editar cliente pelo CRM (telefone normalizado, aviso de duplicado, linha do tempo) --
create or replace function public.crm_save_customer(
  p_tenant uuid, p_customer uuid, p_name text, p_phone text, p_email text default null, p_birth_date date default null,
  p_notes text default null, p_tags text[] default '{}', p_consent boolean default false, p_allow_similar boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_old public.customers; v_phone text := private.crm_phone(p_phone); v_key text; v_match record; v_id uuid;
  v_changes text[] := '{}'; v_tags text[];
begin
  perform private.require_can(p_tenant, 'crm.view');
  if p_customer is null then
    perform private.require_can(p_tenant, 'customers.create');
  else
    perform private.require_can(p_tenant, 'customers.edit');
    select * into v_old from public.customers where id = p_customer and tenant_id = p_tenant for update;
    if v_old.id is null then raise exception 'Cliente não encontrado' using errcode = 'PT404'; end if;
  end if;

  if char_length(btrim(coalesce(p_name, ''))) not between 2 and 120 then
    raise exception 'Informe o nome do cliente (2 a 120 caracteres)' using errcode = '22023';
  end if;
  if v_phone is null or v_phone !~ '^[0-9]{10,15}$' then
    raise exception 'Telefone inválido: informe DDD e número' using errcode = '22023';
  end if;
  if nullif(btrim(p_email), '') is not null and btrim(p_email) !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'E-mail inválido' using errcode = '22023';
  end if;
  if p_birth_date is not null and (p_birth_date > current_date or p_birth_date < date '1900-01-01') then
    raise exception 'Data de nascimento inválida' using errcode = '22023';
  end if;
  if char_length(coalesce(p_notes, '')) > 2000 then raise exception 'Observações: até 2000 caracteres' using errcode = '22023'; end if;
  select coalesce(array_agg(distinct left(btrim(t), 30)) filter (where btrim(t) <> ''), '{}') into v_tags from unnest(coalesce(p_tags, '{}')) t;
  if cardinality(v_tags) > 20 then raise exception 'Até 20 etiquetas' using errcode = '22023'; end if;

  -- mesmo telefone em outro cadastro: bloqueia (a vitrine usaria o mesmo cliente)
  select id, name into v_match from public.customers
   where tenant_id = p_tenant and phone = v_phone and id is distinct from p_customer;
  if v_match.id is not null then
    raise exception 'Já existe um cliente com este telefone: %', v_match.name using errcode = '23505';
  end if;
  -- telefone parecido (mesmo DDD e 8 últimos dígitos, com/sem 9 ou sem DDI): pede confirmação
  v_key := private.crm_phone_key(v_phone);
  if not p_allow_similar then
    select id, name, phone into v_match from public.customers
     where tenant_id = p_tenant and id is distinct from p_customer and private.crm_phone_key(phone) = v_key limit 1;
    if v_match.id is not null then
      return jsonb_build_object('status', 'similar', 'match', jsonb_build_object('id', v_match.id, 'name', v_match.name, 'phone', v_match.phone));
    end if;
  end if;

  if p_customer is null then
    insert into public.customers(tenant_id, name, phone, email, birth_date, notes, tags, marketing_consent)
    values (p_tenant, btrim(p_name), v_phone, nullif(btrim(p_email), ''), p_birth_date, nullif(btrim(p_notes), ''), v_tags, coalesce(p_consent, false))
    returning id into v_id;
    insert into public.customer_interactions(tenant_id, customer_id, type, content, created_by)
    values (p_tenant, v_id, 'profile', 'Cadastro criado no CONNECT CRM' ||
            case when coalesce(p_consent, false) then ' · contato de marketing autorizado' else '' end, auth.uid());
    return jsonb_build_object('status', 'created', 'id', v_id);
  end if;

  if v_old.name is distinct from btrim(p_name) then v_changes := array_append(v_changes, 'nome'); end if;
  if v_old.phone is distinct from v_phone then v_changes := array_append(v_changes, 'telefone'); end if;
  if v_old.email is distinct from nullif(btrim(p_email), '') then v_changes := array_append(v_changes, 'e-mail'); end if;
  if v_old.birth_date is distinct from p_birth_date then v_changes := array_append(v_changes, 'data de nascimento'); end if;
  if v_old.notes is distinct from nullif(btrim(p_notes), '') then v_changes := array_append(v_changes, 'observações'); end if;
  if v_old.tags is distinct from v_tags then v_changes := array_append(v_changes, 'etiquetas'); end if;
  update public.customers set name = btrim(p_name), phone = v_phone, email = nullif(btrim(p_email), ''), birth_date = p_birth_date,
         notes = nullif(btrim(p_notes), ''), tags = v_tags, marketing_consent = coalesce(p_consent, false)
   where id = p_customer;
  if cardinality(v_changes) > 0 then
    insert into public.customer_interactions(tenant_id, customer_id, type, content, created_by)
    values (p_tenant, p_customer, 'profile', 'Cadastro atualizado: ' || array_to_string(v_changes, ', '), auth.uid());
  end if;
  if v_old.marketing_consent is distinct from coalesce(p_consent, false) then
    insert into public.customer_interactions(tenant_id, customer_id, type, content, created_by)
    values (p_tenant, p_customer, 'profile',
            case when p_consent then 'Contato de marketing autorizado pelo cliente' else 'Autorização de contato de marketing retirada' end, auth.uid());
  end if;
  return jsonb_build_object('status', 'updated', 'id', p_customer);
end $$;

-- 14. Registro de exportação (operação sensível) ------------------------------------------------
create or replace function public.crm_log_export(p_tenant uuid, p_kind text, p_rows int)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_can(p_tenant, 'crm.export');
  if p_kind not in ('customers', 'report', 'segment', 'recovery', 'campaign', 'birthdays', 'vip') then
    raise exception 'Tipo de exportação inválido' using errcode = '22023';
  end if;
  insert into public.audit_logs(tenant_id, actor_user_id, action, entity, entity_id, after)
  values (p_tenant, auth.uid(), 'export', 'crm', p_kind, jsonb_build_object('rows', greatest(coalesce(p_rows, 0), 0)));
end $$;

-- 15. Grants ------------------------------------------------------------------------------------
revoke all on function private.crm_valid_tiers(jsonb), private.crm_phone(text), private.crm_phone_key(text),
  private.crm_period_stats(uuid, timestamptz, timestamptz, int) from public, anon, authenticated;
grant execute on function private.crm_valid_tiers(jsonb), private.crm_phone(text), private.crm_phone_key(text) to authenticated, service_role;
revoke all on function public.crm_dataset(uuid), public.crm_period(uuid, timestamptz, timestamptz), public.crm_customer_profile(uuid),
  public.crm_product_buyers(uuid, uuid), public.crm_campaign_results(uuid),
  public.crm_save_customer(uuid, uuid, text, text, text, date, text, text[], boolean, boolean), public.crm_log_export(uuid, text, int)
  from public, anon;
grant execute on function public.crm_dataset(uuid), public.crm_period(uuid, timestamptz, timestamptz), public.crm_customer_profile(uuid),
  public.crm_product_buyers(uuid, uuid), public.crm_campaign_results(uuid),
  public.crm_save_customer(uuid, uuid, text, text, text, date, text, text[], boolean, boolean), public.crm_log_export(uuid, text, int)
  to authenticated, service_role;
