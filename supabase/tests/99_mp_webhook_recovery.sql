-- =============================================================================
-- Migration 0053 — webhook do Mercado Pago: estorno/chargeback (R2) e fila recuperável (R3).
--   * só a chave de serviço usa as funções da fila e o roteador; o navegador não;
--   * fila: recebimento idempotente, posse com token, notificação durante o processamento recoloca o item,
--     espera crescente, limite de tentativas ("failed") e reativação por nova notificação;
--   * estorno respeita o estado atual da assinatura e preserva o período anterior na renovação antecipada;
--   * repetição e "aprovado" depois do estorno não mudam nada.
-- O fluxo completo pelo código REAL da Edge Function está em `npm run test:billing` (seção 10).
-- Roda no banco LOCAL descartável do test:db, só com lojas criadas aqui. Nunca a morge.
-- =============================================================================
\set ON_ERROR_STOP 1
set client_min_messages = warning;
call test.su();

do $$
begin
  if current_database() <> 'ordena_test'
     or exists (select 1 from public.tenants where slug = 'morge' or id = '2ea6de69-6406-473a-b9bf-fef3956b01e7')
     or exists (select 1 from auth.users where email not like '%@t.local') then
    raise exception 'ABORTADO: 99_mp_webhook_recovery.sql só roda no banco local descartável (dados reais detectados)';
  end if;
end $$;

-- helpers: sempre como a chave de serviço (a Edge Function)
create function test.mp(p_sql text) returns jsonb language plpgsql as $$
declare r jsonb;
begin
  set local role service_role;
  execute 'select to_jsonb((' || p_sql || '))' into r;
  reset role;
  return r;
end $$;
create function test.mp_inbox(p_res text) returns public.payment_webhook_inbox language sql volatile security definer as
  $$ select * from public.payment_webhook_inbox where resource_id = p_res $$;
create function test.mp_sub(p_tenant text) returns public.subscriptions language sql volatile security definer as
  $$ select * from public.subscriptions where tenant_id = test.get(p_tenant)::uuid and is_current $$;
create function test.mp_events(p_tenant text) returns bigint language sql volatile security definer as
  $$ select count(*) from public.subscription_events where tenant_id = test.get(p_tenant)::uuid $$;
grant execute on all functions in schema test to anon, authenticated;

insert into auth.users(email) values ('mpw.owner.a@t.local'), ('mpw.owner.b@t.local'), ('mpw.admin@t.local');
insert into public.platform_admins(user_id, role) values (test.uid('mpw.admin@t.local'), 'platform_admin');
call test.login('mpw.owner.a@t.local');
insert into test.ctx values ('mpw_A', public.create_tenant('Webhook A', 'webhook-a', '41999996001', 'pro', 'restaurante')::text);
call test.login('mpw.owner.b@t.local');
insert into test.ctx values ('mpw_B', public.create_tenant('Webhook B', 'webhook-b', '41999996002', 'pro', 'restaurante')::text);
call test.su();

