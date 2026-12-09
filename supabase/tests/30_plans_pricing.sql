-- =============================================================================
-- ORDENA — Planos, descontos, upgrade/reativação e bloqueio por estado (migration 0021).
-- Roda depois de 10_security_and_engine.sql e 20_whatsapp.sql, no banco LOCAL descartável do test:db.
-- Usa só lojas de simulação (is_test) criadas aqui e a loja A dos testes anteriores. Nunca a morge.
-- =============================================================================
\set ON_ERROR_STOP 1
set client_min_messages = warning;
call test.su();

-- Trava: aborta se não for o banco descartável do test:db ou se houver qualquer sinal de dados reais.
do $$
begin
  if current_database() <> 'ordena_test'
     or exists (select 1 from public.tenants where slug = 'morge' or id = '2ea6de69-6406-473a-b9bf-fef3956b01e7')
     or exists (select 1 from auth.users where email not like '%@t.local') then
    raise exception 'ABORTADO: 30_plans_pricing.sql só roda no banco local descartável (dados reais detectados)';
  end if;
end $$;

create function test.pid(p_code text) returns uuid language sql stable as
  $$ select id from public.plans where code = p_code $$;
create function test.vid(p_code text) returns uuid language sql stable as
  $$ select current_version_id from public.plans where code = p_code $$;
create function test.price(p_code text, p_cycle text) returns numeric language sql stable security definer as
  $$ select round(private.version_price(test.vid(p_code), p_cycle), 2) $$;
create function test.sub(p_t text) returns public.subscriptions language sql stable security definer as
  $$ select * from public.subscriptions where tenant_id = test.get(p_t)::uuid and is_current $$;
grant execute on all functions in schema test to anon, authenticated;

-- ===========================================================================
-- 1. Decomposição do preço (valor original, desconto anual, promoção, final)
-- ===========================================================================
select test.ok('BASIC anual: original 958,80', (private.price_breakdown(test.vid('basic'), 'yearly')->>'list_price')::numeric = 958.80);
select test.ok('BASIC anual: desconto 143,80 (15%)', (private.price_breakdown(test.vid('basic'), 'yearly')->>'yearly_discount')::numeric = 143.80
               and (private.price_breakdown(test.vid('basic'), 'yearly')->>'yearly_discount_pct')::numeric = 15.0);
select test.ok('BASIC anual: final 815 e 67,92/mês', (private.price_breakdown(test.vid('basic'), 'yearly')->>'final_price')::numeric = 815
               and (private.price_breakdown(test.vid('basic'), 'yearly')->>'monthly_equivalent')::numeric = 67.92);
-- (o 10_security publica uma versão 3 do PRO a R$ 199,90 neste banco; por isso a regra geral usa a versão vigente)
select test.ok('anual de todos os planos: original = 12 × mensal; desconto = original − anual; final = anual',
  (select bool_and((private.price_breakdown(v.id, 'yearly')->>'list_price')::numeric = round(v.price_monthly * 12, 2)
               and (private.price_breakdown(v.id, 'yearly')->>'yearly_discount')::numeric = round(v.price_monthly * 12, 2) - v.price_yearly
               and (private.price_breakdown(v.id, 'yearly')->>'final_price')::numeric = v.price_yearly)
     from public.plans p join public.plan_versions v on v.id = p.current_version_id where p.code in ('basic','pro','master')));
select test.ok('MASTER anual: 2.998,80 − 449,80 = 2.549', (private.price_breakdown(test.vid('master'), 'yearly')->>'yearly_discount')::numeric = 449.80
               and (private.price_breakdown(test.vid('master'), 'yearly')->>'final_price')::numeric = 2549);
select test.ok('mensal: sem desconto, final = preço mensal', (select bool_and((private.price_breakdown(test.vid(c), 'monthly')->>'yearly_discount')::numeric = 0
               and (private.price_breakdown(test.vid(c), 'monthly')->>'final_price')::numeric = (select price_monthly from public.plan_versions where id = test.vid(c)))
               from unnest(array['basic','pro','master']) c));
select test.ok('final da decomposição = preço cobrado (version_price) em todos os planos e ciclos',
  (select bool_and((private.price_breakdown(test.vid(c), y)->>'final_price')::numeric = round(private.version_price(test.vid(c), y), 2))
     from unnest(array['basic','pro','master']) c, unnest(array['monthly','yearly']) y));

