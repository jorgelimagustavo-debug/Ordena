-- =============================================================================
-- ORDENA — Migration 0039: Programa de pontos (fidelidade) integrado ao CONNECT CRM
-- Escopo: liberado pelo recurso de plano `crm`, que já existe e já está só nos planos PRO e MASTER:
-- nenhum plano, preço ou direito muda.
-- Aditiva:
--   * tabelas novas loyalty_settings (regra por loja), loyalty_rewards (prêmios) e loyalty_ledger
--     (livro-razão de pontos, só de inclusão), com RLS desde a criação;
--   * gatilho novo em orders: crédito quando o pedido passa a "entregue" (uma vez por pedido, índice único)
--     e estorno se um pedido entregue deixar de ser entregue (uma vez por pedido);
--   * 4 permissões novas do recurso crm; o papel de sistema "gerente" das lojas reais recebe as 4
--     (só inclusões; a morge e as lojas de teste ficam de fora);
--   * funções novas (loyalty_*), com checagem de recurso + permissão e isolamento por loja.
-- Resgate: cupom de uso único (prefixo PTS-) nas regras de cupom que já existem, ou brinde entregue no balcão.
-- Nada é apagado nem reescrito; nenhuma função, política, gatilho ou restrição existente muda.
-- No downgrade nada é apagado: os pontos param de render e as funções ficam bloqueadas pelo recurso.
-- Erros "não encontrado" usam PT404.
-- =============================================================================

-- 1. Regra por loja --------------------------------------------------------------------------
create table if not exists public.loyalty_settings (
  tenant_id        uuid primary key references public.tenants(id) on delete cascade,
  enabled          boolean not null default false,
  points_per_real  numeric(8,2) not null default 1 check (points_per_real > 0 and points_per_real <= 100),
  min_order_value  numeric(12,2) not null default 0 check (min_order_value >= 0 and min_order_value <= 100000),
  enabled_at       timestamptz,
  updated_at       timestamptz not null default now(),
  updated_by       uuid references auth.users(id) default auth.uid()
);
comment on table public.loyalty_settings is 'Programa de pontos (CONNECT CRM): ligado/desligado, pontos por R$ 1 e pedido mínimo. Uma linha por loja.';
create index if not exists loyalty_settings_updated_by_ix on public.loyalty_settings(updated_by);
create trigger loyalty_settings_touch before update on public.loyalty_settings
  for each row execute function private.touch_updated_at();

-- 2. Prêmios ---------------------------------------------------------------------------------
create table if not exists public.loyalty_rewards (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references public.tenants(id) on delete cascade,
  name             text not null check (char_length(btrim(name)) between 2 and 60),
  description      text check (description is null or char_length(description) <= 200),
  cost_points      int not null check (cost_points between 1 and 1000000),
  kind             text not null check (kind in ('fixed', 'percent', 'free_delivery', 'gift')),
  value            numeric(12,2) not null default 0 check (value >= 0 and value <= 100000),
  min_order_value  numeric(12,2) not null default 0 check (min_order_value >= 0 and min_order_value <= 100000),
  valid_days       int not null default 30 check (valid_days between 1 and 365),
  is_active        boolean not null default true,
  sort_order       int not null default 0,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (tenant_id, id),
  check (kind <> 'percent' or value between 1 and 100),
  check (kind <> 'fixed' or value > 0)
);
comment on table public.loyalty_rewards is 'Prêmios do programa de pontos: cupom (valor fixo, percentual, entrega grátis) ou brinde entregue no balcão.';
create index if not exists loyalty_rewards_tenant_idx on public.loyalty_rewards(tenant_id, is_active, sort_order);
create trigger loyalty_rewards_touch before update on public.loyalty_rewards
  for each row execute function private.touch_updated_at();

