-- ORDENA 0016 — Teste grátis passa de 14 para 3 dias.
--
-- Versões publicadas de plano são imutáveis (trigger plan_versions_guard). Por isso esta
-- migração cria uma NOVA versão de cada plano cuja versão atual tem 14 dias de teste,
-- copiando preços e direitos sem alteração e mudando apenas trial_days para 3, publica a
-- nova versão e arquiva a anterior (mesmo efeito de admin_new_plan_version +
-- admin_publish_plan_version). Assinaturas existentes NÃO mudam: continuam vinculadas à
-- versão contratada e mantêm o trial_ends_at já calculado.
--
-- create_tenant não precisa mudar: ela chama provision_tenant -> start_subscription, que
-- calcula o fim do teste a partir de plan_versions.trial_days da versão atual do plano.

do $$
declare
  r record;
  v_new uuid;
begin
  for r in
    select p.id as plan_id, v.*
      from public.plans p
      join public.plan_versions v on v.id = p.current_version_id
     where v.trial_days = 14
  loop
    if exists (select 1 from public.plan_versions where plan_id = r.plan_id and status = 'draft') then
      -- Um rascunho em edição pelo MASTER: ajusta o rascunho em vez de criar outro.
      update public.plan_versions set trial_days = 3
       where plan_id = r.plan_id and status = 'draft' and trial_days = 14;
    end if;

    insert into public.plan_versions(plan_id, version, price_monthly, price_yearly, yearly_discount_pct,
           promo_discount_pct, trial_days, currency, notes)
    values (r.plan_id, (select max(version) + 1 from public.plan_versions where plan_id = r.plan_id),
            r.price_monthly, r.price_yearly, r.yearly_discount_pct, r.promo_discount_pct,
            3, r.currency, 'Teste grátis reduzido de 14 para 3 dias (copiada da versão ' || r.version || ')')
    returning id into v_new;

    insert into public.plan_entitlements(plan_version_id, feature_key, enabled, limit_value, config)
    select v_new, fc.key, coalesce(pe.enabled, false), pe.limit_value, coalesce(pe.config, '{}'::jsonb)
      from public.feature_catalog fc
      left join public.plan_entitlements pe on pe.plan_version_id = r.id and pe.feature_key = fc.key;

    update public.plan_versions set status = 'published', published_at = now() where id = v_new;
    update public.plan_versions set status = 'archived' where id = r.id;
    update public.plans set current_version_id = v_new where id = r.plan_id;
  end loop;
end $$;

-- Atribuição manual pelo MASTER com status "trialing" sem data: padrão passa a 3 dias.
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
          case when p_status = 'trialing' then coalesce(p_period_end, now() + interval '3 days') end,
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
