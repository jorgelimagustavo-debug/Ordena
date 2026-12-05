-- =============================================================================
-- ORDENA — Migration 0009: Administração da plataforma (MASTER) e Simulador
-- Toda ação administrativa exige motivo e fica registrada (audit_logs +
-- subscription_events). O simulador opera SOMENTE em tenants is_test e usa o
-- MESMO motor (mesmas funções) do fluxo real.
-- =============================================================================

create or replace function private.require_reason(p_reason text)
returns void language plpgsql immutable set search_path = '' as $$
begin
  if coalesce(length(trim(p_reason)), 0) < 3 then
    raise exception 'Informe o motivo da operação administrativa' using errcode = '22023';
  end if;
end $$;

create or replace function private.admin_log(p_tenant uuid, p_action text, p_entity text, p_entity_id text,
                                             p_after jsonb, p_reason text)
returns void language sql security definer set search_path = '' as $$
  insert into public.audit_logs(tenant_id, actor_user_id, action, entity, entity_id, after, reason)
  values (p_tenant, auth.uid(), p_action, p_entity, p_entity_id, p_after, p_reason);
$$;

-- ---------------------------------------------------------------------------
-- Estabelecimentos
-- ---------------------------------------------------------------------------
create or replace function public.admin_create_tenant(p_name text, p_slug text, p_owner_email text,
                                                      p_plan_code text, p_whatsapp text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_owner uuid; v_id uuid;
begin
  perform private.require_platform_admin();
  select id into v_owner from auth.users where lower(email) = lower(trim(p_owner_email));
  if v_owner is null then
    raise exception 'O proprietário precisa ter uma conta cadastrada (%).', p_owner_email using errcode = 'P0002';
  end if;
  insert into public.profiles(id) values (v_owner) on conflict do nothing;
  v_id := private.provision_tenant(p_name, lower(p_slug), v_owner, p_plan_code, p_whatsapp, false);
  perform private.admin_log(v_id, 'admin_create_tenant', 'tenants', v_id::text,
                            jsonb_build_object('owner', p_owner_email, 'plan', p_plan_code), 'Cadastro pelo MASTER');
  return v_id;
end $$;

create or replace function public.admin_set_tenant_status(p_tenant uuid, p_status text, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_platform_admin();
  perform private.require_reason(p_reason);
  if p_status not in ('active','suspended','cancelled') then
    raise exception 'Status inválido' using errcode = '22023';
  end if;
  update public.tenants set status = p_status, status_reason = p_reason where id = p_tenant;
  if not found then raise exception 'Estabelecimento não encontrado' using errcode = 'P0002'; end if;
  perform private.admin_log(p_tenant, 'tenant_status_' || p_status, 'tenants', p_tenant::text, null, p_reason);
end $$;

create or replace function public.admin_update_tenant(p_tenant uuid, p_name text, p_slug text, p_email text,
                                                      p_phone text, p_whatsapp text, p_document text, p_legal_name text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_platform_admin();
  if p_slug is not null and p_slug <> (select slug from public.tenants where id = p_tenant)
     and not public.check_slug_available(lower(p_slug)) then
    raise exception 'Endereço (slug) indisponível' using errcode = '23505';
  end if;
  update public.tenants set name = coalesce(p_name, name), slug = coalesce(lower(p_slug), slug),
         email = p_email, phone = private.normalize_phone(p_phone), whatsapp = private.normalize_phone(p_whatsapp),
         document = p_document, legal_name = p_legal_name
   where id = p_tenant;
end $$;

-- ---------------------------------------------------------------------------
-- Assinaturas: intervenção administrativa (autorização legítima, auditada)
-- ---------------------------------------------------------------------------
create or replace function public.admin_set_subscription(p_tenant uuid, p_plan_version uuid, p_cycle text,
     p_status text, p_period_end timestamptz, p_price numeric, p_reason text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_old public.subscriptions; v_v public.plan_versions; v_new uuid;
begin
  perform private.require_platform_admin();
  perform private.require_reason(p_reason);
  if p_status not in ('active','trialing') then raise exception 'Status inválido' using errcode = '22023'; end if;
  if p_cycle not in ('monthly','yearly') then raise exception 'Periodicidade inválida' using errcode = '22023'; end if;
  select * into v_v from public.plan_versions where id = p_plan_version and status in ('published','archived');
  if v_v.id is null then raise exception 'Versão de plano inválida' using errcode = '22023'; end if;
  if p_period_end is not null and p_period_end <= now() then
    raise exception 'A data final deve ser futura' using errcode = '22023';
  end if;

  select * into v_old from public.subscriptions where tenant_id = p_tenant and is_current for update;
  if v_old.id is not null then
    update public.subscriptions set is_current = false,
           status = case when status in ('active','trialing','past_due','incomplete') then 'cancelled' else status end,
           cancelled_at = coalesce(cancelled_at, now())
     where id = v_old.id;
    perform private.log_sub_event(v_old.id, p_tenant, 'replaced_by_admin', v_old.status, 'cancelled',
              jsonb_build_object('reason', p_reason));
  end if;
  insert into public.subscriptions(tenant_id, plan_id, plan_version_id, status, billing_cycle, contracted_price,
         currency, trial_ends_at, current_period_start, current_period_end, provider)
  values (p_tenant, v_v.plan_id, v_v.id, p_status, p_cycle,
          coalesce(p_price, private.version_price(v_v.id, p_cycle)), v_v.currency,
          case when p_status = 'trialing' then coalesce(p_period_end, now() + interval '14 days') end,
          case when p_status = 'active' then now() end,
          case when p_status = 'active' then p_period_end end,
          'manual')
  returning id into v_new;
  perform private.log_sub_event(v_new, p_tenant, 'admin_assigned', v_old.status, p_status,
            jsonb_build_object('reason', p_reason, 'plan_version_id', v_v.id, 'price', p_price,
                               'period_end', p_period_end));
  perform private.admin_log(p_tenant, 'admin_set_subscription', 'subscriptions', v_new::text,
            jsonb_build_object('plan_version_id', v_v.id, 'status', p_status), p_reason);
  return v_new;
end $$;

create or replace function public.admin_subscription_action(p_tenant uuid, p_action text, p_reason text,
                                                            p_days int default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v_s public.subscriptions; v_interval interval;
begin
  perform private.require_platform_admin();
  perform private.require_reason(p_reason);
  select * into v_s from public.subscriptions where tenant_id = p_tenant and is_current for update;
  if v_s.id is null then raise exception 'Sem assinatura' using errcode = 'P0002'; end if;
  v_interval := case v_s.billing_cycle when 'yearly' then interval '1 year' else interval '1 month' end;
  if p_action = 'suspend' then
    update public.subscriptions set status = 'suspended' where id = v_s.id;
  elsif p_action = 'reactivate' then
    -- reativação administrativa: um período concedido sem cobrança, auditado
    update public.subscriptions set status = 'active', grace_until = null, cancel_at_period_end = false,
           current_period_start = now(), current_period_end = now() + v_interval, cancelled_at = null
     where id = v_s.id;
  elsif p_action = 'extend_trial' then
    if v_s.status not in ('trialing','expired') then
      raise exception 'Somente assinaturas em teste podem ter o teste estendido' using errcode = '22023';
    end if;
    update public.subscriptions set status = 'trialing',
           trial_ends_at = greatest(coalesce(trial_ends_at, now()), now()) + make_interval(days => coalesce(p_days, 7))
     where id = v_s.id;
  elsif p_action = 'extend_period' then
    update public.subscriptions set current_period_end = coalesce(current_period_end, now()) + make_interval(days => coalesce(p_days, 30)),
           status = case when status in ('past_due','suspended') then 'active' else status end, grace_until = null
     where id = v_s.id;
  elsif p_action = 'mark_past_due' then
    update public.subscriptions set status = 'past_due',
           grace_until = now() + make_interval(days => coalesce(p_days, (private.setting('grace_days'))::text::int))
     where id = v_s.id;
  elsif p_action = 'cancel' then
    update public.subscriptions set status = 'cancelled', cancelled_at = now() where id = v_s.id;
  else
    raise exception 'Ação inválida' using errcode = '22023';
  end if;
  perform private.log_sub_event(v_s.id, p_tenant, 'admin_' || p_action, v_s.status,
            (select status from public.subscriptions where id = v_s.id),
            jsonb_build_object('reason', p_reason, 'days', p_days));
end $$;

-- ---------------------------------------------------------------------------
-- Exceções administrativas
-- ---------------------------------------------------------------------------
create or replace function public.admin_grant_exception(p_tenant uuid, p_feature text, p_enabled boolean,
     p_limit int, p_unlimited boolean, p_expires_at timestamptz, p_reason text, p_starts_at timestamptz default now())
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_kind text; v_id uuid;
begin
  perform private.require_platform_admin();
  perform private.require_reason(p_reason);
  select kind into v_kind from public.feature_catalog where key = p_feature;
  if v_kind is null then raise exception 'Recurso desconhecido' using errcode = '22023'; end if;
  if v_kind = 'limit' and p_enabled is distinct from false and p_limit is null and not coalesce(p_unlimited, false) then
    raise exception 'Informe o novo limite ou marque ilimitado' using errcode = '22023';
  end if;
  insert into public.tenant_entitlements(tenant_id, feature_key, enabled, limit_value, unlimited, reason,
                                         granted_by, starts_at, expires_at)
  values (p_tenant, p_feature, p_enabled, p_limit, coalesce(p_unlimited, false), p_reason, auth.uid(),
          coalesce(p_starts_at, now()), p_expires_at)
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.admin_revoke_exception(p_exception uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_platform_admin();
  perform private.require_reason(p_reason);
  update public.tenant_entitlements set revoked_at = now(), revoked_by = auth.uid(),
         reason = reason || ' | Revogação: ' || p_reason
   where id = p_exception and revoked_at is null;
  if not found then raise exception 'Exceção não encontrada ou já revogada' using errcode = 'P0002'; end if;
end $$;

-- ---------------------------------------------------------------------------
-- Planos e versões
-- ---------------------------------------------------------------------------
create or replace function public.admin_create_plan(p_code text, p_name text, p_description text,
                                                    p_price_monthly numeric, p_price_yearly numeric, p_trial_days int)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_plan uuid; v_ver uuid;
begin
  perform private.require_platform_admin();
  insert into public.plans(code, name, description, is_public, sort_order)
  values (lower(p_code), p_name, p_description, false,
          coalesce((select max(sort_order) + 10 from public.plans), 10))
  returning id into v_plan;
  insert into public.plan_versions(plan_id, version, price_monthly, price_yearly, trial_days, created_by)
  values (v_plan, 1, p_price_monthly, p_price_yearly, coalesce(p_trial_days, 0), auth.uid())
  returning id into v_ver;
  insert into public.plan_entitlements(plan_version_id, feature_key, enabled, limit_value)
  select v_ver, key, false, case when kind = 'limit' then 0 end from public.feature_catalog;
  return v_plan;
end $$;

-- Nova versão em rascunho copiada de uma existente (padrão: a atual)
create or replace function public.admin_new_plan_version(p_plan uuid, p_from_version uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_src public.plan_versions; v_new uuid;
begin
  perform private.require_platform_admin();
  if exists (select 1 from public.plan_versions where plan_id = p_plan and status = 'draft') then
    raise exception 'Já existe uma versão em rascunho para este plano' using errcode = '22023';
  end if;
  select * into v_src from public.plan_versions
   where id = coalesce(p_from_version, (select current_version_id from public.plans where id = p_plan))
     and plan_id = p_plan;
  if v_src.id is null then raise exception 'Versão de origem inválida' using errcode = '22023'; end if;
  insert into public.plan_versions(plan_id, version, price_monthly, price_yearly, yearly_discount_pct,
         promo_discount_pct, trial_days, currency, created_by, notes)
  values (p_plan, (select max(version) + 1 from public.plan_versions where plan_id = p_plan),
          v_src.price_monthly, v_src.price_yearly, v_src.yearly_discount_pct, v_src.promo_discount_pct,
          v_src.trial_days, v_src.currency, auth.uid(), 'Copiada da versão ' || v_src.version)
  returning id into v_new;
  insert into public.plan_entitlements(plan_version_id, feature_key, enabled, limit_value, config)
  select v_new, fc.key, coalesce(pe.enabled, false), pe.limit_value, coalesce(pe.config, '{}'::jsonb)
    from public.feature_catalog fc
    left join public.plan_entitlements pe on pe.plan_version_id = v_src.id and pe.feature_key = fc.key;
  return v_new;
end $$;

-- Publica: torna-se a versão vendida. Contratos existentes NÃO mudam.
create or replace function public.admin_publish_plan_version(p_version uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_v public.plan_versions; v_prev uuid;
begin
  perform private.require_platform_admin();
  select * into v_v from public.plan_versions where id = p_version for update;
  if v_v.id is null or v_v.status <> 'draft' then
    raise exception 'Somente rascunhos podem ser publicados' using errcode = '22023';
  end if;
  -- garante que todo recurso do catálogo tenha linha explícita
  insert into public.plan_entitlements(plan_version_id, feature_key, enabled, limit_value)
  select p_version, fc.key, false, null from public.feature_catalog fc
   where not exists (select 1 from public.plan_entitlements pe where pe.plan_version_id = p_version and pe.feature_key = fc.key);
  select current_version_id into v_prev from public.plans where id = v_v.plan_id;
  update public.plan_versions set status = 'published', published_at = now() where id = p_version;
  if v_prev is not null and v_prev <> p_version then
    update public.plan_versions set status = 'archived' where id = v_prev;
  end if;
  update public.plans set current_version_id = p_version where id = v_v.plan_id;
end $$;

-- Migração explícita e autorizada de contratos para uma nova versão
create or replace function public.admin_migrate_subscriptions(p_from_version uuid, p_to_version uuid,
                                                              p_mode text, p_reason text)
returns int language plpgsql security definer set search_path = '' as $$
declare v_n int := 0; v_s public.subscriptions;
begin
  if not private.is_platform_owner() then
    raise exception 'Somente o Platform Owner pode migrar contratos' using errcode = '42501';
  end if;
  perform private.require_reason(p_reason);
  if not exists (select 1 from public.plan_versions a join public.plan_versions b on a.plan_id = b.plan_id
                  where a.id = p_from_version and b.id = p_to_version and b.status = 'published') then
    raise exception 'As versões devem ser do mesmo plano e a de destino publicada' using errcode = '22023';
  end if;
  for v_s in select * from public.subscriptions where is_current and plan_version_id = p_from_version
              and status in ('trialing','active','past_due') for update loop
    if p_mode = 'next_renewal' then
      update public.subscriptions set scheduled_plan_version_id = p_to_version,
             scheduled_billing_cycle = billing_cycle where id = v_s.id;
    elsif p_mode = 'now_keep_price' then
      update public.subscriptions set plan_version_id = p_to_version where id = v_s.id;
    else
      raise exception 'Modo inválido (next_renewal | now_keep_price)' using errcode = '22023';
    end if;
    perform private.log_sub_event(v_s.id, v_s.tenant_id, 'admin_version_migration', v_s.status, v_s.status,
              jsonb_build_object('from', p_from_version, 'to', p_to_version, 'mode', p_mode, 'reason', p_reason));
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

-- Aprovação manual de checkout (ex.: pagamento recebido fora do gateway), auditada
create or replace function public.admin_approve_checkout(p_checkout uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_r jsonb; v_c public.billing_checkouts;
begin
  if not private.is_platform_owner() then
    raise exception 'Somente o Platform Owner pode aprovar manualmente' using errcode = '42501';
  end if;
  perform private.require_reason(p_reason);
  select * into v_c from public.billing_checkouts where id = p_checkout;
  update public.billing_checkouts set provider = 'manual' where id = p_checkout and status = 'pending';
  v_r := private.apply_checkout_approved(p_checkout, null, null, jsonb_build_object('manual_reason', p_reason));
  perform private.admin_log(v_c.tenant_id, 'admin_approve_checkout', 'billing_checkouts', p_checkout::text, v_r, p_reason);
  return v_r;
end $$;

-- ---------------------------------------------------------------------------
-- Indicadores da plataforma (exclui estabelecimentos de teste)
-- ---------------------------------------------------------------------------
create or replace function public.admin_metrics()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v jsonb;
begin
  perform private.require_platform_admin();
  with cur as (
    select s.*, p.name plan_name, p.code plan_code
      from public.subscriptions s join public.tenants t on t.id = s.tenant_id
      join public.plans p on p.id = s.plan_id
     where s.is_current and not t.is_test and t.status <> 'cancelled'
  )
  select jsonb_build_object(
    'mrr', coalesce((select sum(private.monthly_equiv(contracted_price, billing_cycle)) from cur where status in ('active','past_due')), 0),
    'tenants_total', (select count(*) from public.tenants where not is_test),
    'tenants_active', (select count(*) from public.tenants where not is_test and status = 'active'),
    'tenants_suspended', (select count(*) from public.tenants where not is_test and status = 'suspended'),
    'subs_by_status', coalesce((select jsonb_object_agg(status, n) from (select status, count(*) n from cur group by status) x), '{}'::jsonb),
    'subs_by_plan', coalesce((select jsonb_agg(jsonb_build_object('plan', plan_name, 'count', n, 'mrr', mrr)) from
                     (select plan_name, count(*) n, sum(private.monthly_equiv(contracted_price, billing_cycle))
                             filter (where status in ('active','past_due')) mrr
                        from cur group by plan_name) x), '[]'::jsonb),
    'delinquent_count', (select count(*) from cur where status = 'past_due'),
    'delinquent_amount', coalesce((select sum(contracted_price) from cur where status = 'past_due'), 0),
    'trialing', (select count(*) from cur where status = 'trialing'),
    'revenue_30d', coalesce((select sum(amount) from public.billing_checkouts
                               where status = 'approved' and not is_test and approved_at > now() - interval '30 days'), 0),
    'revenue_by_month', coalesce((select jsonb_agg(jsonb_build_object('month', m, 'amount', a) order by m) from
                         (select to_char(date_trunc('month', approved_at), 'YYYY-MM') m, sum(amount) a
                            from public.billing_checkouts where status = 'approved' and not is_test
                             and approved_at > now() - interval '12 months' group by 1) x), '[]'::jsonb),
    'cancellations_30d', (select count(*) from public.subscription_events e join public.tenants t on t.id = e.tenant_id
                           where not t.is_test and e.type in ('cancelled','suspended_for_nonpayment')
                             and e.created_at > now() - interval '30 days'),
    'new_tenants_30d', (select count(*) from public.tenants where not is_test and created_at > now() - interval '30 days')
  ) into v;
  return v;
end $$;

create or replace function public.admin_tenants_overview(p_search text default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_platform_admin();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', t.id, 'name', t.name, 'slug', t.slug, 'status', t.status, 'is_test', t.is_test,
      'created_at', t.created_at, 'owner_email', (select email from auth.users where id = t.owner_user_id),
      'whatsapp', t.whatsapp,
      'subscription', (select jsonb_build_object('id', s.id, 'status', s.status, 'plan', p.name, 'plan_code', p.code,
                               'version', v.version, 'cycle', s.billing_cycle, 'price', s.contracted_price,
                               'trial_ends_at', s.trial_ends_at, 'period_end', s.current_period_end,
                               'grace_until', s.grace_until, 'cancel_at_period_end', s.cancel_at_period_end,
                               'is_valid', private.subscription_is_valid(s))
                         from public.subscriptions s join public.plans p on p.id = s.plan_id
                         join public.plan_versions v on v.id = s.plan_version_id
                        where s.tenant_id = t.id and s.is_current),
      'usage', (select jsonb_object_agg(limit_key, current_value) from public.usage_counters u where u.tenant_id = t.id),
      'members', (select count(*) from public.tenant_users tu where tu.tenant_id = t.id and tu.status = 'active'),
      'orders_30d', (select count(*) from public.orders o where o.tenant_id = t.id and o.created_at > now() - interval '30 days'))
      order by t.created_at desc)
    from public.tenants t
   where p_search is null or t.name ilike '%' || p_search || '%' or t.slug ilike '%' || p_search || '%'), '[]'::jsonb);
end $$;

create or replace function public.admin_tenant_entitlements(p_tenant uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_platform_admin();
  return jsonb_build_object(
    'effective', (select jsonb_agg(to_jsonb(e)) from public.get_my_entitlements(p_tenant) e),
    'exceptions', (select jsonb_agg(to_jsonb(te) order by te.created_at desc) from public.tenant_entitlements te where te.tenant_id = p_tenant),
    'events', (select jsonb_agg(to_jsonb(se) order by se.created_at desc) from
                (select * from public.subscription_events where tenant_id = p_tenant order by created_at desc limit 50) se),
    'checkouts', (select jsonb_agg(to_jsonb(c) order by c.created_at desc) from
                (select * from public.billing_checkouts where tenant_id = p_tenant order by created_at desc limit 20) c));
end $$;

-- =============================================================================
-- SIMULADOR (somente tenants is_test; motor real)
-- =============================================================================
create or replace function private.require_test_tenant(p_tenant uuid)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_platform_admin();
  if not exists (select 1 from public.tenants where id = p_tenant and is_test) then
    raise exception 'Operação de simulação permitida apenas em estabelecimentos de teste' using errcode = '42501';
  end if;
end $$;

create or replace function public.sim_create_tenant(p_name text, p_plan_code text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_slug text; v_id uuid;
begin
  perform private.require_platform_admin();
  v_slug := 'teste-' || substr(regexp_replace(lower(p_plan_code), '[^a-z0-9]', '', 'g'), 1, 12) || '-'
            || substr(replace(gen_random_uuid()::text, '-', ''), 1, 6);
  insert into public.profiles(id) values (auth.uid()) on conflict do nothing;
  v_id := private.provision_tenant(coalesce(nullif(trim(p_name), ''), 'Loja Teste ' || upper(p_plan_code)),
                                   v_slug, auth.uid(), p_plan_code, '5511999999999', true);
  return v_id;
end $$;

create or replace function public.sim_approve_checkout(p_checkout uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_c public.billing_checkouts;
begin
  select * into v_c from public.billing_checkouts where id = p_checkout;
  if v_c.id is null then raise exception 'Checkout não encontrado' using errcode = 'P0002'; end if;
  perform private.require_test_tenant(v_c.tenant_id);
  if v_c.provider <> 'simulator' or not v_c.is_test then
    raise exception 'Checkout não é de simulação' using errcode = '42501';
  end if;
  return private.apply_checkout_approved(p_checkout, 'SIM-' || substr(replace(gen_random_uuid()::text,'-',''),1,12),
                                         v_c.amount, jsonb_build_object('simulated', true));
end $$;

create or replace function public.sim_reject_checkout(p_checkout uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_c public.billing_checkouts;
begin
  select * into v_c from public.billing_checkouts where id = p_checkout;
  perform private.require_test_tenant(v_c.tenant_id);
  if v_c.provider <> 'simulator' then raise exception 'Checkout não é de simulação' using errcode = '42501'; end if;
  perform private.apply_checkout_failed(p_checkout, 'rejected', jsonb_build_object('simulated', true));
end $$;

-- Avança o "relógio" da assinatura de teste e executa a rotina real de ciclo de vida
create or replace function public.sim_time_travel(p_tenant uuid, p_target text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_s public.subscriptions; v_n int;
begin
  perform private.require_test_tenant(p_tenant);
  select * into v_s from public.subscriptions where tenant_id = p_tenant and is_current for update;
  if v_s.id is null then raise exception 'Sem assinatura' using errcode = 'P0002'; end if;
  if p_target = 'trial_end' then
    update public.subscriptions set trial_ends_at = now() - interval '1 second' where id = v_s.id;
  elsif p_target = 'period_end' then
    update public.subscriptions set current_period_start = now() - interval '1 month',
           current_period_end = now() - interval '1 second' where id = v_s.id;
  elsif p_target = 'grace_end' then
    update public.subscriptions set grace_until = now() - interval '1 second' where id = v_s.id;
  elsif p_target = 'mid_period' then
    update public.subscriptions set current_period_start = now() - interval '15 days',
           current_period_end = now() + interval '15 days' where id = v_s.id;
  else
    raise exception 'Alvo inválido (trial_end | period_end | grace_end | mid_period)' using errcode = '22023';
  end if;
  perform private.log_sub_event(v_s.id, p_tenant, 'sim_time_travel', v_s.status, v_s.status,
            jsonb_build_object('target', p_target));
  v_n := private.process_subscriptions(p_tenant);
  return jsonb_build_object('transitions', v_n,
           'status', (select status from public.subscriptions where tenant_id = p_tenant and is_current));
end $$;

-- Teste real de limite: insere produtos pelo caminho normal (gatilhos de limite)
create or replace function public.sim_fill_products(p_tenant uuid, p_count int)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_created int := 0; v_err text; v_detail text; i int;
begin
  perform private.require_test_tenant(p_tenant);
  perform private.require_can(p_tenant, 'products.create');
  for i in 1..least(greatest(p_count, 1), 500) loop
    begin
      insert into public.products(tenant_id, name, price) values (p_tenant, 'Produto teste ' || i, 10 + i);
      v_created := v_created + 1;
    exception when sqlstate 'P0402' then
      get stacked diagnostics v_err = message_text, v_detail = pg_exception_detail;
      exit;
    end;
  end loop;
  return jsonb_build_object('created', v_created, 'blocked', v_err is not null, 'message', v_err,
                            'detail', case when v_detail is not null then v_detail::jsonb end);
end $$;

-- Matriz de permissões efetivas (plano × papel) por membro, com o motor real
create or replace function public.sim_permission_matrix(p_tenant uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_test_tenant(p_tenant);
  return (
    select jsonb_agg(jsonb_build_object(
      'member_id', tu.id, 'user_id', tu.user_id, 'role', r.name, 'base_role', r.base_role,
      'email', (select email from auth.users where id = tu.user_id), 'status', tu.status,
      'permissions', (select jsonb_object_agg(p.key, jsonb_build_object(
                          'role', private.has_permission_for(p_tenant, tu.user_id, p.key),
                          'plan', p.feature_key is null or private.has_feature(p_tenant, p.feature_key),
                          'effective', private.has_permission_for(p_tenant, tu.user_id, p.key)
                                       and (p.feature_key is null or private.has_feature(p_tenant, p.feature_key))))
                        from public.permissions p)) order by r.base_role)
    from public.tenant_users tu join public.roles r on r.id = tu.role_id where tu.tenant_id = p_tenant);
end $$;

create or replace function public.sim_reset_tenant(p_tenant uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_test_tenant(p_tenant);
  delete from public.orders where tenant_id = p_tenant;
  delete from public.products where tenant_id = p_tenant;
  delete from public.categories where tenant_id = p_tenant;
  delete from public.customers where tenant_id = p_tenant;
  delete from public.coupons where tenant_id = p_tenant;
  delete from public.financial_transactions where tenant_id = p_tenant;
end $$;

-- Membros de teste (contas criadas pela Edge Function admin-test-users com service_role)
create or replace function public.service_add_test_member(p_tenant uuid, p_user uuid, p_role_key text, p_name text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_role uuid; v_id uuid;
begin
  if not exists (select 1 from public.tenants where id = p_tenant and is_test) then
    raise exception 'Somente estabelecimentos de teste' using errcode = '42501';
  end if;
  select id into v_role from public.roles where tenant_id = p_tenant and key = p_role_key and base_role <> 'owner';
  if v_role is null then raise exception 'Papel inválido' using errcode = '22023'; end if;
  insert into public.tenant_users(tenant_id, user_id, role_id, display_name)
  values (p_tenant, p_user, v_role, p_name)
  on conflict (tenant_id, user_id) do update set role_id = excluded.role_id, status = 'active'
  returning id into v_id;
  if p_role_key = 'courier' then
    insert into public.couriers(tenant_id, tenant_user_id, name) values (p_tenant, v_id, p_name)
    on conflict (tenant_id, tenant_user_id) do nothing;
  end if;
  return v_id;
end $$;

-- Convite real de funcionário (Edge Function staff-invite, após validar o chamador)
create or replace function public.service_add_member(p_tenant uuid, p_actor uuid, p_user uuid, p_role uuid, p_name text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  perform set_config('request.jwt.claim.sub', p_actor::text, true);
  return public.add_member(p_tenant, (select email from auth.users where id = p_user), p_role, p_name);
end $$;

revoke all on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated, service_role;
grant execute on function private.has_feature(uuid, text) to anon;