-- 3. Livro-razão (só inclusões, sempre por função) ----------------------------------------------
create table if not exists public.loyalty_ledger (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references public.tenants(id) on delete cascade,
  customer_id    uuid not null,
  kind           text not null check (kind in ('earn', 'reverse', 'redeem', 'refund', 'adjust')),
  points         int not null check (points <> 0 and abs(points) <= 100000000),
  order_id       uuid,
  reward_id      uuid,
  coupon_id      uuid,
  redemption_id  uuid,
  reward_name    text check (reward_name is null or char_length(reward_name) <= 60),
  note           text check (note is null or char_length(note) <= 200),
  created_by     uuid references auth.users(id) default auth.uid(),
  created_at     timestamptz not null default now(),
  unique (tenant_id, id),
  check ((kind in ('earn', 'refund') and points > 0) or (kind in ('reverse', 'redeem') and points < 0) or kind = 'adjust'),
  foreign key (tenant_id, customer_id) references public.customers(tenant_id, id) on delete cascade,
  foreign key (tenant_id, order_id) references public.orders(tenant_id, id) on delete set null (order_id),
  foreign key (tenant_id, reward_id) references public.loyalty_rewards(tenant_id, id) on delete set null (reward_id),
  foreign key (tenant_id, coupon_id) references public.coupons(tenant_id, id) on delete set null (coupon_id),
  foreign key (tenant_id, redemption_id) references public.loyalty_ledger(tenant_id, id) on delete set null (redemption_id)
);
comment on table public.loyalty_ledger is 'Livro-razão do programa de pontos. Saldo = soma de points. Crédito e estorno: no máximo um de cada por pedido.';
create index if not exists loyalty_ledger_customer_idx on public.loyalty_ledger(tenant_id, customer_id, created_at desc);
create index if not exists loyalty_ledger_tenant_created_idx on public.loyalty_ledger(tenant_id, created_at desc);
create unique index if not exists loyalty_ledger_earn_uq on public.loyalty_ledger(tenant_id, order_id) where kind = 'earn';
create unique index if not exists loyalty_ledger_reverse_uq on public.loyalty_ledger(tenant_id, order_id) where kind = 'reverse';
create unique index if not exists loyalty_ledger_refund_uq on public.loyalty_ledger(tenant_id, redemption_id) where kind = 'refund';
create index if not exists loyalty_ledger_reward_ix on public.loyalty_ledger(tenant_id, reward_id) where reward_id is not null;
create index if not exists loyalty_ledger_coupon_ix on public.loyalty_ledger(tenant_id, coupon_id) where coupon_id is not null;
create index if not exists loyalty_ledger_order_ix on public.loyalty_ledger(tenant_id, order_id) where order_id is not null;
create index if not exists loyalty_ledger_created_by_ix on public.loyalty_ledger(created_by);

-- registro de alterações da regra e dos prêmios (mesma função de auditoria das demais tabelas)
create trigger audit_loyalty_settings after insert or update or delete on public.loyalty_settings
  for each row execute function private.audit_row();
create trigger audit_loyalty_rewards after insert or update or delete on public.loyalty_rewards
  for each row execute function private.audit_row();

-- 4. Permissões (recurso crm, que já existe só no PRO e no MASTER) ------------------------------
insert into public.permissions(key, module, action, feature_key, description, sort_order) values
  ('loyalty.view',   'crm', 'view',   'crm', 'Ver saldo e extrato de pontos dos clientes', 66),
  ('loyalty.redeem', 'crm', 'manage', 'crm', 'Resgatar prêmios do programa de pontos', 67),
  ('loyalty.manage', 'crm', 'manage', 'crm', 'Configurar o programa de pontos e os prêmios', 68),
  ('loyalty.adjust', 'crm', 'edit',   'crm', 'Ajustar pontos manualmente (com motivo registrado)', 69)
on conflict (key) do nothing;

insert into public.role_templates(base_role, permission_key) values
  ('manager', 'loyalty.view'), ('manager', 'loyalty.redeem'), ('manager', 'loyalty.manage'), ('manager', 'loyalty.adjust')
on conflict do nothing;

-- Lojas existentes: o papel de sistema "gerente" recebe as mesmas 4 (só inclusões). A loja morge e as lojas de
-- teste (is_test, como a teste-basic-d2b941) ficam de fora; lojas novas recebem pelo modelo do gerente.
insert into public.role_permissions(role_id, tenant_id, permission_key)
select r.id, r.tenant_id, rt.permission_key
  from public.roles r
  join public.tenants t on t.id = r.tenant_id
  join public.role_templates rt on rt.base_role = r.base_role
   and rt.permission_key in ('loyalty.view', 'loyalty.redeem', 'loyalty.manage', 'loyalty.adjust')
 where r.is_system and r.key = 'manager' and r.base_role = 'manager'
   and t.id <> '2ea6de69-6406-473a-b9bf-fef3956b01e7' and t.slug <> 'morge' and not t.is_test