-- ============================================================================================
-- 1. Acesso
-- ============================================================================================
call test.login('mpw.owner.a@t.local');
select test.fails('lojista não chama o recebimento da fila', $q$ select public.service_mp_inbox_receive('1') $q$, '42501');
select test.fails('lojista não pega itens da fila', $q$ select public.service_mp_inbox_claim(null, 1, 60) $q$, '42501');
select test.fails('lojista não abre evento', $q$ select public.service_mp_event_begin(gen_random_uuid(), 'x', '{}') $q$, '42501');
select test.fails('lojista não conclui item', $q$ select public.service_mp_inbox_finish(gen_random_uuid(), 'done') $q$, '42501');
select test.fails('lojista não chama o roteador do motor', $q$ select public.service_apply_checkout(gen_random_uuid(), 'refunded', 'x', 1, '{}') $q$, '42501');
select test.fails('lojista não chama a reversão interna', $q$ select private.apply_checkout_reversed(gen_random_uuid(), 'refunded', 'x', '{}') $q$, '42501');
select test.fails('lojista não vê o painel de saúde', $q$ select public.admin_payment_webhook_health() $q$, '42501');
select test.fails('lojista não recoloca item na fila', $q$ select public.admin_requeue_payment_webhook('1') $q$, '42501');
call test.anon();
select test.fails('visitante não chama o recebimento', $q$ select public.service_mp_inbox_receive('1') $q$, '42501');
select test.fails('visitante não lê a fila', $q$ select count(*) from public.payment_webhook_inbox $q$, '42501');
call test.su();
select test.ok('fila com RLS; sem escrita para anon/authenticated/service_role direto na tabela',
  (select relrowsecurity from pg_class where oid = 'public.payment_webhook_inbox'::regclass)
  and not has_table_privilege('anon', 'public.payment_webhook_inbox', 'select')
  and not has_table_privilege('authenticated', 'public.payment_webhook_inbox', 'insert')
  and not has_table_privilege('authenticated', 'public.payment_webhook_inbox', 'update')
  and not has_table_privilege('service_role', 'public.payment_webhook_inbox', 'insert'));
select test.ok('só service_role executa as funções service_* novas',
  has_function_privilege('service_role', 'public.service_mp_inbox_receive(text)', 'execute')
  and not has_function_privilege('authenticated', 'public.service_mp_inbox_receive(text)', 'execute')
  and not has_function_privilege('anon', 'public.service_mp_inbox_claim(text, integer, integer)', 'execute')
  and not has_function_privilege('authenticated', 'public.service_mp_inbox_finish(uuid, text, text, text, bigint, text)', 'execute')
  and has_function_privilege('service_role', 'public.service_apply_checkout(uuid, text, text, numeric, jsonb)', 'execute')
  and not has_function_privilege('authenticated', 'public.service_apply_checkout(uuid, text, text, numeric, jsonb)', 'execute'));
select test.fails('id de pagamento com caracteres inválidos', $q$ select test.mp($x$public.service_mp_inbox_receive('1; drop')$x$) $q$, '23514');

-- ============================================================================================
-- 2. Fila: recebimento, posse, notificação durante o processamento, espera, limite
-- ============================================================================================
select test.ok('recebimento cria o item pendente (rev 1)', (test.mp($x$public.service_mp_inbox_receive('q1')$x$)->>'rev')::int = 1
  and (test.mp_inbox('q1')).status = 'pending');
select test.ok('segunda notificação do mesmo pagamento: mesmo item, rev 2', (test.mp($x$public.service_mp_inbox_receive('q1')$x$)->>'rev')::int = 2
  and (test.mp_inbox('q1')).notifications = 2 and (select count(*) from public.payment_webhook_inbox where resource_id = 'q1') = 1);
insert into test.ctx values ('tk1', test.mp($x$public.service_mp_inbox_claim('q1', 1, 60)$x$)->0->>'token');
select test.ok('posse do item: processing, tentativa 1, prazo no futuro',
  test.get('tk1') is not null and (test.mp_inbox('q1')).status = 'processing' and (test.mp_inbox('q1')).attempts = 1
  and (test.mp_inbox('q1')).locked_until > now());
select test.ok('outro processamento não pega o mesmo item enquanto há posse',
  jsonb_array_length(test.mp($x$public.service_mp_inbox_claim('q1', 1, 60)$x$)) = 0);
select test.ok('token desconhecido não abre evento (stale)',
  (test.mp($x$public.service_mp_event_begin(gen_random_uuid(), 'payment:q1:approved', '{}')$x$)->>'stale')::boolean);
select test.ok('evento aberto pelo dono da posse',
  (test.mp(format($x$public.service_mp_event_begin(%L, 'payment:q1:approved', '{}')$x$, test.get('tk1')))->>'processed')::boolean = false);
