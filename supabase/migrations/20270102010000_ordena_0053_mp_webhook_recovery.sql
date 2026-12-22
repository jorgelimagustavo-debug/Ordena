-- =============================================================================
-- ORDENA 0053 — webhook do Mercado Pago: estorno/chargeback (R2) e processamento recuperável (R3)
-- =============================================================================
-- Auditoria de 22/12/2026.
--
-- R2. Estorno (refunded) e chargeback (charged_back) de um pagamento JÁ APROVADO não revogavam nada:
--     service_apply_checkout mandava os dois para apply_checkout_failed, que só age em cobrança pendente, e o
--     webhook gravava {"status":"refunded"} como se algo tivesse sido feito. Agora:
--       * private.apply_checkout_reversed trata os dois estados, com trava na cobrança e na assinatura;
--       * a cobrança aprovada passa a "refunded" (com o tipo: estorno ou chargeback em raw.reversal);
--       * a assinatura só é suspensa quando é a VIGENTE, foi paga por ESTA cobrança, está ativa/em atraso e
--         nenhum pagamento mais novo foi aprovado depois. Se o período pago ainda não começou, devolve só ele:
--         renovação antecipada mantém o período anterior; assinatura feita no teste grátis volta a ser teste;
--       * estorno de OUTRO pagamento (duplicado), notificação repetida ou fora de ordem não revogam nada; o
--         que não puder ser decidido automaticamente vira "payment_needs_review";
--       * "aprovado" que chegue depois do estorno é ignorado (não reativa) e vai para revisão;
--       * o resultado devolvido descreve o que foi feito de verdade.
--
-- R3. O webhook gravava o evento e só depois processava; uma falha temporária deixava o evento "usado" (o
--     reenvio virava "duplicate") ou parado para sempre sem processed_at. Agora há uma fila de recebimento:
--       * public.payment_webhook_inbox: um item por pagamento, gravado ANTES de processar;
--       * cada processamento consulta o estado ATUAL do pagamento no Mercado Pago (a ordem das notificações
--         deixa de importar) e pega o item com prazo (lease) e token;
--       * o item e o evento de histórico (payment_webhook_events) só ficam concluídos depois do sucesso;
--       * falha temporária: nova tentativa com espera crescente (30 s, 2 min, 8 min, 32 min, ~2 h, 6 h...),
--         no máximo 8 tentativas; depois o item fica "failed" e aparece no painel de saúde;
--       * notificação nova durante o processamento recoloca o item na fila (nada se perde);
--       * recuperação: o próprio webhook varre itens vencidos depois de responder; o MASTER pode recolocar um
--         item na fila (admin_requeue_payment_webhook, que reabre evento terminado em erro) e acompanhar a saúde
--         e os casos em revisão (admin_payment_webhook_health).
--
-- Aditiva: nenhuma tabela, coluna, dado ou política existente é alterado. Só service_apply_checkout é
-- recriada (mesma assinatura e mesmos privilégios) para rotear os novos estados. As funções service_* são só da
-- chave de serviço (a Edge Function); as admin_* exigem administrador da plataforma.

-- 1. Fila de recebimento ------------------------------------------------------------------------------------
create table public.payment_webhook_inbox (
  id               bigint generated always as identity primary key,
  provider         text not null default 'mercadopago',
  resource_id      text not null,                      -- id do pagamento no provedor
  status           text not null default 'pending' check (status in ('pending', 'processing', 'done', 'failed')),
  rev              integer not null default 1,          -- sobe a cada notificação recebida
  claimed_rev      integer,                            -- rev no momento em que o processamento pegou o item
  lease_token      uuid,
  locked_until     timestamptz,
  attempts         integer not null default 0,          -- tentativas desde a última conclusão
  notifications    integer not null default 1,
  next_attempt_at  timestamptz not null default now(),
  received_at      timestamptz not null default now(),
  last_received_at timestamptz not null default now(),
  processed_at     timestamptz,
  last_event_key   text,
  last_result      text,
  last_error       text,
  unique (provider, resource_id),
  check (resource_id ~ '^[A-Za-z0-9_-]{1,64}$')
);
comment on table public.payment_webhook_inbox is
  'Fila durável das notificações de pagamento (um item por pagamento). Gravada antes do processamento; só a chave de serviço escreve.';