-- promoção aplicada por cima do anual (plano de teste não público, só neste banco)
call test.login('platform@t.local');
insert into test.ctx values ('pp_PROMO', public.admin_create_plan('promoteste', 'Promo Teste', 'só teste', 100, 1000, 3)::text);
call test.su();
insert into test.ctx values ('pp_PROMOV', (select id::text from public.plan_versions where plan_id = test.get('pp_PROMO')::uuid));
update public.plan_versions set promo_discount_pct = 10 where id = test.get('pp_PROMOV')::uuid;
select test.ok('promo anual: original 1.200, anual −200, promo −100, final 900',
  (private.price_breakdown(test.get('pp_PROMOV')::uuid, 'yearly') @> '{"list_price":1200,"yearly_discount":200,"promo_discount":100,"final_price":900}'::jsonb));
select test.ok('promo mensal: 100 − 10 = 90',
  (private.price_breakdown(test.get('pp_PROMOV')::uuid, 'monthly') @> '{"list_price":100,"yearly_discount":0,"promo_discount":10,"final_price":90}'::jsonb));

-- ===========================================================================
-- 2. Assinar durante o teste: período pago começa no fim do teste
-- ===========================================================================
call test.login('platform@t.local');
insert into test.ctx values ('pp_T1', public.sim_create_tenant('Conversão no teste', 'basic')::text);
select test.ok('loja nova em teste', (test.sub('pp_T1')).status = 'trialing' and (test.sub('pp_T1')).trial_ends_at > now() + interval '2 days');
select test.ok('escolher plano no teste continua grátis (trial_change)',
  public.quote_plan_change(test.get('pp_T1')::uuid, test.pid('pro'), 'monthly')->>'kind' = 'trial_change');
insert into test.ctx values ('pp_q1', public.quote_plan_change(test.get('pp_T1')::uuid, test.pid('pro'), 'monthly', true)::text);
select test.ok('assinar no teste: kind trial_conversion, cobra o preço cheio do PRO', test.get('pp_q1')::jsonb->>'kind' = 'trial_conversion'
               and (test.get('pp_q1')::jsonb->>'amount')::numeric = test.price('pro', 'monthly'));