select test.mp($x$public.service_mp_inbox_receive('q1')$x$);  -- notificação nova DURANTE o processamento
select test.ok('notificação durante o processamento não rouba a posse', (test.mp_inbox('q1')).status = 'processing' and (test.mp_inbox('q1')).rev = 3);
select test.ok('concluir com notificação nova pendente: item volta para a fila (requeued), nada se perde',
  (test.mp(format($x$public.service_mp_inbox_finish(%L, 'done', 'ok')$x$, test.get('tk1')))->>'requeued')::boolean
  and (test.mp_inbox('q1')).status = 'pending' and (test.mp_inbox('q1')).next_attempt_at <= now());
select test.ok('token antigo não conclui de novo (stale)',
  (test.mp(format($x$public.service_mp_inbox_finish(%L, 'done', 'ok')$x$, test.get('tk1')))->>'stale')::boolean);
insert into test.ctx values ('tk2', test.mp($x$public.service_mp_inbox_claim('q1', 1, 60)$x$)->0->>'token');
select test.ok('falha temporária: volta para a fila com espera (1ª tentativa desde a conclusão → 30 s)',
  test.mp(format($x$public.service_mp_inbox_finish(%L, 'retry', null, 'banco fora')$x$, test.get('tk2')))->>'status' = 'pending'
  and (test.mp_inbox('q1')).next_attempt_at between now() + interval '25 seconds' and now() + interval '35 seconds'
  and (test.mp_inbox('q1')).last_error = 'banco fora');
select test.ok('item na espera não é pego antes da hora', jsonb_array_length(test.mp($x$public.service_mp_inbox_claim(null, 10, 60)$x$)) = 0);
select test.ok('espera crescente com teto de 6 h',
  private.mp_inbox_backoff(1) = interval '30 seconds' and private.mp_inbox_backoff(3) = interval '8 minutes'
  and private.mp_inbox_backoff(8) = interval '6 hours');
-- posse vencida (processamento caiu): outro pega com token novo e o antigo perde o direito de concluir
update public.payment_webhook_inbox set next_attempt_at = now() - interval '1 second' where resource_id = 'q1';
insert into test.ctx values ('tk3', test.mp($x$public.service_mp_inbox_claim('q1', 1, 60)$x$)->0->>'token');
update public.payment_webhook_inbox set locked_until = now() - interval '1 second' where resource_id = 'q1';
insert into test.ctx values ('tk4', test.mp($x$public.service_mp_inbox_claim('q1', 1, 60)$x$)->0->>'token');
select test.ok('posse vencida é retomada por outro processamento (token novo)', test.get('tk4') is not null and test.get('tk4') <> test.get('tk3'));
select test.ok('quem perdeu a posse não conclui (stale)',
  (test.mp(format($x$public.service_mp_inbox_finish(%L, 'done', 'velho')$x$, test.get('tk3')))->>'stale')::boolean
  and (test.mp_inbox('q1')).status = 'processing');
update public.payment_webhook_inbox set attempts = 8 where resource_id = 'q1';
select test.ok('8ª falha: item "failed" (não fica preso)',
  test.mp(format($x$public.service_mp_inbox_finish(%L, 'retry', null, 'MP fora')$x$, test.get('tk4')))->>'status' = 'failed'
  and (test.mp_inbox('q1')).lease_token is null);
call test.login('mpw.admin@t.local');
select test.ok('painel de saúde (MASTER) lista o item com falha',
  (public.admin_payment_webhook_health()->>'failed')::int = 1
  and public.admin_payment_webhook_health()->'needs_attention'->0->>'resource_id' = 'q1');
select test.ok('MASTER lê a fila pela política', (select count(*) from public.payment_webhook_inbox) = 1);
call test.login('mpw.owner.a@t.local');
select test.ok('lojista não lê a fila (RLS)', (select count(*) from public.payment_webhook_inbox) = 0);
call test.su();
select test.mp($x$public.service_mp_inbox_receive('q1')$x$);
select test.ok('nova notificação reativa o item "failed" com tentativas zeradas',
  (test.mp_inbox('q1')).status = 'pending' and (test.mp_inbox('q1')).attempts = 0);