on conflict do nothing;

-- 5. RLS: leitura com permissão; escrita só pelas funções abaixo ----------------------------------
alter table public.loyalty_settings enable row level security;
alter table public.loyalty_rewards enable row level security;
alter table public.loyalty_ledger enable row level security;

create policy loyalty_settings_select on public.loyalty_settings for select to authenticated
  using (private.can_perm(tenant_id, 'loyalty.view'));
create policy loyalty_rewards_select on public.loyalty_rewards for select to authenticated
  using (private.can_perm(tenant_id, 'loyalty.view'));
create policy loyalty_ledger_select on public.loyalty_ledger for select to authenticated
  using (private.can_perm(tenant_id, 'loyalty.view'));

revoke all on public.loyalty_settings, public.loyalty_rewards, public.loyalty_ledger from public, anon, authenticated;
grant select on public.loyalty_settings, public.loyalty_rewards, public.loyalty_ledger to authenticated;
grant all on public.loyalty_settings, public.loyalty_rewards, public.loyalty_ledger to service_role;

-- 6. Regras -------------------------------------------------------------------------------------
-- Pontos de um pedido: parte inteira de (subtotal - desconto) x pontos por R$ 1; taxa de entrega não conta.
create or replace function private.loyalty_points_for(p_subtotal numeric, p_discount numeric, p_rate numeric, p_min numeric)
returns int language sql immutable set search_path = '' as $$
  select case when greatest(coalesce(p_subtotal, 0) - coalesce(p_discount, 0), 0) < coalesce(p_min, 0) then 0
              else floor(greatest(coalesce(p_subtotal, 0) - coalesce(p_discount, 0), 0) * coalesce(p_rate, 0))::int end;
$$;

create or replace function private.loyalty_balance(p_tenant uuid, p_customer uuid)
returns int language sql stable security definer set search_path = '' as $$
  select coalesce(sum(points), 0)::int from public.loyalty_ledger where tenant_id = p_tenant and customer_id = p_customer;
$$;

-- Gatilho: crédito ao entregar; estorno se um pedido entregue deixar de ser entregue.
-- Nunca impede a mudança de status do pedido: uma falha aqui vira aviso no log do banco.
create or replace function private.loyalty_on_order_status()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_s public.loyalty_settings;
  v_pts int;
begin
  if new.customer_id is null or new.status is not distinct from old.status then return new; end if;
  begin
    if new.status = 'delivered' then
      if not private.has_feature(new.tenant_id, 'crm') then return new; end if;
      select * into v_s from public.loyalty_settings where tenant_id = new.tenant_id;
      if v_s.tenant_id is null or not v_s.enabled then return new; end if;
      v_pts := private.loyalty_points_for(new.subtotal, new.discount, v_s.points_per_real, v_s.min_order_value);
      if v_pts > 0 then
        insert into public.loyalty_ledger(tenant_id, customer_id, kind, points, order_id, note, created_by)
        values (new.tenant_id, new.customer_id, 'earn', v_pts, new.id, 'Pedido #' || new.number || ' entregue', null)
        on conflict (tenant_id, order_id) where kind = 'earn' do nothing;
      end if;
    elsif old.status = 'delivered' then
      insert into public.loyalty_ledger(tenant_id, customer_id, kind, points, order_id, note, created_by)
      select e.tenant_id, e.customer_id, 'reverse', -e.points, e.order_id, 'Estorno: pedido #' || new.number || ' deixou de ser entregue', null
        from public.loyalty_ledger e
       where e.tenant_id = new.tenant_id and e.order_id = new.id and e.kind = 'earn'
      on conflict (tenant_id, order_id) where kind = 'reverse' do nothing;
    end if;
  exception when others then
    raise warning 'programa de pontos: pedido % não processado (%)', new.id, sqlerrm;
  end;
  return new;
