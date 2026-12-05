-- =============================================================================
-- ORDENA — Migration 0002: Motor de autorização
--   Camada 1: plano/assinatura/exceções  -> private.effective_entitlements()
--   Camada 2: papel/permissões do usuário -> private.has_permission()
--   Operação permitida somente quando AMBAS permitem -> private.can()
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Identidade de plataforma
-- ---------------------------------------------------------------------------
create or replace function private.is_platform_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.platform_admins where user_id = auth.uid());
$$;

create or replace function private.is_platform_owner()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.platform_admins
                  where user_id = auth.uid() and role = 'platform_owner');
$$;

-- ---------------------------------------------------------------------------
-- Vínculo do usuário com o tenant
-- ---------------------------------------------------------------------------
create or replace function private.is_tenant_member(p_tenant uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.tenant_users
                  where tenant_id = p_tenant and user_id = auth.uid() and status = 'active');
$$;

create or replace function private.member_id(p_tenant uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select id from public.tenant_users
   where tenant_id = p_tenant and user_id = auth.uid() and status = 'active';
$$;

create or replace function private.is_tenant_owner(p_tenant uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.tenant_users tu
                   join public.roles r on r.id = tu.role_id
                  where tu.tenant_id = p_tenant and tu.user_id = auth.uid()
                    and tu.status = 'active' and r.base_role = 'owner');
$$;

-- Permissão do funcionário (independente do plano). Owner tem todas.
create or replace function private.has_permission_for(p_tenant uuid, p_user uuid, p_permission text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
      from public.tenant_users tu
      join public.roles r on r.id = tu.role_id
      join public.tenants t on t.id = tu.tenant_id
     where tu.tenant_id = p_tenant
       and tu.user_id = p_user
       and tu.status = 'active'
       and t.status <> 'cancelled'
       and (r.base_role = 'owner'
            or exists (select 1 from public.role_permissions rp
                        where rp.role_id = r.id and rp.permission_key = p_permission))
  );
$$;

create or replace function private.has_permission(p_tenant uuid, p_permission text)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.has_permission_for(p_tenant, auth.uid(), p_permission);
$$;

-- ---------------------------------------------------------------------------
-- Assinatura vigente e validade
-- ---------------------------------------------------------------------------
create or replace function private.subscription_is_valid(s public.subscriptions)
returns boolean language sql stable set search_path = '' as $$
  select case s.status
    when 'trialing' then s.trial_ends_at is not null and s.trial_ends_at > now()
    when 'active'   then s.current_period_end is null
                         or s.current_period_end > now()
                         or (s.grace_until is not null and s.grace_until > now())
    when 'past_due' then s.grace_until is not null and s.grace_until > now()
    else false
  end;
$$;

create or replace function private.current_subscription(p_tenant uuid)
returns public.subscriptions language sql stable security definer set search_path = '' as $$
  select * from public.subscriptions where tenant_id = p_tenant and is_current limit 1;
$$;

-- ---------------------------------------------------------------------------
-- Direitos efetivos do tenant
--   1) tenant ativo (suspenso/cancelado => nenhum direito)
--   2) assinatura vigente válida => direitos da VERSÃO contratada
--   3) exceções administrativas ativas sobrepõem (sem alterar o plano)
-- Recursos inexistentes no plano => desabilitados. Limites: null = ilimitado.
-- ---------------------------------------------------------------------------
create or replace function private.effective_entitlements(p_tenant uuid)
returns table (feature_key text, kind text, enabled boolean, limit_value int,
               config jsonb, source text)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_tenant_status text;
  v_sub public.subscriptions;
  v_valid boolean := false;
