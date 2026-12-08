-- Pagamento aprovado que chega para uma cobrança que já não está "pending".
-- No Checkout Pro o comprador pode tentar de novo no MESMO link depois de um cartão recusado, pagar um link com
-- mais de 3 dias (a rotina marca a cobrança como expirada) ou pagar o link de um pedido que já foi substituído.
-- Antes, o dinheiro entrava e o plano não era ativado ("Checkout não está pendente").
--
-- Regras novas (somente para pagamentos confirmados pelo provedor: id do pagamento E valor informados, isto é,
-- o caminho do webhook validado — aprovação manual do MASTER continua exigindo cobrança pendente):
--   * rejected / expired / cancelled + valor >= devido  -> ativa o plano pago, de forma idempotente, e cancela
--     outro pedido pendente da mesma loja (para o cliente não pagar duas vezes).
--   * se OUTRA cobrança da loja foi aprovada depois deste pedido ter sido criado (o cliente pagou dois links),
--     ou a loja foi cancelada pela plataforma, NÃO mexe na assinatura: registra para revisão/estorno.
--   * segundo pagamento diferente para uma cobrança já aprovada: continua "already_applied", marcado para revisão.
-- Sem dados pessoais: só ids, valores e status.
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
    -- já existe mudança paga mais recente (ou loja cancelada): não sobrescrever, registrar para revisão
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
    -- o pedido pago passa a valer: outro pedido pendente da loja é cancelado (evita cobrança em dobro)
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
  return jsonb_build_object('status','activated','subscription_id',v_new,
                            'accepted_after', v_late_from);
end $$;

-- Defesa em profundidade: o schema private não é exposto pela API, mas as funções que aprovam/recusam cobranças
-- também não precisam ser executáveis por usuários logados (só são chamadas dentro de funções SECURITY DEFINER:
-- service_apply_checkout, admin_approve_checkout, sim_*_checkout, request_plan_change).
revoke execute on function private.apply_checkout_approved(uuid, text, numeric, jsonb) from public, anon, authenticated;
revoke execute on function private.apply_checkout_failed(uuid, text, jsonb) from public, anon, authenticated;
