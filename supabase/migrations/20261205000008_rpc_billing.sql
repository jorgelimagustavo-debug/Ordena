-- =============================================================================
-- ORDENA — Migration 0008: Ciclo de vida das assinaturas
-- Regras (documentadas em docs/PLANS_ENGINE.md):
--   * Plano pago só é liberado após pagamento APROVADO (webhook validado) ou
--     autorização administrativa registrada com motivo.
--   * Upgrade: imediato após pagamento, com crédito proporcional do período pago.
--   * Downgrade e troca de periodicidade: agendados para o fim do período pago.
--   * Em período de teste: troca de plano imediata e sem cobrança.
--   * Renovação mantém o preço CONTRATADO (versão do plano gravada na assinatura).
--   * Inadimplência: past_due com tolerância (grace_days) -> suspended.
--   * Nenhum dado é apagado em downgrade/suspensão/cancelamento.
-- =============================================================================

create or replace function private.version_price(p_version uuid, p_cycle text)
returns numeric language sql stable security definer set search_path = '' as $$
  select case when p_cycle = 'yearly' then coalesce(v.price_yearly, round(v.price_monthly * 12 * (1 - v.yearly_discount_pct/100), 2))
              else v.price_monthly end
         * (1 - v.promo_discount_pct / 100)
    from public.plan_versions v where v.id = p_version;
$$;

create or replace function private.monthly_equiv(p_price numeric, p_cycle text)
returns numeric language sql immutable set search_path = '' as $$
  select case when p_cycle = 'yearly' then p_price / 12 else p_price end;
$$;

create or replace function private.log_sub_event(p_sub uuid, p_tenant uuid, p_type text, p_from text, p_to text,
                                                 p_payload jsonb default '{}'::jsonb)
returns void language sql security definer set search_path = '' as $$
  insert into public.subscription_events(subscription_id, tenant_id, type, from_status, to_status, payload,
                                         actor_user_id, is_simulation)
  values (p_sub, p_tenant, p_type, p_from, p_to, coalesce(p_payload, '{}'::jsonb), auth.uid(),
          coalesce((select is_test from public.tenants where id = p_tenant), false));
$$;