begin
  select t.status into v_tenant_status from public.tenants t where t.id = p_tenant;
  if v_tenant_status is null then return; end if;

  select * into v_sub from public.subscriptions s where s.tenant_id = p_tenant and s.is_current;
  if found then v_valid := private.subscription_is_valid(v_sub); end if;

  return query
  with base as (
    select fc.key, fc.kind,
           coalesce(pe.enabled, false) as enabled,
           case when coalesce(pe.enabled,false) then pe.limit_value else 0 end as limit_value,
           coalesce(pe.config, '{}'::jsonb) as config,
           case when pe.feature_key is not null then 'plan' else 'none' end as source
      from public.feature_catalog fc
      left join public.plan_entitlements pe
             on pe.feature_key = fc.key
            and v_valid
            and pe.plan_version_id = v_sub.plan_version_id
     where fc.is_active
  ),
  ovr as (
    select distinct on (te.feature_key) te.*
      from public.tenant_entitlements te
     where te.tenant_id = p_tenant
       and te.revoked_at is null
       and te.starts_at <= now()
       and (te.expires_at is null or te.expires_at > now())
     order by te.feature_key, te.created_at desc
  )
  select b.key,
         b.kind,
         case when v_tenant_status <> 'active' then false
              else coalesce(o.enabled, case when o.id is not null and (o.unlimited or o.limit_value is not null) then true end, b.enabled) end,
         case when v_tenant_status <> 'active' then 0
              when o.id is not null and o.enabled is false then 0
              when o.id is not null and o.unlimited then null
              when o.id is not null and o.limit_value is not null then o.limit_value
              when o.id is not null and o.enabled is true and b.enabled is false and b.kind = 'limit' then null
              else b.limit_value end,
         coalesce(o.config, b.config),
         case when v_tenant_status <> 'active' then 'tenant_' || v_tenant_status
              when o.id is not null then 'exception'
              when not v_valid then 'no_valid_subscription'
              else b.source end
    from base b
    left join ovr o on o.feature_key = b.key;
end $$;

create or replace function private.has_feature(p_tenant uuid, p_feature text)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select e.enabled from private.effective_entitlements(p_tenant) e
                    where e.feature_key = p_feature), false);
$$;

-- Plano E permissão
create or replace function private.can(p_tenant uuid, p_feature text, p_permission text)
returns boolean language sql stable security definer set search_path = '' as $$
  select (p_feature is null or private.has_feature(p_tenant, p_feature))
     and private.has_permission(p_tenant, p_permission);
$$;

-- Permissão cujo módulo exige recurso (lê feature_key do catálogo de permissões)
create or replace function private.can_perm(p_tenant uuid, p_permission text)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.can(p_tenant,
                     (select p.feature_key from public.permissions p where p.key = p_permission),
                     p_permission);
$$;

-- ---------------------------------------------------------------------------
-- Limites: verificação com lock (à prova de corrida e de chamadas diretas)
-- ---------------------------------------------------------------------------
create or replace function private.limit_of(p_tenant uuid, p_limit text)
returns int language sql stable security definer set search_path = '' as $$
  -- retorna -1 para ilimitado
  select case when e.enabled is not true then 0
              when e.limit_value is null then -1
              else e.limit_value end
    from private.effective_entitlements(p_tenant) e where e.feature_key = p_limit;
$$;

create or replace function private.suggest_plan_for(p_feature text, p_needed int default null)
returns text language sql stable security definer set search_path = '' as $$
  select p.name
    from public.plans p
    join public.plan_entitlements pe on pe.plan_version_id = p.current_version_id
    join public.plan_versions v on v.id = p.current_version_id
   where p.is_active and p.is_public and pe.feature_key = p_feature and pe.enabled
     and (p_needed is null or pe.limit_value is null or pe.limit_value >= p_needed)
   order by v.price_monthly asc
   limit 1;
$$;

create or replace function private.consume_limit(p_tenant uuid, p_limit text, p_delta int)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_current int;
  v_max int;
  v_suggest text;
  v_name text;
begin
  -- remoção em cascata de um tenant: nada a contabilizar
  if p_delta < 0 and not exists (select 1 from public.tenants where id = p_tenant) then
    return;
  end if;
  insert into public.usage_counters(tenant_id, limit_key, current_value)
  values (p_tenant, p_limit, 0) on conflict do nothing;

  select current_value into v_current from public.usage_counters
   where tenant_id = p_tenant and limit_key = p_limit for update;

  if p_delta > 0 then
    v_max := coalesce(private.limit_of(p_tenant, p_limit), 0);
    if v_max <> -1 and v_current + p_delta > v_max then
      select name into v_name from public.feature_catalog where key = p_limit;
      v_suggest := private.suggest_plan_for(p_limit, v_current + p_delta);
      raise exception using
        errcode = 'P0402',
        message = format('Limite atingido: %s (%s de %s).', coalesce(v_name, p_limit), v_current, v_max),
        detail  = jsonb_build_object('code','limit_reached','limit',p_limit,'current',v_current,
                                     'max',v_max,'suggested_plan',v_suggest)::text,
        hint    = coalesce('Faça upgrade para o plano ' || v_suggest || ' para ampliar a capacidade.',
                           'Fale com o suporte para ampliar a capacidade.');
    end if;
  end if;

  update public.usage_counters
     set current_value = greatest(0, current_value + p_delta), updated_at = now()
   where tenant_id = p_tenant and limit_key = p_limit;
