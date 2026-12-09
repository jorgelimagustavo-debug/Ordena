-- =============================================================================
-- ORDENA — Migration 0021: planos, upgrades e descontos (decisões de 09/12/2026, docs/PLANOS_UPGRADE.md)
--   1. Assinar durante o teste ("trial_conversion"): cobra o preço do plano e o período pago começa no FIM do
--      teste, preservando os dias grátis restantes. A troca gratuita de plano no teste continua existindo.
--   2. Crédito de upgrade maior que o preço novo: a sobra vira dias extras no plano novo (bonus_days, em dias
--      inteiros, arredondado para baixo) em vez de ser descartada.
--   3. Cotação com decomposição do preço (valor original, desconto anual, desconto promocional, final), data em
--      que vale, próxima renovação e o que muda (recursos e limites).
--   4. Trava do valor confirmado: request_plan_change recebe o valor exibido; se o recalculado passar dele em
--      mais de R$ 0,05, recusa com "quote_changed" e devolve a cotação nova. Até R$ 0,05 acima, cobra o valor
--      exibido (a diferença é sempre a favor do lojista).
-- Aditiva: não altera planos, versões, preços contratados nem assinaturas existentes.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Cobranças: novo tipo e dias de bônus
-- ---------------------------------------------------------------------------
do $$
declare c text;
begin
  select con.conname into c
    from pg_constraint con
   where con.conrelid = 'public.billing_checkouts'::regclass and con.contype = 'c'
     and pg_get_constraintdef(con.oid) like '%kind%';
  if c is not null then execute format('alter table public.billing_checkouts drop constraint %I', c); end if;
end $$;
alter table public.billing_checkouts add constraint billing_checkouts_kind_check
  check (kind in ('new','upgrade','renewal','cycle_change','reactivation','trial_conversion'));
alter table public.billing_checkouts add column if not exists bonus_days int not null default 0;
alter table public.billing_checkouts add constraint billing_checkouts_bonus_days_check
  check (bonus_days between 0 and 3660);

-- ---------------------------------------------------------------------------
-- Preço: decomposição (o final é sempre igual a private.version_price, arredondado a centavos)
-- ---------------------------------------------------------------------------
create or replace function private.price_breakdown(p_version uuid, p_cycle text)
returns jsonb language sql stable security definer set search_path = '' as $$
  with v as (
    select pv.*,
           case when p_cycle = 'yearly' then round(pv.price_monthly * 12, 2) else pv.price_monthly end as list_price,
           case when p_cycle = 'yearly'
                then coalesce(pv.price_yearly, round(pv.price_monthly * 12 * (1 - pv.yearly_discount_pct / 100), 2))
                else pv.price_monthly end as base_price,
           round(private.version_price(pv.id, p_cycle), 2) as final_price
      from public.plan_versions pv where pv.id = p_version
  )
  select jsonb_build_object(
           'cycle', p_cycle,
           'list_price', v.list_price,
           'yearly_discount', greatest(0, v.list_price - v.base_price),
           'yearly_discount_pct', case when v.list_price > 0 and v.base_price < v.list_price
                                       then round((v.list_price - v.base_price) / v.list_price * 100, 1) else 0 end,
           'promo_discount_pct', v.promo_discount_pct,
           'promo_discount', greatest(0, v.base_price - v.final_price),
           'final_price', v.final_price,
           'monthly_equivalent', case when p_cycle = 'yearly' then round(v.final_price / 12, 2) else v.final_price end)
    from v;
$$;

create or replace function private.cycle_interval(p_cycle text)
returns interval language sql immutable set search_path = '' as $$
  select case p_cycle when 'yearly' then interval '1 year' else interval '1 month' end;
$$;