-- Classifica a mudança solicitada e calcula o valor devido agora
create or replace function private.plan_change_quote(p_tenant uuid, p_version uuid, p_cycle text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_s public.subscriptions;
  v_new_price numeric := private.version_price(p_version, p_cycle);
  v_cur_m numeric; v_new_m numeric;
  v_credit numeric := 0;
  v_total_secs numeric; v_left_secs numeric;
begin
  if v_new_price is null then raise exception 'Versão de plano inválida' using errcode = '22023'; end if;
  select * into v_s from public.subscriptions where tenant_id = p_tenant and is_current;

  if v_s.id is null or v_s.status in ('incomplete') then
    return jsonb_build_object('kind','new','amount',v_new_price,'credit',0,'price',v_new_price);
  elsif v_s.status in ('cancelled','expired','suspended') then
    return jsonb_build_object('kind','reactivation','amount',v_new_price,'credit',0,'price',v_new_price);
  elsif v_s.status = 'trialing' then
    return jsonb_build_object('kind','trial_change','amount',0,'credit',0,'price',v_new_price);
  elsif v_s.status = 'past_due' then
    return jsonb_build_object('kind','renewal','amount',
             case when v_s.plan_version_id = p_version and v_s.billing_cycle = p_cycle then v_s.contracted_price else v_new_price end,
             'credit',0,'price',v_new_price);
  end if;

  -- active
  if v_s.plan_version_id = p_version and v_s.billing_cycle = p_cycle then
    return jsonb_build_object('kind','same','amount',0,'credit',0,'price',v_new_price);
  end if;
  v_cur_m := private.monthly_equiv(v_s.contracted_price, v_s.billing_cycle);
  v_new_m := private.monthly_equiv(v_new_price, p_cycle);

  if v_new_m > v_cur_m then
    if v_s.current_period_end is not null and v_s.current_period_start is not null
       and v_s.current_period_end > now() then
      v_total_secs := extract(epoch from v_s.current_period_end - v_s.current_period_start);
      v_left_secs  := extract(epoch from v_s.current_period_end - now());
      if v_total_secs > 0 then
        v_credit := round(v_s.contracted_price * least(1, v_left_secs / v_total_secs), 2);
      end if;
    end if;
    return jsonb_build_object('kind','upgrade','amount',greatest(0, v_new_price - v_credit),
                              'credit',v_credit,'price',v_new_price);
  elsif v_s.plan_version_id = p_version then
    return jsonb_build_object('kind','cycle_change','amount',0,'credit',0,'price',v_new_price,
                              'effective_at', v_s.current_period_end);
  else
    return jsonb_build_object('kind','downgrade','amount',0,'credit',0,'price',v_new_price,
                              'effective_at', v_s.current_period_end);
  end if;
end $$;

-- Aplica pagamento aprovado (idempotente). Único caminho que ativa plano pago.
create or replace function private.apply_checkout_approved(p_checkout uuid, p_provider_payment_id text,
                                                           p_amount_paid numeric, p_raw jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_c public.billing_checkouts;
  v_s public.subscriptions;
  v_new uuid;
  v_start timestamptz;
  v_interval interval;
begin
  select * into v_c from public.billing_checkouts where id = p_checkout for update;
  if v_c.id is null then raise exception 'Checkout não encontrado' using errcode = 'P0002'; end if;
  if v_c.status = 'approved' then
    return jsonb_build_object('status','already_applied','checkout_id',v_c.id);
  end if;
  if v_c.status <> 'pending' then
    raise exception 'Checkout não está pendente (%)', v_c.status using errcode = '22023';
  end if;
  if p_amount_paid is not null and p_amount_paid + 0.009 < v_c.amount then
    raise exception 'Valor pago (%) inferior ao devido (%)', p_amount_paid, v_c.amount using errcode = '22023';
  end if;

  update public.billing_checkouts
     set status = 'approved', approved_at = now(), provider_payment_id = coalesce(p_provider_payment_id, provider_payment_id),
         raw = coalesce(p_raw, '{}'::jsonb)
   where id = v_c.id;

  v_interval := case v_c.billing_cycle when 'yearly' then interval '1 year' else interval '1 month' end;
  select * into v_s from public.subscriptions where tenant_id = v_c.tenant_id and is_current for update;

  if v_c.kind = 'renewal' and v_s.id is not null and v_s.status in ('active','past_due')
     and v_s.plan_version_id = v_c.plan_version_id and v_s.billing_cycle = v_c.billing_cycle then
    -- renovação simples: estende a partir do fim do período (sem perder dias pagos)
    v_start := greatest(coalesce(v_s.current_period_end, now()), now() - interval '0 second');
    if v_s.status = 'past_due' then v_start := now(); end if;
    update public.subscriptions
       set status = 'active', current_period_start = v_start, current_period_end = v_start + v_interval,
           grace_until = null, scheduled_plan_version_id = null, scheduled_billing_cycle = null,
           provider = v_c.provider
     where id = v_s.id;
    perform private.log_sub_event(v_s.id, v_c.tenant_id, 'renewed', v_s.status, 'active',
              jsonb_build_object('checkout_id', v_c.id, 'amount', v_c.amount));
    return jsonb_build_object('status','renewed','subscription_id',v_s.id);
  end if;

  -- nova assinatura (new / reactivation / upgrade / renovação com troca agendada)
  if v_c.kind = 'renewal' and v_s.status = 'active' and v_s.current_period_end > now() then
    v_start := v_s.current_period_end;  -- renovação antecipada com mudança agendada
  else
    v_start := now();
  end if;
  if v_s.id is not null then
    update public.subscriptions
       set is_current = false,
           status = case when status in ('active','trialing','past_due','incomplete') then 'cancelled' else status end,
           cancelled_at = coalesce(cancelled_at, now())
     where id = v_s.id;
    perform private.log_sub_event(v_s.id, v_c.tenant_id, 'replaced', v_s.status, 'cancelled',
              jsonb_build_object('checkout_id', v_c.id, 'reason', v_c.kind));
  end if;
  insert into public.subscriptions(tenant_id, plan_id, plan_version_id, status, billing_cycle, contracted_price,
         currency, current_period_start, current_period_end, provider, provider_ref)
  select v_c.tenant_id, v.plan_id, v.id, 'active', v_c.billing_cycle,
         private.version_price(v.id, v_c.billing_cycle), v.currency, v_start, v_start + v_interval,
         v_c.provider, v_c.provider_ref
    from public.plan_versions v where v.id = v_c.plan_version_id
  returning id into v_new;
  update public.billing_checkouts set subscription_id = v_new where id = v_c.id;
  perform private.log_sub_event(v_new, v_c.tenant_id,
            case v_c.kind when 'upgrade' then 'upgraded' when 'reactivation' then 'reactivated'
                          when 'renewal' then 'renewed_with_change' else 'activated' end,
            v_s.status, 'active', jsonb_build_object('checkout_id', v_c.id, 'amount', v_c.amount,
                                                     'plan_version_id', v_c.plan_version_id));
  return jsonb_build_object('status','activated','subscription_id',v_new);
end $$;

create or replace function private.apply_checkout_failed(p_checkout uuid, p_status text, p_raw jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare v_c public.billing_checkouts;
begin
  select * into v_c from public.billing_checkouts where id = p_checkout for update;
  if v_c.id is null or v_c.status <> 'pending' then return; end if;
  update public.billing_checkouts set status = p_status, raw = coalesce(p_raw, raw) where id = p_checkout;
  perform private.log_sub_event(v_c.subscription_id, v_c.tenant_id, 'payment_' || p_status, null, null,
            jsonb_build_object('checkout_id', v_c.id));
end $$;

-- ---------------------------------------------------------------------------
-- Solicitação de mudança de plano pelo estabelecimento
-- ---------------------------------------------------------------------------
create or replace function public.request_plan_change(p_tenant uuid, p_plan uuid, p_cycle text default 'monthly')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_t public.tenants;
  v_p public.plans;
  v_q jsonb;
  v_s public.subscriptions;
  v_checkout uuid;
begin
  perform private.require_permission(p_tenant, 'subscription.manage');
  select * into v_t from public.tenants where id = p_tenant;
  if v_t.status = 'cancelled' then raise exception 'Estabelecimento cancelado' using errcode = '42501'; end if;
  if p_cycle not in ('monthly','yearly') then raise exception 'Periodicidade inválida' using errcode = '22023'; end if;
  select * into v_p from public.plans where id = p_plan and is_active and (is_public or v_t.is_test);
  if v_p.id is null or v_p.current_version_id is null then
    raise exception 'Plano indisponível para contratação' using errcode = '22023';
  end if;
  v_q := private.plan_change_quote(p_tenant, v_p.current_version_id, p_cycle);
  select * into v_s from public.subscriptions where tenant_id = p_tenant and is_current for update;

  if v_q->>'kind' = 'same' then
    raise exception 'Este já é o seu plano atual' using errcode = '22023';
  elsif v_q->>'kind' = 'trial_change' then
    update public.subscriptions set plan_id = v_p.id, plan_version_id = v_p.current_version_id,
           billing_cycle = p_cycle, contracted_price = (v_q->>'price')::numeric
     where id = v_s.id;
    perform private.log_sub_event(v_s.id, p_tenant, 'trial_plan_changed', 'trialing', 'trialing',
              jsonb_build_object('plan_version_id', v_p.current_version_id, 'billing_cycle', p_cycle));
    return v_q || jsonb_build_object('applied', true);
  elsif v_q->>'kind' in ('downgrade','cycle_change') then
    update public.subscriptions set scheduled_plan_version_id = v_p.current_version_id,
           scheduled_billing_cycle = p_cycle, cancel_at_period_end = false
     where id = v_s.id;
    perform private.log_sub_event(v_s.id, p_tenant, v_q->>'kind' || '_scheduled', v_s.status, v_s.status,
              jsonb_build_object('plan_version_id', v_p.current_version_id, 'billing_cycle', p_cycle,
                                 'effective_at', v_s.current_period_end));
    return v_q || jsonb_build_object('scheduled', true);
  end if;

  -- pagamento necessário: cria checkout pendente (nada é liberado agora)
  update public.billing_checkouts set status = 'cancelled'
   where tenant_id = p_tenant and status = 'pending';
  insert into public.billing_checkouts(tenant_id, subscription_id, kind, plan_version_id, billing_cycle, amount,
         provider, is_test, requested_by)
  values (p_tenant, v_s.id, (v_q->>'kind'), v_p.current_version_id, p_cycle, (v_q->>'amount')::numeric,
          case when v_t.is_test then 'simulator' else 'mercadopago' end, v_t.is_test, auth.uid())
  returning id into v_checkout;
  perform private.log_sub_event(v_s.id, p_tenant, 'checkout_created', v_s.status, v_s.status,
            jsonb_build_object('checkout_id', v_checkout, 'kind', v_q->>'kind', 'amount', v_q->>'amount'));

  -- crédito cobre todo o valor: aprovação automática legítima (sem cobrança)
  if (v_q->>'amount')::numeric = 0 then
    update public.billing_checkouts set provider = 'manual' where id = v_checkout;
    perform private.apply_checkout_approved(v_checkout, null, 0, jsonb_build_object('reason','fully_credited'));
    return v_q || jsonb_build_object('checkout_id', v_checkout, 'applied', true);
  end if;
  return v_q || jsonb_build_object('checkout_id', v_checkout, 'requires_payment', true,
                                   'provider', case when v_t.is_test then 'simulator' else 'mercadopago' end);
end $$;

create or replace function public.quote_plan_change(p_tenant uuid, p_plan uuid, p_cycle text default 'monthly')
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_version uuid;
begin
  perform private.require_permission(p_tenant, 'subscription.view');
  select current_version_id into v_version from public.plans where id = p_plan and is_active;
  if v_version is null then raise exception 'Plano indisponível' using errcode = '22023'; end if;
  return private.plan_change_quote(p_tenant, v_version, p_cycle);
end $$;

create or replace function public.request_renewal(p_tenant uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_s public.subscriptions; v_t public.tenants; v_version uuid; v_cycle text; v_amount numeric; v_id uuid;
begin
  perform private.require_permission(p_tenant, 'subscription.manage');
  select * into v_t from public.tenants where id = p_tenant;
  select * into v_s from public.subscriptions where tenant_id = p_tenant and is_current;
  if v_s.id is null or v_s.status not in ('active','past_due') then
    raise exception 'Não há assinatura para renovar. Contrate um plano.' using errcode = '22023';
  end if;
  v_version := coalesce(v_s.scheduled_plan_version_id, v_s.plan_version_id);
  v_cycle := coalesce(v_s.scheduled_billing_cycle, v_s.billing_cycle);
  v_amount := case when v_version = v_s.plan_version_id and v_cycle = v_s.billing_cycle
                   then v_s.contracted_price else private.version_price(v_version, v_cycle) end;
  update public.billing_checkouts set status = 'cancelled' where tenant_id = p_tenant and status = 'pending';
  insert into public.billing_checkouts(tenant_id, subscription_id, kind, plan_version_id, billing_cycle, amount,
         provider, is_test, requested_by)
  values (p_tenant, v_s.id, 'renewal', v_version, v_cycle, v_amount,
          case when v_t.is_test then 'simulator' else 'mercadopago' end, v_t.is_test, auth.uid())
  returning id into v_id;
  perform private.log_sub_event(v_s.id, p_tenant, 'checkout_created', v_s.status, v_s.status,
            jsonb_build_object('checkout_id', v_id, 'kind', 'renewal', 'amount', v_amount));
  return jsonb_build_object('checkout_id', v_id, 'amount', v_amount, 'requires_payment', true,
                            'provider', case when v_t.is_test then 'simulator' else 'mercadopago' end);
end $$;

create or replace function public.cancel_subscription(p_tenant uuid, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_s public.subscriptions;
begin
  perform private.require_permission(p_tenant, 'subscription.manage');
  select * into v_s from public.subscriptions where tenant_id = p_tenant and is_current for update;
  if v_s.id is null then raise exception 'Sem assinatura' using errcode = 'P0002'; end if;
  if v_s.status in ('trialing','incomplete','past_due','suspended') then
    update public.subscriptions set status = 'cancelled', cancelled_at = now() where id = v_s.id;
    perform private.log_sub_event(v_s.id, p_tenant, 'cancelled', v_s.status, 'cancelled',
              jsonb_build_object('reason', p_reason, 'immediate', true));
    return jsonb_build_object('cancelled', true, 'immediate', true);
  elsif v_s.status = 'active' then
    update public.subscriptions set cancel_at_period_end = true, scheduled_plan_version_id = null,
           scheduled_billing_cycle = null where id = v_s.id;
    perform private.log_sub_event(v_s.id, p_tenant, 'cancel_scheduled', 'active', 'active',
              jsonb_build_object('reason', p_reason, 'effective_at', v_s.current_period_end));
    return jsonb_build_object('cancelled', true, 'effective_at', v_s.current_period_end);
  end if;
  raise exception 'Assinatura já encerrada' using errcode = '22023';
end $$;

create or replace function public.undo_scheduled_change(p_tenant uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_s public.subscriptions;
begin
  perform private.require_permission(p_tenant, 'subscription.manage');
  select * into v_s from public.subscriptions where tenant_id = p_tenant and is_current for update;
  if v_s.status <> 'active' then raise exception 'Assinatura não está ativa' using errcode = '22023'; end if;
  update public.subscriptions set cancel_at_period_end = false, scheduled_plan_version_id = null,
         scheduled_billing_cycle = null where id = v_s.id;
  perform private.log_sub_event(v_s.id, p_tenant, 'scheduled_change_reverted', 'active', 'active');
end $$;

-- ---------------------------------------------------------------------------
-- Rotina de ciclo de vida (pg_cron a cada 15 min; também chamada pelo simulador)
-- ---------------------------------------------------------------------------
create or replace function private.process_subscriptions(p_tenant uuid default null)
returns int language plpgsql security definer set search_path = '' as $$
declare
  v_s public.subscriptions;
  v_n int := 0;
  v_grace int := coalesce((private.setting('grace_days'))::text::int, 5);
begin
  for v_s in select * from public.subscriptions
              where is_current and (p_tenant is null or tenant_id = p_tenant)
                and status in ('trialing','active','past_due')
              for update skip locked loop
    if v_s.status = 'trialing' and v_s.trial_ends_at <= now() then
      update public.subscriptions set status = 'expired' where id = v_s.id;
      perform private.log_sub_event(v_s.id, v_s.tenant_id, 'trial_expired', 'trialing', 'expired');
      v_n := v_n + 1;
    elsif v_s.status = 'active' and v_s.current_period_end is not null and v_s.current_period_end <= now() then
      if v_s.cancel_at_period_end then
        update public.subscriptions set status = 'cancelled', cancelled_at = now() where id = v_s.id;
        perform private.log_sub_event(v_s.id, v_s.tenant_id, 'cancelled', 'active', 'cancelled',
                  jsonb_build_object('reason','cancel_at_period_end'));
      else
        update public.subscriptions set status = 'past_due',
               grace_until = v_s.current_period_end + make_interval(days => v_grace)
         where id = v_s.id;
        perform private.log_sub_event(v_s.id, v_s.tenant_id, 'payment_overdue', 'active', 'past_due',
                  jsonb_build_object('grace_until', v_s.current_period_end + make_interval(days => v_grace)));
      end if;
      v_n := v_n + 1;
    elsif v_s.status = 'past_due' and (v_s.grace_until is null or v_s.grace_until <= now()) then
      update public.subscriptions set status = 'suspended' where id = v_s.id;
      perform private.log_sub_event(v_s.id, v_s.tenant_id, 'suspended_for_nonpayment', 'past_due', 'suspended');
      v_n := v_n + 1;
    end if;
  end loop;
  update public.billing_checkouts set status = 'expired'
   where status = 'pending' and created_at < now() - interval '3 days'
     and (p_tenant is null or tenant_id = p_tenant);
  return v_n;
end $$;

-- Visão da assinatura para o painel do estabelecimento
create or replace function public.get_subscription_overview(p_tenant uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_s public.subscriptions;
begin
  if not private.is_tenant_member(p_tenant) then raise exception 'Acesso negado' using errcode = '42501'; end if;
  select * into v_s from public.subscriptions where tenant_id = p_tenant and is_current;
  return jsonb_build_object(
    'subscription', case when v_s.id is null then null else to_jsonb(v_s) || jsonb_build_object(
        'is_valid', private.subscription_is_valid(v_s),
        'plan_name', (select name from public.plans where id = v_s.plan_id),
        'plan_code', (select code from public.plans where id = v_s.plan_id),
        'version', (select version from public.plan_versions where id = v_s.plan_version_id),
        'scheduled_plan_name', (select p.name from public.plan_versions v join public.plans p on p.id = v.plan_id
                                  where v.id = v_s.scheduled_plan_version_id)) end,
    'can_manage', private.has_permission(p_tenant, 'subscription.manage'),
    'pending_checkout', (select to_jsonb(c) from public.billing_checkouts c
                          where c.tenant_id = p_tenant and c.status = 'pending' order by created_at desc limit 1),
    'exceptions', coalesce((select jsonb_agg(jsonb_build_object('feature_key', te.feature_key, 'enabled', te.enabled,
                     'limit_value', te.limit_value, 'unlimited', te.unlimited, 'expires_at', te.expires_at,
                     'reason', te.reason))
                   from public.tenant_entitlements te
                  where te.tenant_id = p_tenant and te.revoked_at is null and te.starts_at <= now()
                    and (te.expires_at is null or te.expires_at > now())), '[]'::jsonb),
    'events', coalesce((select jsonb_agg(to_jsonb(e) order by e.created_at desc)
                          from (select type, from_status, to_status, payload, created_at
                                  from public.subscription_events where tenant_id = p_tenant
                                 order by created_at desc limit 30) e), '[]'::jsonb)
  );
end $$;

revoke all on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated, service_role;
grant execute on function private.has_feature(uuid, text) to anon;