select test.ok('assinar no teste: vale no fim do teste', (test.get('pp_q1')::jsonb->>'effective_at')::timestamptz = (test.sub('pp_T1')).trial_ends_at);
select test.ok('assinar no teste: próxima renovação = fim do teste + 1 mês',
  (test.get('pp_q1')::jsonb#>>'{next_charge,at}')::timestamptz = (test.sub('pp_T1')).trial_ends_at + interval '1 month'
  and (test.get('pp_q1')::jsonb#>>'{next_charge,amount}')::numeric = test.price('pro', 'monthly'));
select test.ok('cotação lista os recursos ganhos (CRM, cupons)', test.get('pp_q1')::jsonb#>'{changes,gained}' @> '[{"key":"crm"},{"key":"coupons"}]'::jsonb);
select test.ok('cotação lista limite de produtos 80 → 300', test.get('pp_q1')::jsonb#>'{changes,limits}' @> '[{"key":"max_products","from":80,"to":300}]'::jsonb);

insert into test.ctx values ('pp_T1end', (test.sub('pp_T1')).trial_ends_at::text);
insert into test.ctx values ('pp_r1', public.request_plan_change(test.get('pp_T1')::uuid, test.pid('pro'), 'monthly', true, test.price('pro', 'monthly'))::text);
select test.ok('pedido cria cobrança trial_conversion pendente', test.get('pp_r1')::jsonb->>'requires_payment' = 'true'
  and (select kind from public.billing_checkouts where id = (test.get('pp_r1')::jsonb->>'checkout_id')::uuid) = 'trial_conversion');
select test.ok('antes do pagamento: segue em teste no BASIC', (test.sub('pp_T1')).status = 'trialing' and not private.has_feature(test.get('pp_T1')::uuid, 'crm'));
select public.sim_approve_checkout((test.get('pp_r1')::jsonb->>'checkout_id')::uuid);
select test.ok('pago: PRO ativo e CRM liberado na hora', (test.sub('pp_T1')).status = 'active' and private.has_feature(test.get('pp_T1')::uuid, 'crm'));
select test.ok('período pago começa no fim do teste (dias grátis preservados)',
  (test.sub('pp_T1')).current_period_start = test.get('pp_T1end')::timestamptz
  and (test.sub('pp_T1')).current_period_end = test.get('pp_T1end')::timestamptz + interval '1 month');
select test.ok('evento subscribed_during_trial registrado', exists (select 1 from public.subscription_events
  where tenant_id = test.get('pp_T1')::uuid and type = 'subscribed_during_trial'));
select test.ok('rotina de assinaturas não mexe na assinatura com início futuro',
  private.process_subscriptions(test.get('pp_T1')::uuid) = 0 and (test.sub('pp_T1')).status = 'active');

-- anual
insert into test.ctx values ('pp_T2', public.sim_create_tenant('Conversão anual', 'basic')::text);
insert into test.ctx values ('pp_T2end', (test.sub('pp_T2')).trial_ends_at::text);
insert into test.ctx values ('pp_r2', public.request_plan_change(test.get('pp_T2')::uuid, test.pid('pro'), 'yearly', true)::text);
select test.ok('assinar anual no teste cobra 1.529', (test.get('pp_r2')::jsonb->>'amount')::numeric = 1529);
select public.sim_approve_checkout((test.get('pp_r2')::jsonb->>'checkout_id')::uuid);
select test.ok('anual: fim do teste + 1 ano', (test.sub('pp_T2')).current_period_end = test.get('pp_T2end')::timestamptz + interval '1 year'
  and (test.sub('pp_T2')).contracted_price = 1529);

-- pago depois que o teste expirou: começa no pagamento (não no passado)
insert into test.ctx values ('pp_T3', public.sim_create_tenant('Conversão tardia', 'basic')::text);
insert into test.ctx values ('pp_r3', public.request_plan_change(test.get('pp_T3')::uuid, test.pid('pro'), 'monthly', true)::text);
select public.sim_time_travel(test.get('pp_T3')::uuid, 'trial_end');
select test.ok('teste expirou com a cobrança pendente', (test.sub('pp_T3')).status = 'expired');
select public.sim_approve_checkout((test.get('pp_r3')::jsonb->>'checkout_id')::uuid);
select test.ok('pago após expirar: ativa a partir do pagamento', (test.sub('pp_T3')).status = 'active'
  and (test.sub('pp_T3')).current_period_start between now() - interval '1 minute' and now() + interval '1 minute');

-- ===========================================================================
-- 3. Crédito maior que o preço novo vira dias extras
-- ===========================================================================
insert into test.ctx values ('pp_T4', public.sim_create_tenant('Crédito excedente', 'pro')::text);
insert into test.ctx values ('pp_r4', public.request_plan_change(test.get('pp_T4')::uuid, test.pid('pro'), 'yearly', true)::text);
select public.sim_approve_checkout((test.get('pp_r4')::jsonb->>'checkout_id')::uuid);
call test.su();
update public.subscriptions set current_period_start = now() - interval '1 day', current_period_end = now() + interval '1 year' - interval '1 day'
 where tenant_id = test.get('pp_T4')::uuid and is_current;
call test.login('platform@t.local');
insert into test.ctx values ('pp_q4', public.quote_plan_change(test.get('pp_T4')::uuid, test.pid('master'), 'monthly')::text);
select test.ok('PRO anual → MASTER mensal: upgrade sem cobrança', test.get('pp_q4')::jsonb->>'kind' = 'upgrade' and (test.get('pp_q4')::jsonb->>'amount')::numeric = 0);
select test.ok('crédito maior que o preço (≈ R$ 1.525)', (test.get('pp_q4')::jsonb->>'credit')::numeric between 1500 and 1529
  and (test.get('pp_q4')::jsonb->>'credit_leftover')::numeric = (test.get('pp_q4')::jsonb->>'credit')::numeric - 249.90);
select test.ok('sobra convertida em dias (≈ 5 meses de MASTER)', (test.get('pp_q4')::jsonb->>'bonus_days')::int between 140 and 170);
select test.ok('dias de bônus = sobra ÷ preço diário, para baixo', (test.get('pp_q4')::jsonb->>'bonus_days')::int
  = floor((test.get('pp_q4')::jsonb->>'credit_leftover')::numeric / (249.90 / (extract(epoch from (now() + interval '1 month') - now()) / 86400)))::int);
insert into test.ctx values ('pp_r4b', public.request_plan_change(test.get('pp_T4')::uuid, test.pid('master'), 'monthly', false, 0)::text);
select test.ok('aplicado na hora (sem cobrança)', test.get('pp_r4b')::jsonb->>'applied' = 'true' and (test.sub('pp_T4')).plan_id = test.pid('master'));
select test.ok('cobrança manual R$ 0 com os dias de bônus gravados', (select provider = 'manual' and amount = 0
   and bonus_days = (test.get('pp_q4')::jsonb->>'bonus_days')::int from public.billing_checkouts where id = (test.get('pp_r4b')::jsonb->>'checkout_id')::uuid));
select test.ok('período MASTER = 1 mês + dias de bônus', (test.sub('pp_T4')).current_period_end
  between now() + interval '1 month' + make_interval(days => (test.get('pp_q4')::jsonb->>'bonus_days')::int) - interval '1 minute'
      and now() + interval '1 month' + make_interval(days => (test.get('pp_q4')::jsonb->>'bonus_days')::int) + interval '1 minute');
select test.ok('evento upgraded registra bonus_days', exists (select 1 from public.subscription_events where tenant_id = test.get('pp_T4')::uuid
  and type = 'upgraded' and (payload->>'bonus_days')::int = (test.get('pp_q4')::jsonb->>'bonus_days')::int));

-- crédito menor que o preço: sem bônus, paga a diferença
select public.sim_time_travel(test.get('pp_T4')::uuid, 'mid_period');
call test.su();
update public.subscriptions set plan_id = test.pid('basic'), plan_version_id = test.vid('basic'), contracted_price = 79.90
 where tenant_id = test.get('pp_T4')::uuid and is_current;
call test.login('platform@t.local');
insert into test.ctx values ('pp_q5', public.quote_plan_change(test.get('pp_T4')::uuid, test.pid('pro'), 'monthly')::text);
select test.ok('BASIC mensal no meio do período → PRO: paga o preço − crédito, sem bônus',
  (test.get('pp_q5')::jsonb->>'bonus_days')::int = 0 and (test.get('pp_q5')::jsonb->>'credit')::numeric between 35 and 45
  and (test.get('pp_q5')::jsonb->>'amount')::numeric = test.price('pro', 'monthly') - (test.get('pp_q5')::jsonb->>'credit')::numeric);

-- ===========================================================================
-- 4. Trava do valor confirmado na tela
-- ===========================================================================
insert into test.ctx values ('pp_A5', (test.get('pp_q5')::jsonb->>'amount'));
insert into test.ctx values ('pp_r5', public.request_plan_change(test.get('pp_T4')::uuid, test.pid('pro'), 'monthly', false, test.get('pp_A5')::numeric)::text);
select test.ok('valor confirmado = valor cobrado', (select amount from public.billing_checkouts where id = (test.get('pp_r5')::jsonb->>'checkout_id')::uuid) = test.get('pp_A5')::numeric);
insert into test.ctx values ('pp_r5b', public.request_plan_change(test.get('pp_T4')::uuid, test.pid('pro'), 'monthly', false, test.get('pp_A5')::numeric - 0.03)::text);
select test.ok('diferença de centavos (≤ R$ 0,05): vale o valor exibido', (select amount from public.billing_checkouts
  where id = (test.get('pp_r5b')::jsonb->>'checkout_id')::uuid) = test.get('pp_A5')::numeric - 0.03);
select test.fails('valor exibido desatualizado (> R$ 0,05): recusa com quote_changed',
  format($$select public.request_plan_change(%L, %L, 'monthly', false, %s)$$, test.get('pp_T4'), test.pid('pro'), test.get('pp_A5')::numeric - 1), 'P0409');
select test.ok('recusa não cria nem cancela cobrança', (select status from public.billing_checkouts where id = (test.get('pp_r5b')::jsonb->>'checkout_id')::uuid) = 'pending');
select test.fails('valor esperado negativo', format($$select public.request_plan_change(%L, %L, 'monthly', false, -1)$$, test.get('pp_T4'), test.pid('pro')), '22023');

-- ===========================================================================
-- 5. Elegibilidade
-- ===========================================================================
call test.login('owner.a@t.local');
select test.fails('plano não público: loja real não cota', format($$select public.quote_plan_change(%L, %L)$$, test.get('A'), test.get('pp_PROMO')), '22023');
select test.fails('plano não público: loja real não contrata', format($$select public.request_plan_change(%L, %L)$$, test.get('A'), test.get('pp_PROMO')), '22023');
call test.login('attendant.a@t.local');
select test.fails('atendente não assina no teste', format($$select public.request_plan_change(%L, %L, 'monthly', true)$$, test.get('A'), test.pid('pro')), '42501');
call test.login('platform@t.local');
select test.fails('periodicidade inválida na cotação', format($$select public.quote_plan_change(%L, %L, 'weekly')$$, test.get('pp_T4'), test.pid('pro')), '22023');

-- ===========================================================================
-- 6. Bloqueio/liberação de CRM, cupons e produtos em cada estado (PRO)
-- ===========================================================================
insert into test.ctx values ('pp_T6', public.sim_create_tenant('Matriz de estados', 'pro')::text);
insert into test.ctx values ('pp_T6slug', (select slug from public.tenants where id = test.get('pp_T6')::uuid));
insert into public.products(tenant_id, name, price) values (test.get('pp_T6')::uuid, 'Produto matriz', 20);
insert into public.coupons(tenant_id, code, discount_type, discount_value) values (test.get('pp_T6')::uuid, 'MATRIZ10', 'percent', 10);
call test.su();
insert into public.customers(tenant_id, name, phone) values (test.get('pp_T6')::uuid, 'Cliente Matriz', '41999990001');
insert into public.customer_interactions(tenant_id, customer_id, type, content, created_by)
select test.get('pp_T6')::uuid, id, 'note', 'nota de teste', test.uid('platform@t.local') from public.customers where tenant_id = test.get('pp_T6')::uuid;

create function test.set_sub(p_status text, p_trial interval, p_end interval, p_grace interval) returns void
language sql as $$
  update public.subscriptions
     set status = p_status, trial_ends_at = now() + p_trial,
         current_period_start = case when p_end is null then null else now() + p_end - interval '1 month' end,
         current_period_end = now() + p_end, grace_until = now() + p_grace
   where tenant_id = test.get('pp_T6')::uuid and is_current;
$$;

-- executado como o lojista (role authenticated, RLS ativa)
create function test.check_state(p_label text, p_valid boolean) returns void language plpgsql as $$
declare t uuid := test.get('pp_T6')::uuid; v_ok boolean;
begin
  perform test.ok(p_label || ': CRM', private.has_feature(t, 'crm') = p_valid);
  perform test.ok(p_label || ': cupons', private.has_feature(t, 'coupons') = p_valid);
  perform test.ok(p_label || ': gestão de produtos', private.has_feature(t, 'product_management') = p_valid);
  perform test.ok(p_label || ': cardápio digital', private.has_feature(t, 'digital_menu') = p_valid);
  perform test.ok(p_label || ': cupons visíveis só se liberado',
    (select count(*) from public.coupons where tenant_id = t) = case when p_valid then 1 else 0 end);
  perform test.ok(p_label || ': interações de CRM visíveis só se liberado',
    (select count(*) from public.customer_interactions where tenant_id = t) = case when p_valid then 1 else 0 end);
  perform test.ok(p_label || ': produtos sempre preservados e legíveis', (select count(*) from public.products where tenant_id = t) = 1);
  begin
    insert into public.coupons(tenant_id, code, discount_type, discount_value) values (t, 'NOVO5', 'percent', 5);
    raise exception using errcode = 'T0001';
  exception when sqlstate 'T0001' then v_ok := true; when others then v_ok := false;
  end;
  perform test.ok(p_label || ': criar cupom só se liberado', v_ok = p_valid);
  begin
    insert into public.products(tenant_id, name, price) values (t, 'Produto novo', 10);
    raise exception using errcode = 'T0001';
  exception when sqlstate 'T0001' then v_ok := true; when others then v_ok := false;
  end;
  perform test.ok(p_label || ': criar produto só se liberado', v_ok = p_valid);
  perform test.ok(p_label || ': vitrine no ar só se liberado', (public.get_storefront(test.get('pp_T6slug')) is not null) = p_valid);
end $$;
grant execute on all functions in schema test to anon, authenticated;

select test.set_sub('trialing', interval '1 day', null, null);
call test.login('platform@t.local'); select test.check_state('teste válido', true); call test.su();
select test.set_sub('trialing', interval '-1 second', null, null);
call test.login('platform@t.local'); select test.check_state('teste vencido (antes da rotina)', false); call test.su();
select test.set_sub('active', null, interval '10 days', null);
call test.login('platform@t.local'); select test.check_state('ativo no período', true); call test.su();
select test.set_sub('active', null, interval '-1 day', interval '2 days');
call test.login('platform@t.local'); select test.check_state('ativo vencido em tolerância', true); call test.su();
select test.set_sub('active', null, interval '-1 day', null);
call test.login('platform@t.local'); select test.check_state('ativo vencido sem tolerância', false); call test.su();
select test.set_sub('past_due', null, interval '-1 day', interval '2 days');
call test.login('platform@t.local'); select test.check_state('em atraso dentro da tolerância', true); call test.su();
select test.set_sub('past_due', null, interval '-10 days', interval '-1 second');
call test.login('platform@t.local'); select test.check_state('em atraso com tolerância vencida', false); call test.su();
select test.set_sub('suspended', null, interval '-10 days', null);
call test.login('platform@t.local'); select test.check_state('suspenso', false); call test.su();
select test.set_sub('expired', interval '-1 day', null, null);
call test.login('platform@t.local'); select test.check_state('expirado', false); call test.su();
select test.set_sub('cancelled', null, interval '-1 day', null);
call test.login('platform@t.local'); select test.check_state('cancelado', false); call test.su();
select test.set_sub('active', null, interval '10 days', null);
call test.login('platform@t.local');
select public.admin_set_tenant_status(test.get('pp_T6')::uuid, 'suspended', 'Teste da matriz de estados');
select test.check_state('loja suspensa pela plataforma', false);
select public.admin_set_tenant_status(test.get('pp_T6')::uuid, 'active', 'Fim do teste da matriz');
call test.su();

-- downgrade efetivado PRO → BASIC: dados preservados, CRM e cupons bloqueados, cupom recusado no pedido
update public.subscriptions set plan_id = test.pid('basic'), plan_version_id = test.vid('basic'), contracted_price = 79.90
 where tenant_id = test.get('pp_T6')::uuid and is_current;
select test.ok('BASIC: cupom e interação continuam no banco', (select count(*) from public.coupons where tenant_id = test.get('pp_T6')::uuid) = 1
  and (select count(*) from public.customer_interactions where tenant_id = test.get('pp_T6')::uuid) = 1);
call test.login('platform@t.local');
select test.ok('BASIC: CRM e cupons bloqueados, cardápio no ar', not private.has_feature(test.get('pp_T6')::uuid, 'crm')
  and not private.has_feature(test.get('pp_T6')::uuid, 'coupons') and private.has_feature(test.get('pp_T6')::uuid, 'digital_menu'));
select test.ok('BASIC: cupons e CRM invisíveis ao lojista', (select count(*) from public.coupons where tenant_id = test.get('pp_T6')::uuid) = 0
  and (select count(*) from public.customer_interactions where tenant_id = test.get('pp_T6')::uuid) = 0);
insert into test.ctx values ('pp_items', (select jsonb_build_array(jsonb_build_object('product_id', id, 'quantity', 1))::text
                                          from public.products where tenant_id = test.get('pp_T6')::uuid limit 1));
call test.anon();
select test.fails('BASIC: cupom recusado no pedido da vitrine',
  format($$select public.quote_order(%L, %L::jsonb, 'pickup', null, 'MATRIZ10')$$, test.get('pp_T6slug'), test.get('pp_items')), 'P0403');
call test.su();

-- cotação de downgrade mostra o que se perde
call test.login('platform@t.local');
select test.ok('BASIC → PRO lista o que ganha', public.quote_plan_change(test.get('pp_T6')::uuid, test.pid('pro'))#>'{changes,gained}' @> '[{"key":"crm"}]'::jsonb);
call test.su();
update public.subscriptions set plan_id = test.pid('pro'), plan_version_id = test.vid('pro'), contracted_price = test.price('pro', 'monthly'),
       current_period_start = now() - interval '5 days', current_period_end = now() + interval '25 days'
 where tenant_id = test.get('pp_T6')::uuid and is_current;
call test.login('platform@t.local');
insert into test.ctx values ('pp_q6', public.quote_plan_change(test.get('pp_T6')::uuid, test.pid('basic'))::text);
select test.ok('PRO → BASIC: downgrade sem cobrança, vale no fim do período', test.get('pp_q6')::jsonb->>'kind' = 'downgrade'
  and (test.get('pp_q6')::jsonb->>'amount')::numeric = 0 and (test.get('pp_q6')::jsonb->>'effective_at')::timestamptz = (test.sub('pp_T6')).current_period_end);
select test.ok('PRO → BASIC lista o que perde e o limite com uso atual', test.get('pp_q6')::jsonb#>'{changes,lost}' @> '[{"key":"crm"},{"key":"coupons"}]'::jsonb
  and test.get('pp_q6')::jsonb#>'{changes,limits}' @> '[{"key":"max_products","from":300,"to":80,"used":1}]'::jsonb);
call test.su();

select count(*) from test.results;