select test.fails('resultado inválido na conclusão', format($q$ select test.mp($x$public.service_mp_inbox_finish(%L, 'talvez')$x$) $q$, gen_random_uuid()), '22023');
call test.login('mpw.admin@t.local');
select test.ok('MASTER recoloca o item na fila', public.admin_requeue_payment_webhook('q1')->>'status' = 'pending');
call test.su();
select test.ok('recolocação fica na auditoria (quem e qual item)',
  exists (select 1 from public.audit_logs where action = 'payment_webhook.requeue' and actor_user_id = test.uid('mpw.admin@t.local')
           and after->>'resource_id' = 'q1'));

-- ============================================================================================
-- 3. Renovação antecipada estornada: devolve só o período desta cobrança
-- ============================================================================================
update public.subscriptions set status = 'active', trial_ends_at = null, current_period_start = now() - interval '10 days',
       current_period_end = now() + interval '20 days', provider = 'mercadopago'
 where tenant_id = test.get('mpw_A')::uuid and is_current;
insert into test.ctx values ('A_end', (test.mp_sub('mpw_A')).current_period_end::text);
with c as (
  insert into public.billing_checkouts(tenant_id, subscription_id, kind, plan_version_id, billing_cycle, amount, provider)
  select s.tenant_id, s.id, 'renewal', s.plan_version_id, s.billing_cycle, s.contracted_price, 'mercadopago'
    from public.subscriptions s where s.tenant_id = test.get('mpw_A')::uuid and s.is_current
  returning id)
insert into test.ctx select 'ck_ren', c.id::text from c;
select test.ok('renovação antecipada aprovada estende o período',
  test.mp(format($x$public.service_apply_checkout(%L, 'approved', 'pay-ren-1', 99999, '{}')$x$, test.get('ck_ren')))->>'status' = 'renewed'
  and (test.mp_sub('mpw_A')).current_period_end > test.get('A_end')::timestamptz + interval '27 days');
insert into test.ctx values ('A_ev', test.mp_events('mpw_A')::text);
insert into test.ctx values ('A_rev', test.mp(format($x$public.service_apply_checkout(%L, 'refunded', 'pay-ren-1', null, '{}')$x$, test.get('ck_ren')))::text);
select test.ok('estorno da renovação antecipada: período anterior preservado, assinatura continua ativa',
  test.get('A_rev')::jsonb->>'subscription' = 'period_reverted'
  and (test.mp_sub('mpw_A')).status = 'active'
  and abs(extract(epoch from (test.mp_sub('mpw_A')).current_period_end - test.get('A_end')::timestamptz)) < 1
  and (select status from public.billing_checkouts where id = test.get('ck_ren')::uuid) = 'refunded');
select test.ok('estorno repetido: already_reversed, nenhum evento novo',
  test.mp(format($x$public.service_apply_checkout(%L, 'refunded', 'pay-ren-1', null, '{}')$x$, test.get('ck_ren')))->>'status' = 'already_reversed'
  and test.mp_events('mpw_A') = test.get('A_ev')::bigint + 1);
select test.ok('"aprovado" depois do estorno: ignorado, período não volta a ser estendido',
  test.mp(format($x$public.service_apply_checkout(%L, 'approved', 'pay-ren-1', 99999, '{}')$x$, test.get('ck_ren')))->>'reason' = 'approved_after_reversal'
  and abs(extract(epoch from (test.mp_sub('mpw_A')).current_period_end - test.get('A_end')::timestamptz)) < 1);

-- ============================================================================================
-- 4. Estorno respeita o estado atual (assinatura já suspensa pelo MASTER)
-- ============================================================================================
update public.subscriptions set status = 'past_due', trial_ends_at = null, current_period_start = now() - interval '35 days',
       current_period_end = now() - interval '5 days', grace_until = now() + interval '2 days', provider = 'mercadopago'
 where tenant_id = test.get('mpw_B')::uuid and is_current;