end $$;
create trigger orders_loyalty after update of status on public.orders
  for each row execute function private.loyalty_on_order_status();

-- 7. Funções do painel ----------------------------------------------------------------------------
create or replace function public.loyalty_overview(p_tenant uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_s public.loyalty_settings; v_month timestamptz := date_trunc('month', now());
begin
  perform private.require_can(p_tenant, 'loyalty.view');
  select * into v_s from public.loyalty_settings where tenant_id = p_tenant;
  return jsonb_build_object(
    'settings', jsonb_build_object('enabled', coalesce(v_s.enabled, false), 'points_per_real', coalesce(v_s.points_per_real, 1),
      'min_order_value', coalesce(v_s.min_order_value, 0), 'enabled_at', v_s.enabled_at, 'updated_at', v_s.updated_at),
    'rewards', coalesce((select jsonb_agg(to_jsonb(r) - 'tenant_id' order by r.is_active desc, r.sort_order, r.cost_points, r.name)
                           from public.loyalty_rewards r where r.tenant_id = p_tenant), '[]'::jsonb),
    'stats', (select jsonb_build_object(
        'earned_month', coalesce(sum(points) filter (where kind = 'earn' and created_at >= v_month), 0),
        'redeemed_month', coalesce(-sum(points) filter (where kind = 'redeem' and created_at >= v_month), 0)
                          - coalesce(sum(points) filter (where kind = 'refund' and created_at >= v_month), 0),
        'redemptions_month', count(*) filter (where kind = 'redeem' and created_at >= v_month),
        'outstanding', coalesce(sum(points), 0))
      from public.loyalty_ledger where tenant_id = p_tenant),
    'customers_with_balance', (select count(*) from (select customer_id from public.loyalty_ledger where tenant_id = p_tenant
                                 group by customer_id having sum(points) > 0) s),
    'now', now());
end $$;

create or replace function public.loyalty_save_settings(p_tenant uuid, p_enabled boolean, p_points_per_real numeric, p_min_order_value numeric)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.loyalty_settings;
begin
  perform private.require_can(p_tenant, 'loyalty.manage');
  if p_points_per_real is null or p_points_per_real <= 0 or p_points_per_real > 100 or p_points_per_real <> round(p_points_per_real, 2) then
    raise exception 'Pontos por R$ 1: de 0,01 a 100' using errcode = '22023';
  end if;
  if p_min_order_value is null or p_min_order_value < 0 or p_min_order_value > 100000 then
    raise exception 'Pedido mínimo inválido' using errcode = '22023';
  end if;
  insert into public.loyalty_settings(tenant_id, enabled, points_per_real, min_order_value, enabled_at, updated_by)
  values (p_tenant, coalesce(p_enabled, false), p_points_per_real, round(p_min_order_value, 2),
          case when coalesce(p_enabled, false) then now() end, auth.uid())
  on conflict (tenant_id) do update set
    enabled = excluded.enabled, points_per_real = excluded.points_per_real, min_order_value = excluded.min_order_value,
    enabled_at = case when excluded.enabled and not public.loyalty_settings.enabled then now() else public.loyalty_settings.enabled_at end,
    updated_by = auth.uid()
  returning * into v;
  return to_jsonb(v) - 'tenant_id' - 'updated_by';
end $$;

create or replace function public.loyalty_save_reward(p_tenant uuid, p_id uuid, p_name text, p_description text, p_cost_points int,
  p_kind text, p_value numeric, p_min_order_value numeric, p_valid_days int, p_is_active boolean, p_sort_order int)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.loyalty_rewards; v_name text := btrim(coalesce(p_name, '')); v_desc text := nullif(btrim(coalesce(p_description, '')), '');
begin
  perform private.require_can(p_tenant, 'loyalty.manage');
  if char_length(v_name) not between 2 and 60 then raise exception 'Nome do prêmio: 2 a 60 caracteres' using errcode = '22023'; end if;
  if char_length(coalesce(v_desc, '')) > 200 then raise exception 'Descrição: até 200 caracteres' using errcode = '22023'; end if;
  if p_cost_points is null or p_cost_points < 1 or p_cost_points > 1000000 then raise exception 'Custo em pontos: de 1 a 1.000.000' using errcode = '22023'; end if;
  if p_kind is null or p_kind not in ('fixed', 'percent', 'free_delivery', 'gift') then raise exception 'Tipo de prêmio inválido' using errcode = '22023'; end if;
  if p_kind = 'fixed' and (p_value is null or p_value <= 0 or p_value > 100000) then raise exception 'Informe o valor do desconto' using errcode = '22023'; end if;
  if p_kind = 'percent' and (p_value is null or p_value < 1 or p_value > 100) then raise exception 'Percentual: de 1 a 100' using errcode = '22023'; end if;
  if coalesce(p_min_order_value, 0) < 0 or coalesce(p_min_order_value, 0) > 100000 then raise exception 'Pedido mínimo inválido' using errcode = '22023'; end if;
  if p_valid_days is null or p_valid_days < 1 or p_valid_days > 365 then raise exception 'Validade do cupom: de 1 a 365 dias' using errcode = '22023'; end if;
  if p_id is null then
    insert into public.loyalty_rewards(tenant_id, name, description, cost_points, kind, value, min_order_value, valid_days, is_active, sort_order)
    values (p_tenant, v_name, v_desc, p_cost_points, p_kind, case when p_kind in ('fixed', 'percent') then round(p_value, 2) else 0 end,
            round(coalesce(p_min_order_value, 0), 2), p_valid_days, coalesce(p_is_active, true), coalesce(p_sort_order, 0))
    returning * into v;
  else
    update public.loyalty_rewards set name = v_name, description = v_desc, cost_points = p_cost_points, kind = p_kind,
           value = case when p_kind in ('fixed', 'percent') then round(p_value, 2) else 0 end,
           min_order_value = round(coalesce(p_min_order_value, 0), 2), valid_days = p_valid_days,
           is_active = coalesce(p_is_active, is_active), sort_order = coalesce(p_sort_order, sort_order)
     where id = p_id and tenant_id = p_tenant
    returning * into v;
    if v.id is null then raise exception 'Prêmio não encontrado' using errcode = 'PT404'; end if;
  end if;
  return to_jsonb(v) - 'tenant_id';
end $$;

-- Saldo, extrato e prêmios disponíveis de um cliente
create or replace function public.loyalty_customer(p_customer uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_c public.customers; v_s public.loyalty_settings;
begin
  select * into v_c from public.customers where id = p_customer;
  if v_c.id is null then raise exception 'Cliente não encontrado' using errcode = 'PT404'; end if;
  perform private.require_can(v_c.tenant_id, 'loyalty.view');
  select * into v_s from public.loyalty_settings where tenant_id = v_c.tenant_id;
  return jsonb_build_object(
    'enabled', coalesce(v_s.enabled, false),
    'balance', private.loyalty_balance(v_c.tenant_id, v_c.id),
    'entries', coalesce((select jsonb_agg(x order by x.created_at desc, x.id) from (
        select l.id, l.kind, l.points, l.created_at, l.note, l.reward_name, l.order_id, o.number as order_number,
               l.coupon_id, cp.code as coupon_code, cp.used_count > 0 as coupon_used, cp.is_active as coupon_active, cp.expires_at as coupon_expires_at,
               exists (select 1 from public.loyalty_ledger r where r.tenant_id = l.tenant_id and r.kind = 'refund' and r.redemption_id = l.id) as refunded
          from public.loyalty_ledger l
          left join public.orders o on o.tenant_id = l.tenant_id and o.id = l.order_id
          left join public.coupons cp on cp.tenant_id = l.tenant_id and cp.id = l.coupon_id
         where l.tenant_id = v_c.tenant_id and l.customer_id = v_c.id
         order by l.created_at desc, l.id limit 100) x), '[]'::jsonb),
    'rewards', coalesce((select jsonb_agg(to_jsonb(r) - 'tenant_id' order by r.sort_order, r.cost_points, r.name)
                           from public.loyalty_rewards r where r.tenant_id = v_c.tenant_id and r.is_active), '[]'::jsonb),
    'now', now());
end $$;

-- Resgate: trava o cliente (dois resgates ao mesmo tempo não deixam saldo negativo), debita e gera o cupom.
create or replace function public.loyalty_redeem(p_customer uuid, p_reward uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_c public.customers; v_r public.loyalty_rewards; v_s public.loyalty_settings;
  v_bal int; v_code text; v_coupon uuid; v_exp timestamptz; v_entry uuid; i int := 0; v_tz text;
begin
  select * into v_c from public.customers where id = p_customer;
  if v_c.id is null then raise exception 'Cliente não encontrado' using errcode = 'PT404'; end if;
  perform private.require_can(v_c.tenant_id, 'loyalty.redeem');
  perform 1 from public.customers where id = v_c.id for update;
  select * into v_s from public.loyalty_settings where tenant_id = v_c.tenant_id;
  if v_s.tenant_id is null or not v_s.enabled then raise exception 'O programa de pontos está desligado' using errcode = '22023'; end if;
  select * into v_r from public.loyalty_rewards where id = p_reward and tenant_id = v_c.tenant_id;
  if v_r.id is null then raise exception 'Prêmio não encontrado' using errcode = 'PT404'; end if;
  if not v_r.is_active then raise exception 'Prêmio desativado' using errcode = '22023'; end if;
  v_bal := private.loyalty_balance(v_c.tenant_id, v_c.id);
  if v_bal < v_r.cost_points then
    raise exception 'Saldo insuficiente: o cliente tem % pontos e o prêmio custa %', v_bal, v_r.cost_points using errcode = '22023';
  end if;
  if v_r.kind <> 'gift' then
    perform private.require_feature(v_c.tenant_id, 'coupons');
    -- Vale até 23:59:59 do último dia no fuso da loja (padrão America/Sao_Paulo).
    select coalesce(timezone, 'America/Sao_Paulo') into v_tz from public.tenants where id = v_c.tenant_id;
    v_exp := ((date_trunc('day', now() at time zone v_tz) + make_interval(days => v_r.valid_days + 1) - interval '1 second')
              at time zone v_tz);
    loop
      i := i + 1;
      v_code := 'PTS-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
      begin
        insert into public.coupons(tenant_id, code, description, discount_type, discount_value, min_order_value, max_uses, starts_at, expires_at, is_active)
        values (v_c.tenant_id, v_code, 'Resgate de pontos: ' || v_r.name, v_r.kind,
                case when v_r.kind = 'free_delivery' then 0 else v_r.value end, v_r.min_order_value, 1, now(), v_exp, true)
        returning id into v_coupon;
        exit;
      exception when unique_violation then
        if i >= 5 then raise exception 'Não foi possível gerar o código do cupom; tente de novo' using errcode = '40001'; end if;
      end;
    end loop;
  end if;
  insert into public.loyalty_ledger(tenant_id, customer_id, kind, points, reward_id, coupon_id, reward_name, note)
  values (v_c.tenant_id, v_c.id, 'redeem', -v_r.cost_points, v_r.id, v_coupon, v_r.name,
          case when v_coupon is null then 'Brinde entregue no balcão' else 'Cupom ' || v_code end)
  returning id into v_entry;
  insert into public.customer_interactions(tenant_id, customer_id, type, content, coupon_id, created_by)
  values (v_c.tenant_id, v_c.id, case when v_coupon is null then 'note' else 'coupon' end,
          'Resgate de ' || v_r.cost_points || ' pontos: ' || v_r.name || coalesce(' (cupom ' || v_code || ')', ' (brinde no balcão)'),
          v_coupon, auth.uid());
  return jsonb_build_object('entry_id', v_entry, 'kind', v_r.kind, 'reward_name', v_r.name, 'cost_points', v_r.cost_points,
    'coupon_code', v_code, 'coupon_id', v_coupon, 'expires_at', v_exp, 'balance', v_bal - v_r.cost_points);
end $$;

-- Desfaz um resgate: só se o cupom ainda não foi usado (o cupom é desativado) ou se foi brinde; devolve os pontos.
create or replace function public.loyalty_cancel_redemption(p_entry uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_l public.loyalty_ledger; v_used int;
begin
  select * into v_l from public.loyalty_ledger where id = p_entry;
  if v_l.id is null or v_l.kind <> 'redeem' then raise exception 'Resgate não encontrado' using errcode = 'PT404'; end if;
  perform private.require_can(v_l.tenant_id, 'loyalty.redeem');
  perform 1 from public.customers where tenant_id = v_l.tenant_id and id = v_l.customer_id for update;
  if exists (select 1 from public.loyalty_ledger where tenant_id = v_l.tenant_id and kind = 'refund' and redemption_id = v_l.id) then
    raise exception 'Este resgate já foi desfeito' using errcode = '22023';
  end if;
  if v_l.coupon_id is not null then
    select used_count into v_used from public.coupons where tenant_id = v_l.tenant_id and id = v_l.coupon_id for update;
    if coalesce(v_used, 0) > 0 then raise exception 'O cupom já foi usado; o resgate não pode ser desfeito' using errcode = '22023'; end if;
    update public.coupons set is_active = false where tenant_id = v_l.tenant_id and id = v_l.coupon_id;
  end if;
  insert into public.loyalty_ledger(tenant_id, customer_id, kind, points, reward_id, coupon_id, redemption_id, reward_name, note)
  values (v_l.tenant_id, v_l.customer_id, 'refund', -v_l.points, v_l.reward_id, v_l.coupon_id, v_l.id, v_l.reward_name, 'Resgate desfeito');
  return jsonb_build_object('balance', private.loyalty_balance(v_l.tenant_id, v_l.customer_id));
end $$;

-- Ajuste manual com motivo (fica no extrato, com quem fez)
create or replace function public.loyalty_adjust(p_customer uuid, p_points int, p_note text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_c public.customers; v_bal int; v_note text := btrim(coalesce(p_note, ''));
begin
  select * into v_c from public.customers where id = p_customer;
  if v_c.id is null then raise exception 'Cliente não encontrado' using errcode = 'PT404'; end if;
  perform private.require_can(v_c.tenant_id, 'loyalty.adjust');
  perform 1 from public.customers where id = v_c.id for update;
  if not exists (select 1 from public.loyalty_settings where tenant_id = v_c.tenant_id and enabled) then
    raise exception 'O programa de pontos está desligado' using errcode = '22023';
  end if;
  if p_points is null or p_points = 0 or abs(p_points) > 100000 then raise exception 'Ajuste: de -100.000 a 100.000 pontos, diferente de zero' using errcode = '22023'; end if;
  if char_length(v_note) not between 3 and 200 then raise exception 'Informe o motivo do ajuste (3 a 200 caracteres)' using errcode = '22023'; end if;
  v_bal := private.loyalty_balance(v_c.tenant_id, v_c.id);
  if v_bal + p_points < 0 then raise exception 'O saldo não pode ficar negativo (saldo atual: %)', v_bal using errcode = '22023'; end if;
  insert into public.loyalty_ledger(tenant_id, customer_id, kind, points, note) values (v_c.tenant_id, v_c.id, 'adjust', p_points, v_note);
  return jsonb_build_object('balance', v_bal + p_points);
end $$;

-- 8. Grants ------------------------------------------------------------------------------------------
revoke all on function private.loyalty_points_for(numeric, numeric, numeric, numeric), private.loyalty_balance(uuid, uuid),
  private.loyalty_on_order_status() from public, anon, authenticated;
grant execute on function private.loyalty_points_for(numeric, numeric, numeric, numeric), private.loyalty_balance(uuid, uuid) to service_role;
revoke all on function public.loyalty_overview(uuid), public.loyalty_save_settings(uuid, boolean, numeric, numeric),
  public.loyalty_save_reward(uuid, uuid, text, text, int, text, numeric, numeric, int, boolean, int),
  public.loyalty_customer(uuid), public.loyalty_redeem(uuid, uuid), public.loyalty_cancel_redemption(uuid), public.loyalty_adjust(uuid, int, text)
  from public, anon;
grant execute on function public.loyalty_overview(uuid), public.loyalty_save_settings(uuid, boolean, numeric, numeric),
  public.loyalty_save_reward(uuid, uuid, text, text, int, text, numeric, numeric, int, boolean, int),
  public.loyalty_customer(uuid), public.loyalty_redeem(uuid, uuid), public.loyalty_cancel_redemption(uuid), public.loyalty_adjust(uuid, int, text)
  to authenticated, service_role;