end $$;

-- Exige recurso (para RPCs) com erro padronizado
create or replace function private.require_feature(p_tenant uuid, p_feature text)
returns void language plpgsql stable security definer set search_path = '' as $$
declare v_suggest text; v_name text;
begin
  if not private.has_feature(p_tenant, p_feature) then
    select name into v_name from public.feature_catalog where key = p_feature;
    v_suggest := private.suggest_plan_for(p_feature);
    raise exception using
      errcode = 'P0403',
      message = format('O recurso "%s" não está disponível no plano atual.', coalesce(v_name, p_feature)),
      detail  = jsonb_build_object('code','feature_locked','feature',p_feature,'suggested_plan',v_suggest)::text,
      hint    = coalesce('Disponível no plano ' || v_suggest || '.', 'Recurso indisponível.');
  end if;
end $$;

create or replace function private.require_permission(p_tenant uuid, p_permission text)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.has_permission(p_tenant, p_permission) then
    raise exception using errcode = '42501',
      message = 'Você não tem permissão para executar esta ação.',
      detail  = jsonb_build_object('code','permission_denied','permission',p_permission)::text;
  end if;
end $$;

create or replace function private.require_can(p_tenant uuid, p_permission text)
returns void language plpgsql stable security definer set search_path = '' as $$
declare v_feature text;
begin
  select feature_key into v_feature from public.permissions where key = p_permission;
  if v_feature is not null then perform private.require_feature(p_tenant, v_feature); end if;
  perform private.require_permission(p_tenant, p_permission);
end $$;

create or replace function private.require_platform_admin()
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_platform_admin() then
    raise exception using errcode = '42501', message = 'Acesso restrito à administração da plataforma.';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- RPCs públicas de leitura de direitos (frontend usa apenas para exibir UI;
-- a aplicação das regras ocorre no banco)
-- ---------------------------------------------------------------------------
create or replace function public.get_my_entitlements(p_tenant uuid)
returns table (feature_key text, kind text, enabled boolean, limit_value int, config jsonb,
               source text, used int)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not (private.is_tenant_member(p_tenant) or private.is_platform_admin()) then
    raise exception using errcode = '42501', message = 'Acesso negado.';
  end if;
  return query
    select e.feature_key, e.kind, e.enabled, e.limit_value, e.config, e.source,
           coalesce(u.current_value, 0)
      from private.effective_entitlements(p_tenant) e
      left join public.usage_counters u on u.tenant_id = p_tenant and u.limit_key = e.feature_key;
end $$;

create or replace function public.get_my_permissions(p_tenant uuid)
returns setof text language sql stable security definer set search_path = '' as $$
  select p.key from public.permissions p where private.has_permission(p_tenant, p.key);
$$;

create or replace function public.get_my_context()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'user_id', auth.uid(),
    'platform_role', (select role from public.platform_admins where user_id = auth.uid()),
    'memberships', coalesce((
      select jsonb_agg(jsonb_build_object(
               'tenant_id', t.id, 'slug', t.slug, 'name', t.name, 'tenant_status', t.status,
               'is_test', t.is_test, 'role_key', r.key, 'role_name', r.name,
               'base_role', r.base_role, 'member_id', tu.id) order by t.name)
        from public.tenant_users tu
        join public.tenants t on t.id = tu.tenant_id
        join public.roles r on r.id = tu.role_id
       where tu.user_id = auth.uid() and tu.status = 'active'), '[]'::jsonb)
  );
$$;

revoke all on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated, service_role;
-- a vitrine pública (anon) precisa avaliar se o cardápio do tenant está liberado
grant execute on function private.has_feature(uuid, text) to anon;