create index payment_webhook_inbox_due_idx on public.payment_webhook_inbox(next_attempt_at) where status = 'pending';
create index payment_webhook_inbox_lease_idx on public.payment_webhook_inbox(locked_until) where status = 'processing';

alter table public.payment_webhook_inbox enable row level security;
revoke all on public.payment_webhook_inbox from public, anon, authenticated, service_role;
grant select on public.payment_webhook_inbox to authenticated;   -- filtrado pela política abaixo
-- os privilégios padrão do projeto dariam USAGE/UPDATE da sequência a anon e authenticated
revoke all on sequence public.payment_webhook_inbox_id_seq from public, anon, authenticated;
create policy payment_webhook_inbox_admin on public.payment_webhook_inbox for select to authenticated
  using ((select private.is_platform_admin()));

-- 2. Estorno e chargeback (R2) ------------------------------------------------------------------------------
create function private.apply_checkout_reversed(p_checkout uuid, p_reversal text, p_provider_payment_id text,
                                                p_raw jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_c       public.billing_checkouts;
  v_s       public.subscriptions;
  v_type    text := case p_reversal when 'charged_back' then 'payment_charged_back' else 'payment_refunded' end;
  v_info    jsonb;
  v_newer   uuid;
  v_end     timestamptz;
begin
  if p_reversal not in ('refunded', 'charged_back') then
    raise exception 'Tipo de reversão inválido: %', p_reversal using errcode = '22023';
  end if;
  select * into v_c from public.billing_checkouts where id = p_checkout for update;
  if v_c.id is null then raise exception 'Checkout não encontrado' using errcode = 'P0002'; end if;
  v_info := jsonb_build_object('checkout_id', v_c.id, 'provider_payment_id', p_provider_payment_id,
                               'reversal', p_reversal);

  -- Já revertida antes (notificação repetida ou fora de ordem): nada a fazer.
  if v_c.status = 'refunded' then
    return jsonb_build_object('status', 'already_reversed', 'checkout_id', v_c.id,
                              'reversal', coalesce(v_c.raw->>'reversal', 'refunded'));
  end if;

  -- Nunca foi aprovada: não liberou nada. Pendente vira "refunded" (como antes); as demais ficam como estão.
  if v_c.status <> 'approved' then
    if v_c.status = 'pending' then
      update public.billing_checkouts
         set status = 'refunded', raw = coalesce(p_raw, raw) || jsonb_build_object('reversal', p_reversal)
       where id = v_c.id;
      perform private.log_sub_event(v_c.subscription_id, v_c.tenant_id, v_type, null, null,
                                    v_info || jsonb_build_object('checkout_status', 'pending', 'access', 'never_granted'));
      return jsonb_build_object('status', 'reversed', 'checkout_id', v_c.id, 'reversal', p_reversal,
                                'subscription', 'never_granted');
    end if;
    return jsonb_build_object('status', 'no_action', 'checkout_id', v_c.id, 'reversal', p_reversal,
                              'reason', 'checkout_' || v_c.status);
  end if;

  -- Aprovada, mas o estorno é de OUTRO pagamento (ex.: pagamento duplicado devolvido): não revoga.
  if p_provider_payment_id is not null and v_c.provider_payment_id is distinct from p_provider_payment_id then
    perform private.log_sub_event(v_c.subscription_id, v_c.tenant_id, 'payment_needs_review', null, null,
                                  v_info || jsonb_build_object('reason', 'reversal_of_other_payment',
                                                               'checkout_payment_id', v_c.provider_payment_id));
    return jsonb_build_object('status', 'needs_review', 'checkout_id', v_c.id, 'reversal', p_reversal,
                              'reason', 'reversal_of_other_payment', 'subscription', 'unchanged');
  end if;

  -- Cobrança aprovada e paga por este pagamento: registra a reversão (histórico preservado em raw).
  update public.billing_checkouts
     set status = 'refunded',
         raw = raw || coalesce(p_raw, '{}'::jsonb)
                   || jsonb_build_object('reversal', p_reversal, 'reversed_at', now(), 'reversed_from', 'approved',
                                         'approved_at', v_c.approved_at)
   where id = v_c.id;

  select * into v_s from public.subscriptions where tenant_id = v_c.tenant_id and is_current for update;

  -- Um pagamento mais novo já foi aprovado depois deste: a assinatura atual não é mais desta cobrança.
  select o.id into v_newer from public.billing_checkouts o
   where o.tenant_id = v_c.tenant_id and o.id <> v_c.id and o.status = 'approved' and o.approved_at > v_c.approved_at
   order by o.approved_at desc limit 1;
  if v_newer is not null or v_s.id is null or v_s.id is distinct from v_c.subscription_id then
    perform private.log_sub_event(coalesce(v_s.id, v_c.subscription_id), v_c.tenant_id, 'payment_needs_review', null, null,
              v_info || jsonb_build_object('reason', case when v_newer is not null then 'reversal_after_newer_payment'
                                                          else 'subscription_not_from_checkout' end,
                                           'newer_checkout_id', v_newer));
    return jsonb_build_object('status', 'reversed', 'checkout_id', v_c.id, 'reversal', p_reversal,
                              'subscription', 'unchanged', 'needs_review', true,
                              'reason', case when v_newer is not null then 'reversal_after_newer_payment'
                                             else 'subscription_not_from_checkout' end);
  end if;

  -- A assinatura já não dá acesso (suspensa, cancelada, expirada...): respeita o estado atual.
  if v_s.status not in ('active', 'past_due') then
    perform private.log_sub_event(v_s.id, v_c.tenant_id, v_type, v_s.status, v_s.status,
                                  v_info || jsonb_build_object('subscription', 'unchanged'));
    return jsonb_build_object('status', 'reversed', 'checkout_id', v_c.id, 'reversal', p_reversal,
                              'subscription', 'unchanged', 'subscription_status', v_s.status);
  end if;

  -- O período pago por esta cobrança ainda não começou: devolve só ele, sem tirar o que a loja já tinha.
  if v_s.current_period_start is not null and v_s.current_period_start > now() then
    v_end := v_s.current_period_start;
    -- Assinou durante o teste grátis: volta a ser teste até o fim original (os dias grátis não eram pagos).
    if v_c.kind = 'trial_conversion' then
      update public.subscriptions
         set status = 'trialing', trial_ends_at = v_end, current_period_start = null, current_period_end = null
       where id = v_s.id;
      perform private.log_sub_event(v_s.id, v_c.tenant_id, v_type, v_s.status, 'trialing',
                v_info || jsonb_build_object('subscription', 'trial_restored', 'trial_ends_at', v_end));
      return jsonb_build_object('status', 'reversed', 'checkout_id', v_c.id, 'reversal', p_reversal,
                                'subscription', 'trial_restored', 'subscription_id', v_s.id, 'trial_ends_at', v_end);
    end if;
    -- Renovação antecipada (com ou sem troca de plano): mantém o período anterior, que já estava pago.
    if v_c.kind = 'renewal' then
      update public.subscriptions
         set current_period_end = v_end,
             current_period_start = v_end - private.cycle_interval(v_s.billing_cycle)
       where id = v_s.id;
      perform private.log_sub_event(v_s.id, v_c.tenant_id, v_type, v_s.status, v_s.status,
                v_info || jsonb_build_object('subscription', 'period_reverted', 'previous_period_end', v_s.current_period_end,
                                             'period_end', v_end,
                                             -- renovação com troca de plano criou uma assinatura nova: o plano anterior
                                             -- é que estava pago até v_end; o MASTER pode querer ajustar
                                             'review_suggested', v_s.created_at >= v_c.approved_at - interval '5 seconds'));
      return jsonb_build_object('status', 'reversed', 'checkout_id', v_c.id, 'reversal', p_reversal,
                                'subscription', 'period_reverted', 'subscription_id', v_s.id, 'period_end', v_end);
    end if;
  end if;

  update public.subscriptions set status = 'suspended' where id = v_s.id;
  perform private.log_sub_event(v_s.id, v_c.tenant_id, v_type, v_s.status, 'suspended',
            v_info || jsonb_build_object('subscription', 'suspended', 'checkout_kind', v_c.kind,
                                         -- upgrade / conversão de teste podem merecer ajuste manual (crédito do plano anterior)
                                         'review_suggested', v_c.kind in ('upgrade', 'trial_conversion', 'cycle_change')));
  return jsonb_build_object('status', 'reversed', 'checkout_id', v_c.id, 'reversal', p_reversal,
                            'subscription', 'suspended', 'subscription_id', v_s.id, 'previous_status', v_s.status);
end $$;
revoke execute on function private.apply_checkout_reversed(uuid, text, text, jsonb) from public, anon, authenticated;

-- Roteador chamado pelo webhook (mesma assinatura e privilégios de antes).
create or replace function public.service_apply_checkout(p_checkout uuid, p_status text, p_provider_payment_id text,
                                                         p_amount numeric, p_raw jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_status text;
begin
  if p_status = 'approved' then
    -- "Aprovado" depois de um estorno/chargeback já aplicado nunca reativa: vai para revisão.
    select status into v_status from public.billing_checkouts where id = p_checkout;
    if v_status = 'refunded' then
      perform private.log_sub_event(c.subscription_id, c.tenant_id, 'payment_needs_review', null, null,
                jsonb_build_object('checkout_id', c.id, 'provider_payment_id', p_provider_payment_id,
                                   'reason', 'approved_after_reversal'))
         from public.billing_checkouts c where c.id = p_checkout;
      return jsonb_build_object('status', 'ignored', 'reason', 'approved_after_reversal', 'needs_review', true,
                                'checkout_id', p_checkout);
    end if;
    return private.apply_checkout_approved(p_checkout, p_provider_payment_id, p_amount, p_raw);
  elsif p_status in ('refunded', 'charged_back') then
    return private.apply_checkout_reversed(p_checkout, p_status, p_provider_payment_id, p_raw);
  elsif p_status in ('rejected', 'cancelled') then
    perform private.apply_checkout_failed(p_checkout, p_status, p_raw);
    return jsonb_build_object('status', p_status);
  end if;
  return jsonb_build_object('status', 'ignored');
end $$;
revoke execute on function public.service_apply_checkout(uuid, text, text, numeric, jsonb) from public, anon, authenticated;
grant execute on function public.service_apply_checkout(uuid, text, text, numeric, jsonb) to service_role;

-- 3. Fila: recebimento, posse, histórico e conclusão (R3) ---------------------------------------------------
create function private.mp_inbox_backoff(p_attempts integer) returns interval
language sql immutable set search_path = '' as $$
  select least(interval '30 seconds' * power(4, greatest(p_attempts, 1) - 1), interval '6 hours');
$$;

-- Recebe uma notificação válida (assinatura já conferida pela Edge Function). Idempotente por pagamento.
create function public.service_mp_inbox_receive(p_resource text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.payment_webhook_inbox;
begin
  insert into public.payment_webhook_inbox as i (provider, resource_id) values ('mercadopago', p_resource)
  on conflict (provider, resource_id) do update
     set rev = i.rev + 1, notifications = i.notifications + 1, last_received_at = now(),
         status = case when i.status in ('done', 'failed') then 'pending' else i.status end,
         attempts = case when i.status in ('done', 'failed') then 0 else i.attempts end,
         next_attempt_at = case when i.status = 'processing' then i.next_attempt_at else now() end
  returning * into r;
  return jsonb_build_object('id', r.id, 'rev', r.rev, 'status', r.status);
end $$;

-- Pega itens vencidos (ou com prazo de posse estourado) para processar. Cada item volta com um token próprio.
create function public.service_mp_inbox_claim(p_resource text default null, p_limit integer default 1,
                                              p_lease_seconds integer default 120) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v jsonb;
begin
  with due as (
    select id from public.payment_webhook_inbox
     where provider = 'mercadopago' and (p_resource is null or resource_id = p_resource)
       and ((status = 'pending' and next_attempt_at <= now()) or (status = 'processing' and locked_until < now()))
     order by next_attempt_at
     limit greatest(least(coalesce(p_limit, 1), 50), 1)
     for update skip locked
  ), upd as (
    update public.payment_webhook_inbox i
       set status = 'processing', lease_token = gen_random_uuid(), claimed_rev = i.rev, attempts = i.attempts + 1,
           locked_until = now() + make_interval(secs => greatest(least(coalesce(p_lease_seconds, 120), 900), 10))
      from due where i.id = due.id
    returning i.resource_id, i.lease_token, i.attempts, i.rev
  )
  select coalesce(jsonb_agg(jsonb_build_object('resource_id', resource_id, 'token', lease_token,
                                               'attempts', attempts, 'rev', rev)), '[]'::jsonb) into v from upd;
  return v;
end $$;

-- Abre (ou reabre) o evento de histórico de um estado do pagamento. Evento já concluído => não aplica de novo.
-- Evento aberto e não concluído (processamento anterior caiu) => segue, porque as funções do motor são idempotentes.
create function public.service_mp_event_begin(p_token uuid, p_event_key text, p_payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare e public.payment_webhook_events;
begin
  if not exists (select 1 from public.payment_webhook_inbox where lease_token = p_token and status = 'processing') then
    return jsonb_build_object('stale', true);
  end if;
  insert into public.payment_webhook_events(provider, event_key, payload) values ('mercadopago', p_event_key, p_payload)
  on conflict (provider, event_key) do nothing returning * into e;
  if e.id is not null then return jsonb_build_object('id', e.id, 'processed', false, 'reopened', false); end if;
  select * into e from public.payment_webhook_events where provider = 'mercadopago' and event_key = p_event_key;
  return jsonb_build_object('id', e.id, 'processed', e.processed_at is not null, 'reopened', e.processed_at is null,
                            'result', e.result);
end $$;

-- Conclui uma tentativa. p_outcome: 'done' (sucesso ou erro de regra definitivo) ou 'retry' (falha temporária).
-- Só quem tem o token vigente conclui. Notificação nova durante o processamento recoloca o item na fila.
create function public.service_mp_inbox_finish(p_token uuid, p_outcome text, p_result text default null,
                                               p_error text default null, p_event_id bigint default null,
                                               p_event_key text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  i      public.payment_webhook_inbox;
  v_max  constant integer := 8;
  v_next text;
begin
  if p_outcome not in ('done', 'retry') then raise exception 'Resultado inválido: %', p_outcome using errcode = '22023'; end if;
  select * into i from public.payment_webhook_inbox where lease_token = p_token and status = 'processing' for update;
  if i.id is null then return jsonb_build_object('stale', true); end if;

  if p_outcome = 'done' then
    if p_event_id is not null then
      update public.payment_webhook_events set processed_at = now(), result = left(p_result, 2000)
       where id = p_event_id and processed_at is null;
    end if;
    v_next := case when i.rev <> i.claimed_rev then 'pending' else 'done' end;
    update public.payment_webhook_inbox
       set status = v_next, lease_token = null, locked_until = null, last_error = null,
           last_result = left(p_result, 2000), last_event_key = coalesce(p_event_key, last_event_key),
           processed_at = case when v_next = 'done' then now() else processed_at end,
           attempts = case when v_next = 'done' then attempts else 0 end,
           next_attempt_at = now()
     where id = i.id;
    return jsonb_build_object('status', v_next, 'requeued', v_next = 'pending');
  end if;

  v_next := case when i.attempts >= v_max then 'failed' else 'pending' end;
  update public.payment_webhook_inbox
     set status = v_next, lease_token = null, locked_until = null, last_error = left(p_error, 1000),
         last_event_key = coalesce(p_event_key, last_event_key),
         next_attempt_at = case when v_next = 'pending' then now() + private.mp_inbox_backoff(i.attempts) else next_attempt_at end
   where id = i.id;
  return jsonb_build_object('status', v_next, 'attempts', i.attempts,
                            'next_attempt_at', (select next_attempt_at from public.payment_webhook_inbox where id = i.id));
end $$;

revoke execute on function private.mp_inbox_backoff(integer) from public, anon, authenticated;
revoke execute on function public.service_mp_inbox_receive(text) from public, anon, authenticated;
revoke execute on function public.service_mp_inbox_claim(text, integer, integer) from public, anon, authenticated;
revoke execute on function public.service_mp_event_begin(uuid, text, jsonb) from public, anon, authenticated;
revoke execute on function public.service_mp_inbox_finish(uuid, text, text, text, bigint, text) from public, anon, authenticated;
grant execute on function public.service_mp_inbox_receive(text) to service_role;
grant execute on function public.service_mp_inbox_claim(text, integer, integer) to service_role;
grant execute on function public.service_mp_event_begin(uuid, text, jsonb) to service_role;
grant execute on function public.service_mp_inbox_finish(uuid, text, text, text, bigint, text) to service_role;

-- 4. Monitoramento e recuperação manual (MASTER) ------------------------------------------------------------
create function public.admin_payment_webhook_health() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_platform_admin() then raise exception 'Acesso negado' using errcode = '42501'; end if;
  return jsonb_build_object(
    'pending',            (select count(*) from public.payment_webhook_inbox where status = 'pending'),
    'due_now',            (select count(*) from public.payment_webhook_inbox where status = 'pending' and next_attempt_at <= now()),
    'processing',         (select count(*) from public.payment_webhook_inbox where status = 'processing'),
    'stuck_processing',   (select count(*) from public.payment_webhook_inbox where status = 'processing' and locked_until < now()),
    'failed',             (select count(*) from public.payment_webhook_inbox where status = 'failed'),
    'oldest_pending_min', (select round(extract(epoch from now() - min(last_received_at)) / 60)
                             from public.payment_webhook_inbox where status in ('pending', 'processing')),
    'events_open_10min',  (select count(*) from public.payment_webhook_events
                            where processed_at is null and received_at < now() - interval '10 minutes'),
    -- casos que o motor não decide sozinho (estorno de pagamento duplicado, "aprovado" depois de chargeback...)
    'needs_review_30d',   (select count(*) from public.subscription_events
                            where type = 'payment_needs_review' and created_at > now() - interval '30 days'),
    'needs_review',       (select coalesce(jsonb_agg(x order by x.created_at desc), '[]'::jsonb) from (
                             select e.created_at, e.tenant_id, e.payload->>'reason' as reason,
                                    e.payload->>'checkout_id' as checkout_id, e.payload->>'provider_payment_id' as provider_payment_id
                               from public.subscription_events e
                              where e.type = 'payment_needs_review' and e.created_at > now() - interval '30 days'
                              order by e.created_at desc limit 50) x),
    'review_suggested_30d', (select count(*) from public.subscription_events
                              where type in ('payment_refunded', 'payment_charged_back')
                                and (payload->>'review_suggested')::boolean and created_at > now() - interval '30 days'),
    'needs_attention',    (select coalesce(jsonb_agg(x order by x.last_received_at), '[]'::jsonb) from (
                             select resource_id, status, attempts, notifications, last_error, last_received_at, next_attempt_at
                               from public.payment_webhook_inbox
                              where status = 'failed' or (status = 'processing' and locked_until < now())
                                 or (status = 'pending' and attempts > 0)
                              order by last_received_at limit 50) x));
end $$;

-- Recoloca um item na fila para processar já (consulta o estado atual no Mercado Pago; efeitos são idempotentes).
-- Se o último evento terminou em erro de regra ("erro: ..."), ele é reaberto para ser aplicado de novo depois que a
-- causa for corrigida (sem isso o reprocessamento só responderia "duplicate").
create function public.admin_requeue_payment_webhook(p_resource text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.payment_webhook_inbox; v_reopened bigint;
begin
  if not private.is_platform_admin() then raise exception 'Acesso negado' using errcode = '42501'; end if;
  update public.payment_webhook_inbox
     set status = 'pending', attempts = 0, next_attempt_at = now(), rev = rev + 1
   where provider = 'mercadopago' and resource_id = p_resource and status in ('failed', 'done', 'pending')
  returning * into r;
  if r.id is null then
    raise exception 'Item não encontrado ou em processamento' using errcode = 'P0002';
  end if;
  update public.payment_webhook_events
     set processed_at = null
   where provider = 'mercadopago' and event_key = r.last_event_key and processed_at is not null and result like 'erro:%'
  returning id into v_reopened;
  insert into public.audit_logs(tenant_id, actor_user_id, action, entity, entity_id, after, reason)
  values (null, auth.uid(), 'payment_webhook.requeue', 'payment_webhook_inbox', r.id::text,
          jsonb_build_object('resource_id', r.resource_id, 'reopened_event_id', v_reopened,
                             'event_key', case when v_reopened is not null then r.last_event_key end),
          'reprocessamento manual pelo MASTER');
  return jsonb_build_object('status', r.status, 'resource_id', r.resource_id, 'reopened_event', v_reopened is not null);
end $$;

revoke execute on function public.admin_payment_webhook_health() from public, anon;
revoke execute on function public.admin_requeue_payment_webhook(text) from public, anon;
grant execute on function public.admin_payment_webhook_health() to authenticated;
grant execute on function public.admin_requeue_payment_webhook(text) to authenticated;