-- O que muda entre duas versões de plano (recursos ganhos/perdidos e limites, com o uso atual)
create or replace function private.plan_diff(p_tenant uuid, p_from uuid, p_to uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  with f as (
    select fc.key, fc.name, fc.kind, fc.sort_order,
           coalesce(a.enabled, false) as from_on, a.limit_value as from_lim,
           coalesce(b.enabled, false) as to_on, b.limit_value as to_lim
      from public.feature_catalog fc
      left join public.plan_entitlements a on a.plan_version_id = p_from and a.feature_key = fc.key
      left join public.plan_entitlements b on b.plan_version_id = p_to and b.feature_key = fc.key
     where fc.is_active
  )
  select jsonb_build_object(
    'gained', coalesce((select jsonb_agg(jsonb_build_object('key', key, 'name', name) order by sort_order)
                          from f where kind = 'feature' and to_on and not from_on), '[]'::jsonb),
    'lost', coalesce((select jsonb_agg(jsonb_build_object('key', key, 'name', name) order by sort_order)
                        from f where kind = 'feature' and from_on and not to_on), '[]'::jsonb),
    'limits', coalesce((select jsonb_agg(jsonb_build_object(
                          'key', key, 'name', name,
                          'from', case when from_on then from_lim else 0 end,
                          'to', case when to_on then to_lim else 0 end,
                          'used', coalesce((select u.current_value from public.usage_counters u
                                             where u.tenant_id = p_tenant and u.limit_key = f.key), 0))
                          order by sort_order)
                         from f where kind = 'limit'
                          and (case when from_on then coalesce(from_lim, -1) else 0 end)
                              is distinct from (case when to_on then coalesce(to_lim, -1) else 0 end)), '[]'::jsonb));
$$;

-- ---------------------------------------------------------------------------
-- Cotação (substitui a versão da 0008; mesmas chaves kind/amount/credit/price, mais detalhes)
-- ---------------------------------------------------------------------------
drop function if exists private.plan_change_quote(uuid, uuid, text);

create or replace function private.plan_change_quote(p_tenant uuid, p_version uuid, p_cycle text,
                                                     p_subscribe boolean default false)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_s public.subscriptions;
  v_bd jsonb := private.price_breakdown(p_version, p_cycle);
  v_new_price numeric;
  v_period interval := private.cycle_interval(p_cycle);
  v_period_days numeric;
  v_kind text; v_amount numeric := 0; v_credit numeric := 0; v_leftover numeric := 0; v_bonus int := 0;
  v_eff timestamptz; v_next_at timestamptz; v_next_amount numeric;
  v_cur_m numeric; v_new_m numeric; v_total_secs numeric; v_left_secs numeric;
begin
  if v_bd is null then raise exception 'Versão de plano inválida' using errcode = '22023'; end if;
  v_new_price := (v_bd->>'final_price')::numeric;
  v_period_days := extract(epoch from (now() + v_period) - now()) / 86400;
  select * into v_s from public.subscriptions where tenant_id = p_tenant and is_current;

  if v_s.id is null or v_s.status = 'incomplete' then
    v_kind := 'new'; v_amount := v_new_price; v_eff := now();
  elsif v_s.status in ('cancelled','expired','suspended') then
    v_kind := 'reactivation'; v_amount := v_new_price; v_eff := now();
  elsif v_s.status = 'trialing' then
    if p_subscribe then
      -- período pago começa no fim do teste: os dias grátis restantes são preservados
      v_kind := 'trial_conversion'; v_amount := v_new_price;
      v_eff := greatest(now(), coalesce(v_s.trial_ends_at, now()));
    else
      v_kind := 'trial_change'; v_amount := 0; v_eff := now();
      v_next_at := v_s.trial_ends_at; v_next_amount := v_new_price;
    end if;
  elsif v_s.status = 'past_due' then
    v_kind := 'renewal'; v_eff := now();
    v_amount := case when v_s.plan_version_id = p_version and v_s.billing_cycle = p_cycle
                     then v_s.contracted_price else v_new_price end;
  elsif v_s.plan_version_id = p_version and v_s.billing_cycle = p_cycle then
    v_kind := 'same'; v_amount := 0;
    v_next_at := v_s.current_period_end; v_next_amount := v_s.contracted_price;
  else
    v_cur_m := private.monthly_equiv(v_s.contracted_price, v_s.billing_cycle);
    v_new_m := private.monthly_equiv(v_new_price, p_cycle);
    if v_new_m > v_cur_m then
      v_kind := 'upgrade'; v_eff := now();
      if v_s.current_period_end is not null and v_s.current_period_start is not null
         and v_s.current_period_end > now() then
        v_total_secs := extract(epoch from v_s.current_period_end - v_s.current_period_start);
        v_left_secs  := extract(epoch from v_s.current_period_end - now());
        if v_total_secs > 0 then
          v_credit := round(v_s.contracted_price * least(1, v_left_secs / v_total_secs), 2);
        end if;
      end if;
      v_amount := greatest(0, v_new_price - v_credit);
      if v_credit > v_new_price and v_new_price > 0 then
        -- sobra do crédito vira dias extras no plano novo (dias inteiros, para baixo)
        v_leftover := v_credit - v_new_price;
        v_bonus := least(3660, floor(v_leftover / (v_new_price / v_period_days))::int);
      end if;
    else
      v_kind := case when v_s.plan_version_id = p_version then 'cycle_change' else 'downgrade' end;
      v_amount := 0; v_eff := v_s.current_period_end;
      v_next_at := v_s.current_period_end; v_next_amount := v_new_price;
    end if;
  end if;

  if v_kind in ('new','reactivation','trial_conversion','renewal','upgrade') then
    v_next_at := v_eff + v_period + make_interval(days => v_bonus);
    v_next_amount := v_new_price;
  end if;

  return jsonb_build_object(
    'kind', v_kind,
    'amount', round(v_amount, 2),
    'credit', v_credit,
    'price', v_new_price,
    'billing_cycle', p_cycle,
    'breakdown', v_bd,
    'credit_leftover', round(v_leftover, 2),
    'bonus_days', v_bonus,
    'effective_at', v_eff,
    'next_charge', jsonb_build_object('amount', v_next_amount, 'at', v_next_at),
    'current_status', v_s.status,
    'trial_ends_at', case when v_s.status = 'trialing' then v_s.trial_ends_at end,
    'changes', private.plan_diff(p_tenant, v_s.plan_version_id, p_version));
end $$;

-- ---------------------------------------------------------------------------
-- Aplicação do pagamento aprovado (mesma regra da 0019 + início no fim do teste + dias de bônus)
-- ---------------------------------------------------------------------------
create or replace function private.apply_checkout_approved(p_checkout uuid, p_provider_payment_id text,
                                                           p_amount_paid numeric, p_raw jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_c public.billing_checkouts;
  v_s public.subscriptions;
  v_new uuid;
  v_start timestamptz;
  v_interval interval;
  v_late_from text;
begin
  select * into v_c from public.billing_checkouts where id = p_checkout for update;
  if v_c.id is null then raise exception 'Checkout não encontrado' using errcode = 'P0002'; end if;

  if v_c.status = 'approved' then
    if p_provider_payment_id is not null and v_c.provider_payment_id is distinct from p_provider_payment_id then
      perform private.log_sub_event(v_c.subscription_id, v_c.tenant_id, 'payment_needs_review', null, null,
                jsonb_build_object('checkout_id', v_c.id, 'provider_payment_id', p_provider_payment_id,
                                   'amount', p_amount_paid, 'reason', 'duplicate_payment'));
      return jsonb_build_object('status','already_applied','checkout_id',v_c.id,'needs_review',true,'reason','duplicate_payment');
    end if;
    return jsonb_build_object('status','already_applied','checkout_id',v_c.id);
  end if;

  if p_amount_paid is not null and p_amount_paid + 0.009 < v_c.amount then
    raise exception 'Valor pago (%) inferior ao devido (%)', p_amount_paid, v_c.amount using errcode = '22023';
  end if;

  if v_c.status <> 'pending' then
    if v_c.status not in ('rejected','expired','cancelled') or p_provider_payment_id is null or p_amount_paid is null then
      raise exception 'Checkout não está pendente (%)', v_c.status using errcode = '22023';
    end if;
    if exists (select 1 from public.billing_checkouts o
                where o.tenant_id = v_c.tenant_id and o.id <> v_c.id and o.status = 'approved'
                  and o.approved_at > v_c.created_at)
       or (select t.status from public.tenants t where t.id = v_c.tenant_id) = 'cancelled' then
      update public.billing_checkouts
         set provider_payment_id = coalesce(provider_payment_id, p_provider_payment_id),
             raw = coalesce(p_raw, '{}'::jsonb) || jsonb_build_object('needs_review', true)
       where id = v_c.id;
      perform private.log_sub_event(v_c.subscription_id, v_c.tenant_id, 'payment_needs_review', null, null,
                jsonb_build_object('checkout_id', v_c.id, 'provider_payment_id', p_provider_payment_id,
                                   'amount', p_amount_paid, 'checkout_status', v_c.status, 'reason', 'superseded_by_paid_change'));
      return jsonb_build_object('status','needs_review','checkout_id',v_c.id,'reason','superseded_by_paid_change');
    end if;
    v_late_from := v_c.status;
    update public.billing_checkouts set status = 'cancelled'
     where tenant_id = v_c.tenant_id and status = 'pending' and id <> v_c.id;
  end if;

  update public.billing_checkouts
     set status = 'approved', approved_at = now(), provider_payment_id = coalesce(p_provider_payment_id, provider_payment_id),
         raw = coalesce(p_raw, '{}'::jsonb) || case when v_late_from is null then '{}'::jsonb
                                                    else jsonb_build_object('accepted_after', v_late_from) end
   where id = v_c.id;
  if v_late_from is not null then
    perform private.log_sub_event(v_c.subscription_id, v_c.tenant_id, 'payment_accepted_late', null, null,
              jsonb_build_object('checkout_id', v_c.id, 'previous_status', v_late_from, 'amount', p_amount_paid));
  end if;

  v_interval := private.cycle_interval(v_c.billing_cycle);
  select * into v_s from public.subscriptions where tenant_id = v_c.tenant_id and is_current for update;

  if v_c.kind = 'renewal' and v_s.id is not null and v_s.status in ('active','past_due')
     and v_s.plan_version_id = v_c.plan_version_id and v_s.billing_cycle = v_c.billing_cycle then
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

  if v_c.kind = 'renewal' and v_s.status = 'active' and v_s.current_period_end > now() then
    v_start := v_s.current_period_end;  -- renovação antecipada com mudança agendada
  elsif v_c.kind = 'trial_conversion' and v_s.status = 'trialing' and v_s.trial_ends_at > now() then
    v_start := v_s.trial_ends_at;       -- assinatura no teste: preserva os dias grátis restantes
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
         private.version_price(v.id, v_c.billing_cycle), v.currency, v_start,
         v_start + v_interval + make_interval(days => coalesce(v_c.bonus_days, 0)),
         v_c.provider, v_c.provider_ref
    from public.plan_versions v where v.id = v_c.plan_version_id
  returning id into v_new;
  update public.billing_checkouts set subscription_id = v_new where id = v_c.id;
  perform private.log_sub_event(v_new, v_c.tenant_id,
            case v_c.kind when 'upgrade' then 'upgraded' when 'reactivation' then 'reactivated'
                          when 'renewal' then 'renewed_with_change'
                          when 'trial_conversion' then 'subscribed_during_trial' else 'activated' end,
            v_s.status, 'active', jsonb_build_object('checkout_id', v_c.id, 'amount', v_c.amount,
                                                     'plan_version_id', v_c.plan_version_id,
                                                     'period_start', v_start, 'bonus_days', v_c.bonus_days));
  return jsonb_build_object('status','activated','subscription_id',v_new,
                            'accepted_after', v_late_from);
end $$;

-- ---------------------------------------------------------------------------
-- RPCs do estabelecimento
-- ---------------------------------------------------------------------------
drop function if exists public.request_plan_change(uuid, uuid, text);
drop function if exists public.quote_plan_change(uuid, uuid, text);

create or replace function public.request_plan_change(p_tenant uuid, p_plan uuid, p_cycle text default 'monthly',
                                                      p_subscribe boolean default false,
                                                      p_expected_amount numeric default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_t public.tenants;
  v_p public.plans;
  v_q jsonb;
  v_s public.subscriptions;
  v_checkout uuid;
  v_amount numeric;
begin
  perform private.require_permission(p_tenant, 'subscription.manage');
  select * into v_t from public.tenants where id = p_tenant;
  if v_t.status = 'cancelled' then raise exception 'Estabelecimento cancelado' using errcode = '42501'; end if;
  if p_cycle not in ('monthly','yearly') then raise exception 'Periodicidade inválida' using errcode = '22023'; end if;
  select * into v_p from public.plans where id = p_plan and is_active and (is_public or v_t.is_test);
  if v_p.id is null or v_p.current_version_id is null then
    raise exception 'Plano indisponível para contratação' using errcode = '22023';
  end if;
  select * into v_s from public.subscriptions where tenant_id = p_tenant and is_current for update;
  v_q := private.plan_change_quote(p_tenant, v_p.current_version_id, p_cycle, coalesce(p_subscribe, false));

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

  -- trava do valor confirmado na tela
  v_amount := (v_q->>'amount')::numeric;
  if p_expected_amount is not null then
    if p_expected_amount < 0 then raise exception 'Valor inválido' using errcode = '22023'; end if;
    if v_amount > p_expected_amount + 0.05 then
      raise exception using errcode = 'P0409',
        message = 'O valor foi atualizado. Confira o novo total antes de confirmar.',
        detail  = jsonb_build_object('code','quote_changed','quote', v_q)::text;
    elsif v_amount > p_expected_amount then
      v_amount := p_expected_amount;  -- diferença de centavos pelo tempo: vale o valor exibido
    end if;
  end if;

  update public.billing_checkouts set status = 'cancelled'
   where tenant_id = p_tenant and status = 'pending';
  insert into public.billing_checkouts(tenant_id, subscription_id, kind, plan_version_id, billing_cycle, amount,
         provider, is_test, requested_by, bonus_days)
  values (p_tenant, v_s.id, (v_q->>'kind'), v_p.current_version_id, p_cycle, v_amount,
          case when v_t.is_test then 'simulator' else 'mercadopago' end, v_t.is_test, auth.uid(),
          coalesce((v_q->>'bonus_days')::int, 0))
  returning id into v_checkout;
  perform private.log_sub_event(v_s.id, p_tenant, 'checkout_created', v_s.status, v_s.status,
            jsonb_build_object('checkout_id', v_checkout, 'kind', v_q->>'kind', 'amount', v_amount,
                               'bonus_days', coalesce((v_q->>'bonus_days')::int, 0)));
  v_q := v_q || jsonb_build_object('amount', v_amount);

  -- crédito cobre todo o valor: aprovação automática legítima (sem cobrança), sobra em dias extras
  if v_amount = 0 then
    update public.billing_checkouts set provider = 'manual' where id = v_checkout;
    perform private.apply_checkout_approved(v_checkout, null, 0, jsonb_build_object('reason','fully_credited'));
    return v_q || jsonb_build_object('checkout_id', v_checkout, 'applied', true);
  end if;
  return v_q || jsonb_build_object('checkout_id', v_checkout, 'requires_payment', true,
                                   'provider', case when v_t.is_test then 'simulator' else 'mercadopago' end);
end $$;

create or replace function public.quote_plan_change(p_tenant uuid, p_plan uuid, p_cycle text default 'monthly',
                                                    p_subscribe boolean default false)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_version uuid;
begin
  perform private.require_permission(p_tenant, 'subscription.view');
  if p_cycle not in ('monthly','yearly') then raise exception 'Periodicidade inválida' using errcode = '22023'; end if;
  select p.current_version_id into v_version from public.plans p
   where p.id = p_plan and p.is_active
     and (p.is_public or coalesce((select t.is_test from public.tenants t where t.id = p_tenant), false));
  if v_version is null then raise exception 'Plano indisponível' using errcode = '22023'; end if;
  return private.plan_change_quote(p_tenant, v_version, p_cycle, coalesce(p_subscribe, false));
end $$;

-- ---------------------------------------------------------------------------
-- Permissões das funções novas/recriadas
-- ---------------------------------------------------------------------------
revoke all on function private.price_breakdown(uuid, text) from public, anon;
revoke all on function private.cycle_interval(text) from public, anon;
revoke all on function private.plan_diff(uuid, uuid, uuid) from public, anon;
revoke all on function private.plan_change_quote(uuid, uuid, text, boolean) from public, anon, authenticated;
grant execute on function private.price_breakdown(uuid, text) to authenticated, service_role;
grant execute on function private.cycle_interval(text) to authenticated, service_role;
grant execute on function private.plan_diff(uuid, uuid, uuid) to authenticated, service_role;
grant execute on function private.plan_change_quote(uuid, uuid, text, boolean) to service_role;
revoke execute on function private.apply_checkout_approved(uuid, text, numeric, jsonb) from public, anon, authenticated;

revoke all on function public.request_plan_change(uuid, uuid, text, boolean, numeric) from public, anon;
revoke all on function public.quote_plan_change(uuid, uuid, text, boolean) from public, anon;
grant execute on function public.request_plan_change(uuid, uuid, text, boolean, numeric) to authenticated, service_role;
grant execute on function public.quote_plan_change(uuid, uuid, text, boolean) to authenticated, service_role;