with c as (
  insert into public.billing_checkouts(tenant_id, subscription_id, kind, plan_version_id, billing_cycle, amount, provider)
  select s.tenant_id, s.id, 'renewal', s.plan_version_id, s.billing_cycle, s.contracted_price, 'mercadopago'
    from public.subscriptions s where s.tenant_id = test.get('mpw_B')::uuid and s.is_current
  returning id)
insert into test.ctx select 'ck_b', c.id::text from c;
select test.mp(format($x$public.service_apply_checkout(%L, 'approved', 'pay-b-1', 99999, '{}')$x$, test.get('ck_b')));
select test.ok('renovação em atraso aprovada: ativa', (test.mp_sub('mpw_B')).status = 'active');
update public.subscriptions set status = 'suspended' where tenant_id = test.get('mpw_B')::uuid and is_current;
insert into test.ctx values ('B_rev', test.mp(format($x$public.service_apply_checkout(%L, 'charged_back', 'pay-b-1', null, '{}')$x$, test.get('ck_b')))::text);
select test.ok('chargeback com assinatura já suspensa: estado mantido, resultado diz "unchanged"',
  test.get('B_rev')::jsonb->>'subscription' = 'unchanged' and (test.mp_sub('mpw_B')).status = 'suspended'
  and (select raw->>'reversal' from public.billing_checkouts where id = test.get('ck_b')::uuid) = 'charged_back');
select test.ok('evento "payment_charged_back" registrado sem mudar o status',
  exists (select 1 from public.subscription_events where tenant_id = test.get('mpw_B')::uuid and type = 'payment_charged_back'
           and from_status = 'suspended' and to_status = 'suspended'));
select test.fails('tipo de reversão inválido', format($q$ select private.apply_checkout_reversed(%L, 'partial', 'x', '{}') $q$, test.get('ck_b')), '22023');
select test.fails('cobrança inexistente', $q$ select private.apply_checkout_reversed(gen_random_uuid(), 'refunded', 'x', '{}') $q$, 'P0002');
select test.ok('histórico preservado: nenhuma cobrança ou assinatura apagada',
  (select count(*) from public.billing_checkouts where id in (test.get('ck_ren')::uuid, test.get('ck_b')::uuid)) = 2
  and (select count(*) from public.subscriptions where tenant_id in (test.get('mpw_A')::uuid, test.get('mpw_B')::uuid)) = 2);

-- ============================================================================================
-- 5. Correções da revisão pré-merge (P4, P5, P6, P9)
-- ============================================================================================
select test.ok('P9 sequência da fila sem USAGE/UPDATE para anon e authenticated',
  not has_sequence_privilege('anon', 'public.payment_webhook_inbox_id_seq', 'usage')
  and not has_sequence_privilege('authenticated', 'public.payment_webhook_inbox_id_seq', 'usage')
  and not has_sequence_privilege('authenticated', 'public.payment_webhook_inbox_id_seq', 'update'));
select test.ok('P9 política da fila avalia o administrador uma vez por consulta ((select ...))',
  (select qual from pg_policies where tablename = 'payment_webhook_inbox' and policyname = 'payment_webhook_inbox_admin')
    ilike '%select private.is_platform_admin()%');

-- P4: evento terminado em erro é reaberto ao recolocar; evento com sucesso não
select test.mp($x$public.service_mp_inbox_receive('q4')$x$);
insert into test.ctx values ('tk_q4', test.mp($x$public.service_mp_inbox_claim('q4', 1, 60)$x$)->0->>'token');
insert into test.ctx values ('ev_q4', test.mp(format($x$public.service_mp_event_begin(%L, 'payment:q4:approved', '{}')$x$, test.get('tk_q4')))->>'id');
select test.mp(format($x$public.service_mp_inbox_finish(%L, 'done', 'erro: Valor pago inferior', null, %s, 'payment:q4:approved')$x$,
  test.get('tk_q4'), test.get('ev_q4')));
select test.ok('P4 pré-condição: evento concluído com erro', (select processed_at is not null and result like 'erro:%'
  from public.payment_webhook_events where id = test.get('ev_q4')::bigint));
call test.login('mpw.admin@t.local');
select test.ok('P4 recolocar reabre o evento com erro', (public.admin_requeue_payment_webhook('q4')->>'reopened_event')::boolean);
call test.su();
select test.ok('P4 evento reaberto (processed_at nulo) e item pendente', (select processed_at is null from public.payment_webhook_events where id = test.get('ev_q4')::bigint)
  and (test.mp_inbox('q4')).status = 'pending');
update public.payment_webhook_events set processed_at = now(), result = '{"status":"activated"}' where id = test.get('ev_q4')::bigint;
call test.login('mpw.admin@t.local');
select test.ok('P4 evento concluído com sucesso não é reaberto', not (public.admin_requeue_payment_webhook('q4')->>'reopened_event')::boolean);
call test.su();
select test.ok('P4 continua concluído', (select processed_at is not null from public.payment_webhook_events where id = test.get('ev_q4')::bigint));

-- P6: assinatura feita durante o teste grátis volta a ser teste no estorno
insert into auth.users(email) values ('mpw.owner.c@t.local');
call test.login('mpw.owner.c@t.local');
insert into test.ctx values ('mpw_C', public.create_tenant('Webhook C', 'webhook-c', '41999996003', 'pro', 'restaurante')::text);
call test.su();
insert into test.ctx values ('C_trial', (test.mp_sub('mpw_C')).trial_ends_at::text);
with c as (
  insert into public.billing_checkouts(tenant_id, subscription_id, kind, plan_version_id, billing_cycle, amount, provider)
  select s.tenant_id, s.id, 'trial_conversion', s.plan_version_id, 'monthly', 10, 'mercadopago'
    from public.subscriptions s where s.tenant_id = test.get('mpw_C')::uuid and s.is_current
  returning id)
insert into test.ctx select 'ck_c', c.id::text from c;
select test.ok('P6 pré-condição: assinatura no teste aprovada, período pago começa no fim do teste',
  test.mp(format($x$public.service_apply_checkout(%L, 'approved', 'pay-c-1', 10, '{}')$x$, test.get('ck_c')))->>'status' = 'activated'
  and (test.mp_sub('mpw_C')).status = 'active'
  and abs(extract(epoch from (test.mp_sub('mpw_C')).current_period_start - test.get('C_trial')::timestamptz)) < 1);
insert into test.ctx values ('C_rev', test.mp(format($x$public.service_apply_checkout(%L, 'refunded', 'pay-c-1', null, '{}')$x$, test.get('ck_c')))::text);
select test.ok('P6 estorno: volta a ser teste até o fim original, sem suspender',
  test.get('C_rev')::jsonb->>'subscription' = 'trial_restored' and (test.mp_sub('mpw_C')).status = 'trialing'
  and abs(extract(epoch from (test.mp_sub('mpw_C')).trial_ends_at - test.get('C_trial')::timestamptz)) < 1
  and private.subscription_is_valid(test.mp_sub('mpw_C')));
select test.ok('P6 evento registrado de active para trialing',
  exists (select 1 from public.subscription_events where tenant_id = test.get('mpw_C')::uuid and type = 'payment_refunded'
           and from_status = 'active' and to_status = 'trialing'));

-- P5: painel conta e lista os casos em revisão e as sugestões de revisão
call test.login('mpw.admin@t.local');
select test.ok('P5 painel traz needs_review_30d, needs_review e review_suggested_30d',
  public.admin_payment_webhook_health() ?& array['needs_review_30d', 'needs_review', 'review_suggested_30d']
  and (public.admin_payment_webhook_health()->>'needs_review_30d')::int >= 1
  and public.admin_payment_webhook_health()->'needs_review'->0 ?& array['reason', 'tenant_id', 'checkout_id']);
call test.su();

call test.su();
select count(*) from test.results;
