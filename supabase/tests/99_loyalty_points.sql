-- =============================================================================
-- ORDENA — Programa de pontos (migration 0039): regra por loja, livro-razão, crédito único por pedido entregue,
-- estorno, prêmios, resgate por cupom PTS- e brinde, ajuste, plano (recurso crm), RLS e LGPD.
-- Roda no banco LOCAL descartável do test:db, só com lojas criadas pelos testes. Nunca a morge.
-- =============================================================================
\set ON_ERROR_STOP 1
set client_min_messages = error;
call test.su();

do $$
begin
  if current_database() <> 'ordena_test'
     or exists (select 1 from public.tenants where slug = 'morge' or id = '2ea6de69-6406-473a-b9bf-fef3956b01e7')
     or exists (select 1 from auth.users where email not like '%@t.local') then
    raise exception 'ABORTADO: 99_loyalty_points.sql só roda no banco local descartável (dados reais detectados)';
  end if;
end $$;

-- 0. Aditiva e fechada ----------------------------------------------------------------------------
select test.ok('3 tabelas novas com RLS ligada',
  (select count(*) = 3 and bool_and(relrowsecurity) from pg_class
    where oid in ('public.loyalty_settings'::regclass, 'public.loyalty_rewards'::regclass, 'public.loyalty_ledger'::regclass)));
select test.ok('cliente só lê: sem inserir, alterar ou apagar direto',
  (select bool_and(not has_table_privilege('authenticated', t, 'insert') and not has_table_privilege('authenticated', t, 'update')
                   and not has_table_privilege('authenticated', t, 'delete') and not has_table_privilege('anon', t, 'select'))
     from unnest(array['public.loyalty_settings', 'public.loyalty_rewards', 'public.loyalty_ledger']) t));
select test.ok('visitante não executa as funções novas',
  not has_function_privilege('anon', 'public.loyalty_overview(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.loyalty_redeem(uuid, uuid)', 'execute')
  and not has_function_privilege('anon', 'public.loyalty_customer(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.loyalty_adjust(uuid, integer, text)', 'execute')
  and not has_function_privilege('anon', 'public.loyalty_cancel_redemption(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.loyalty_save_settings(uuid, boolean, numeric, numeric)', 'execute'));
select test.ok('funções internas fora do alcance do cliente',
  not has_function_privilege('authenticated', 'private.loyalty_balance(uuid, uuid)', 'execute')
  and not has_function_privilege('authenticated', 'private.loyalty_points_for(numeric, numeric, numeric, numeric)', 'execute'));
select test.ok('4 permissões novas, todas do recurso crm (sem recurso de plano novo)',
  (select count(*) = 4 and bool_and(feature_key = 'crm') from public.permissions where key like 'loyalty.%')
  and not exists (select 1 from public.feature_catalog where key ilike '%loyal%' or key ilike '%point%' or key ilike '%ponto%')
  and not exists (select 1 from public.plan_entitlements where feature_key ilike '%loyal%'));
select test.ok('só o modelo do gerente recebe as permissões novas',
  (select array_agg(distinct base_role) = array['manager'] from public.role_templates where permission_key like 'loyalty.%'));
select test.ok('cálculo: parte inteira de (subtotal - desconto) x taxa, com pedido mínimo',
  private.loyalty_points_for(80, 0, 1.5, 30) = 120 and private.loyalty_points_for(80, 10, 1, 0) = 70
  and private.loyalty_points_for(20, 0, 1, 30) = 0 and private.loyalty_points_for(10.99, 0, 1, 0) = 10
  and private.loyalty_points_for(5, 10, 1, 0) = 0);

-- 1. Cenário ------------------------------------------------------------------------------------
create function test.lp_order(p_tenant text, p_qty int, p_phone text default '41977776666', p_coupon text default null) returns uuid
language plpgsql security definer as $$
begin
  return public.create_manual_order(test.get(p_tenant)::uuid, 'Cliente Pontos', p_phone, 'pickup', 'cash',
    jsonb_build_array(jsonb_build_object('product_id', test.get(p_tenant || '_P'), 'quantity', p_qty)), null, null, null, null, p_coupon);
end $$;
create function test.lp_deliver(p_order uuid) returns void language plpgsql as $$
begin
  perform public.update_order_status(p_order, 'confirmed');
  perform public.update_order_status(p_order, 'ready');
  perform public.update_order_status(p_order, 'delivered');
end $$;
create function test.lp_bal(p_customer text) returns int language sql stable security definer as
  $$ select coalesce(sum(points), 0)::int from public.loyalty_ledger where customer_id = test.get(p_customer)::uuid $$;
create function test.lp_count(p_order text, p_kind text) returns bigint language sql stable security definer as
  $$ select count(*) from public.loyalty_ledger where order_id = test.get(p_order)::uuid and kind = p_kind $$;
create function test.lp_fp() returns text language sql stable security definer as $$
  select md5(coalesce((select string_agg(rp.role_id::text || rp.permission_key, '' order by rp.role_id, rp.permission_key) from public.role_permissions rp
                        where rp.tenant_id not in (test.get('lp_T')::uuid, test.get('lp_U')::uuid, test.get('lp_B')::uuid)), '')
          || coalesce((select string_agg(to_jsonb(c)::text, '' order by c.id) from public.coupons c
                        where c.tenant_id not in (test.get('lp_T')::uuid, test.get('lp_U')::uuid, test.get('lp_B')::uuid)), '')) $$;
grant execute on all functions in schema test to anon, authenticated;

insert into auth.users(email) values ('lp.owner@t.local'), ('lp.man@t.local'), ('lp.att@t.local'), ('lp.other@t.local'), ('lp.basic@t.local');
call test.login('lp.owner@t.local');
insert into test.ctx values ('lp_T', public.create_tenant('Pontos Pizzaria', 'pontos-pizzaria-db', '41999996001', 'pro', 'pizzaria')::text);
select public.add_member(test.get('lp_T')::uuid, 'lp.man@t.local', (select id from public.roles where tenant_id = test.get('lp_T')::uuid and key = 'manager'), 'Gerente');
select public.add_member(test.get('lp_T')::uuid, 'lp.att@t.local', (select id from public.roles where tenant_id = test.get('lp_T')::uuid and key = 'attendant'), 'Atendente');
call test.login('lp.other@t.local');
insert into test.ctx values ('lp_U', public.create_tenant('Outra Pontos', 'outra-pontos-db', '41999996002', 'pro', 'pizzaria')::text);
call test.login('lp.basic@t.local');
insert into test.ctx values ('lp_B', public.create_tenant('Basic Pontos', 'basic-pontos-db', '41999996003', 'basic', 'pizzaria')::text);
call test.su();
update public.tenant_settings set min_order_value = 0 where tenant_id in (test.get('lp_T')::uuid, test.get('lp_U')::uuid, test.get('lp_B')::uuid);
insert into test.ctx select k || '_P', null from unnest(array['lp_T', 'lp_U', 'lp_B']) k;
do $$
declare kk text; c uuid; p uuid;
begin
  foreach kk in array array['lp_T', 'lp_U', 'lp_B'] loop
    insert into public.categories(tenant_id, name) values (test.get(kk)::uuid, 'Pizzas') returning id into c;
    insert into public.products(tenant_id, category_id, name, price, is_active) values (test.get(kk)::uuid, c, 'Pizza', 40, true) returning id into p;
    update test.ctx set v = p::text where test.ctx.k = kk || '_P';
  end loop;
end $$;
insert into test.ctx values ('lp_fp0', test.lp_fp());
select test.ok('loja nova: o gerente recebe as 4 permissões pelo modelo',
  (select count(*) = 4 from public.role_permissions rp join public.roles r on r.id = rp.role_id
    where r.tenant_id = test.get('lp_T')::uuid and r.key = 'manager' and rp.permission_key like 'loyalty.%'));
select test.ok('atendente não recebe permissão de pontos',
  not exists (select 1 from public.role_permissions rp join public.roles r on r.id = rp.role_id
    where r.tenant_id = test.get('lp_T')::uuid and r.key = 'attendant' and rp.permission_key like 'loyalty.%'));

-- 2. Programa desligado: nada rende ------------------------------------------------------------------
call test.login('lp.att@t.local');
insert into test.ctx values ('lpo0', test.lp_order('lp_T', 2)::text);
select test.lp_deliver(test.get('lpo0')::uuid);
call test.su();
insert into test.ctx values ('lpcust', (select customer_id::text from public.orders where id = test.get('lpo0')::uuid));
select test.ok('pedido manual liga o cliente', test.get('lpcust') is not null);
select test.ok('programa desligado (padrão): pedido entregue não rende pontos', test.lp_count('lpo0', 'earn') = 0);

-- 3. Regra da loja --------------------------------------------------------------------------------
call test.login('lp.man@t.local');
select test.ok('sem regra salva: padrão desligado, 1 ponto por R$ 1',
  (public.loyalty_overview(test.get('lp_T')::uuid)->'settings') @> '{"enabled": false, "points_per_real": 1, "min_order_value": 0}');
call test.login('lp.att@t.local');
select test.fails('atendente não configura', format($$select public.loyalty_save_settings(%L, true, 1, 0)$$, test.get('lp_T')), '42501');
select test.fails('atendente não vê o programa', format($$select public.loyalty_overview(%L)$$, test.get('lp_T')), '42501');
call test.login('lp.other@t.local');
select test.fails('dono de outra loja não configura', format($$select public.loyalty_save_settings(%L, true, 1, 0)$$, test.get('lp_T')));
call test.login('lp.man@t.local');
select test.fails('taxa zero', format($$select public.loyalty_save_settings(%L, true, 0, 0)$$, test.get('lp_T')), '22023');
select test.fails('taxa acima de 100', format($$select public.loyalty_save_settings(%L, true, 101, 0)$$, test.get('lp_T')), '22023');
select test.fails('pedido mínimo negativo', format($$select public.loyalty_save_settings(%L, true, 1, -1)$$, test.get('lp_T')), '22023');
select test.ok('gerente liga: 1,5 ponto por R$ 1, mínimo R$ 30',
  public.loyalty_save_settings(test.get('lp_T')::uuid, true, 1.5, 30) @> '{"enabled": true, "points_per_real": 1.5, "min_order_value": 30}');
select test.ok('registra quando ligou e quem alterou',
  (select enabled_at is not null and updated_by = test.uid('lp.man@t.local') from public.loyalty_settings where tenant_id = test.get('lp_T')::uuid));
call test.su();
select test.ok('alteração da regra vai para a auditoria',
  exists (select 1 from public.audit_logs where entity = 'loyalty_settings' and tenant_id = test.get('lp_T')::uuid));

-- 4. Crédito único por pedido entregue -------------------------------------------------------------
call test.login('lp.att@t.local');
insert into test.ctx values ('lpoA', test.lp_order('lp_T', 2)::text), ('lpoB', test.lp_order('lp_T', 1)::text), ('lpoC', test.lp_order('lp_T', 1)::text);
select public.update_order_status(test.get('lpoA')::uuid, 'confirmed');
select test.ok('confirmado ainda não rende', test.lp_count('lpoA', 'earn') = 0);
select public.update_order_status(test.get('lpoA')::uuid, 'ready');
select public.update_order_status(test.get('lpoA')::uuid, 'delivered');
select test.ok('entregue: R$ 80 x 1,5 = 120 pontos, um lançamento', test.lp_count('lpoA', 'earn') = 1 and test.lp_bal('lpcust') = 120);
select test.fails('pedido entregue não muda de novo', format($$select public.update_order_status(%L, 'delivered')$$, test.get('lpoA')), '22023');
select test.lp_deliver(test.get('lpoB')::uuid);
select test.ok('R$ 40 acima do mínimo de R$ 30: rende 60', test.lp_count('lpoB', 'earn') = 1 and test.lp_bal('lpcust') = 180);
call test.login('lp.man@t.local');
select public.loyalty_save_settings(test.get('lp_T')::uuid, true, 1.5, 50);
call test.login('lp.att@t.local');
select test.lp_deliver(test.get('lpoC')::uuid);
select test.ok('pedido abaixo do mínimo (R$ 40 < R$ 50) não rende', test.lp_count('lpoC', 'earn') = 0 and test.lp_bal('lpcust') = 180);
call test.login('lp.man@t.local');
select public.loyalty_save_settings(test.get('lp_T')::uuid, true, 1.5, 30);
call test.su();
select test.fails('crédito duplicado no mesmo pedido é recusado pelo banco',
  format($$insert into public.loyalty_ledger(tenant_id, customer_id, kind, points, order_id) values (%L, %L, 'earn', 120, %L)$$,
    test.get('lp_T'), test.get('lpcust'), test.get('lpoA')), '23505');
select test.fails('crédito com sinal errado é recusado', format($$insert into public.loyalty_ledger(tenant_id, customer_id, kind, points) values (%L, %L, 'redeem', 10)$$,
    test.get('lp_T'), test.get('lpcust')), '23514');
call test.login('lp.man@t.local');
select test.fails('gerente não grava direto no livro-razão', format($$insert into public.loyalty_ledger(tenant_id, customer_id, kind, points, note) values (%L, %L, 'adjust', 999, 'x')$$,
    test.get('lp_T'), test.get('lpcust')), '42501');
select test.fails('gerente não apaga lançamentos', format($$delete from public.loyalty_ledger where tenant_id = %L$$, test.get('lp_T')), '42501');

-- 5. Estorno (pedido entregue que deixa de ser entregue: hoje só por correção direta no banco) --------------
call test.su();
update public.orders set status = 'cancelled' where id = test.get('lpoB')::uuid;
select test.ok('estorno de 60 pontos, um lançamento', test.lp_count('lpoB', 'reverse') = 1 and test.lp_bal('lpcust') = 120);
update public.orders set status = 'delivered' where id = test.get('lpoB')::uuid;
update public.orders set status = 'cancelled' where id = test.get('lpoB')::uuid;
select test.ok('voltar e cancelar de novo não credita nem estorna em dobro',
  test.lp_count('lpoB', 'earn') = 1 and test.lp_count('lpoB', 'reverse') = 1 and test.lp_bal('lpcust') = 120);
update public.orders set notes = 'x' where id = test.get('lpoA')::uuid;
select test.ok('outra mudança sem relação não mexe nos pontos', test.lp_bal('lpcust') = 120);

-- 6. Prêmios -------------------------------------------------------------------------------------------
call test.login('lp.att@t.local');
select test.fails('atendente não cria prêmio',
  format($$select public.loyalty_save_reward(%L, null, 'Desconto', null, 100, 'fixed', 10, 0, 30, true, 0)$$, test.get('lp_T')), '42501');
call test.login('lp.man@t.local');
select test.fails('nome curto', format($$select public.loyalty_save_reward(%L, null, 'D', null, 100, 'fixed', 10, 0, 30, true, 0)$$, test.get('lp_T')), '22023');
select test.fails('percentual acima de 100', format($$select public.loyalty_save_reward(%L, null, 'Metade', null, 100, 'percent', 150, 0, 30, true, 0)$$, test.get('lp_T')), '22023');
select test.fails('desconto fixo sem valor', format($$select public.loyalty_save_reward(%L, null, 'Desconto', null, 100, 'fixed', 0, 0, 30, true, 0)$$, test.get('lp_T')), '22023');
select test.fails('tipo inventado', format($$select public.loyalty_save_reward(%L, null, 'Desconto', null, 100, 'cashback', 10, 0, 30, true, 0)$$, test.get('lp_T')), '22023');
select test.fails('validade acima de 365 dias', format($$select public.loyalty_save_reward(%L, null, 'Desconto', null, 100, 'fixed', 10, 0, 400, true, 0)$$, test.get('lp_T')), '22023');
insert into test.ctx values
  ('lpR1', public.loyalty_save_reward(test.get('lp_T')::uuid, null, 'R$ 10 de desconto', null, 100, 'fixed', 10, 0, 30, true, 0)->>'id'),
  ('lpR2', public.loyalty_save_reward(test.get('lp_T')::uuid, null, 'Refrigerante grátis', 'Lata 350 ml', 50, 'gift', 99, 0, 30, true, 1)->>'id'),
  ('lpR3', public.loyalty_save_reward(test.get('lp_T')::uuid, null, 'Entrega grátis', null, 30, 'free_delivery', 0, 0, 7, false, 2)->>'id');
select test.ok('brinde e entrega grátis não guardam valor', (select value = 0 from public.loyalty_rewards where id = test.get('lpR2')::uuid)
  and (select value = 0 from public.loyalty_rewards where id = test.get('lpR3')::uuid));
select test.ok('editar prêmio', public.loyalty_save_reward(test.get('lp_T')::uuid, test.get('lpR1')::uuid, 'R$ 10 de desconto', 'No próximo pedido', 100, 'fixed', 10, 20, 30, true, 0)->>'description' = 'No próximo pedido');
call test.login('lp.other@t.local');
select test.fails('outra loja não edita o prêmio (não encontrado)',
  format($$select public.loyalty_save_reward(%L, %L, 'Invadido', null, 1, 'fixed', 99, 0, 30, true, 0)$$, test.get('lp_U'), test.get('lpR1')), 'PT404');
select test.ok('outra loja não vê prêmios, regra nem lançamentos',
  (select count(*) from public.loyalty_rewards) = 0 and (select count(*) from public.loyalty_settings) = 0 and (select count(*) from public.loyalty_ledger) = 0);
select test.fails('outra loja não lê o saldo do cliente', format($$select public.loyalty_customer(%L)$$, test.get('lpcust')));
select test.fails('outra loja não resgata', format($$select public.loyalty_redeem(%L, %L)$$, test.get('lpcust'), test.get('lpR1')));

-- 7. Resgate por cupom PTS- ------------------------------------------------------------------------------
call test.login('lp.att@t.local');
select test.fails('atendente sem permissão não resgata', format($$select public.loyalty_redeem(%L, %L)$$, test.get('lpcust'), test.get('lpR1')), '42501');
call test.login('lp.man@t.local');
select test.fails('prêmio desativado', format($$select public.loyalty_redeem(%L, %L)$$, test.get('lpcust'), test.get('lpR3')), '22023');
insert into test.ctx select 'lpred1', public.loyalty_redeem(test.get('lpcust')::uuid, test.get('lpR1')::uuid)::text;
select test.ok('resgate devolve código PTS-, validade e saldo (120 - 100 = 20)',
  (test.get('lpred1')::jsonb->>'coupon_code') ~ '^PTS-[0-9A-F]{8}$' and (test.get('lpred1')::jsonb->>'balance')::int = 20
  and (test.get('lpred1')::jsonb->>'expires_at')::timestamptz > now() + interval '29 days');
call test.su();
select test.ok('validade termina às 23:59:59 no fuso da loja',
  (((test.get('lpred1')::jsonb->>'expires_at')::timestamptz) at time zone
    (select coalesce(timezone, 'America/Sao_Paulo') from public.tenants where id = test.get('lp_T')::uuid))::time = '23:59:59');
select test.ok('cupom de uso único com as regras do prêmio',
  (select max_uses = 1 and used_count = 0 and is_active and discount_type = 'fixed' and discount_value = 10 and min_order_value = 20
     from public.coupons where code = test.get('lpred1')::jsonb->>'coupon_code' and tenant_id = test.get('lp_T')::uuid));
select test.ok('lançamento de resgate ligado ao cupom e ao prêmio',
  (select points = -100 and coupon_id = (test.get('lpred1')::jsonb->>'coupon_id')::uuid and reward_id = test.get('lpR1')::uuid
     from public.loyalty_ledger where id = (test.get('lpred1')::jsonb->>'entry_id')::uuid));
select test.ok('linha do tempo do CRM registra o resgate',
  exists (select 1 from public.customer_interactions where customer_id = test.get('lpcust')::uuid and type = 'coupon'
    and coupon_id = (test.get('lpred1')::jsonb->>'coupon_id')::uuid));
call test.login('lp.man@t.local');
select test.fails('saldo insuficiente', format($$select public.loyalty_redeem(%L, %L)$$, test.get('lpcust'), test.get('lpR1')), '22023');
call test.login('lp.att@t.local');
insert into test.ctx values ('lpoD', test.lp_order('lp_T', 1, '41977776666', test.get('lpred1')::jsonb->>'coupon_code')::text);
select test.ok('cupom PTS- vale no pedido (R$ 40 - R$ 10)', (select discount = 10 and total = 30 from public.orders where id = test.get('lpoD')::uuid));
select test.fails('cupom PTS- não vale duas vezes',
  format($$select test.lp_order('lp_T', 1, '41977776666', %L)$$, test.get('lpred1')::jsonb->>'coupon_code'), '22023');
call test.login('lp.man@t.local');
select test.fails('cupom já usado: resgate não pode ser desfeito',
  format($$select public.loyalty_cancel_redemption(%L)$$, test.get('lpred1')::jsonb->>'entry_id'), '22023');
call test.login('lp.att@t.local');
select test.lp_deliver(test.get('lpoD')::uuid);
select test.ok('pedido com desconto rende sobre o valor pago (R$ 30 x 1,5 = 45)', test.lp_count('lpoD', 'earn') = 1 and test.lp_bal('lpcust') = 65);

-- 8. Ajuste e brinde no balcão ------------------------------------------------------------------------------
call test.login('lp.att@t.local');
select test.fails('atendente não ajusta', format($$select public.loyalty_adjust(%L, 10, 'Cortesia')$$, test.get('lpcust')), '42501');
call test.login('lp.man@t.local');
select test.fails('ajuste sem motivo', format($$select public.loyalty_adjust(%L, 10, '  ')$$, test.get('lpcust')), '22023');
select test.fails('ajuste zero', format($$select public.loyalty_adjust(%L, 0, 'Cortesia')$$, test.get('lpcust')), '22023');
select test.fails('saldo não fica negativo', format($$select public.loyalty_adjust(%L, -66, 'Correção')$$, test.get('lpcust')), '22023');
select test.ok('ajuste com motivo', (public.loyalty_adjust(test.get('lpcust')::uuid, 35, 'Cortesia de aniversário')->>'balance')::int = 100);
insert into test.ctx select 'lpred2', public.loyalty_redeem(test.get('lpcust')::uuid, test.get('lpR2')::uuid)::text;
select test.ok('brinde: sem cupom, saldo 50', test.get('lpred2')::jsonb->>'coupon_code' is null and (test.get('lpred2')::jsonb->>'balance')::int = 50);
select test.ok('desfazer brinde devolve os pontos', (public.loyalty_cancel_redemption((test.get('lpred2')::jsonb->>'entry_id')::uuid)->>'balance')::int = 100);
select test.fails('não desfaz duas vezes', format($$select public.loyalty_cancel_redemption(%L)$$, test.get('lpred2')::jsonb->>'entry_id'), '22023');
insert into test.ctx select 'lpred3', public.loyalty_redeem(test.get('lpcust')::uuid, test.get('lpR1')::uuid)::text;
select test.ok('desfazer cupom não usado devolve os pontos',
  (public.loyalty_cancel_redemption((test.get('lpred3')::jsonb->>'entry_id')::uuid)->>'balance')::int = 100);
select test.ok('e desativa o cupom', not (select is_active from public.coupons where id = (test.get('lpred3')::jsonb->>'coupon_id')::uuid));
select test.fails('lançamento que não é resgate não se desfaz',
  format($$select public.loyalty_cancel_redemption((select id from public.loyalty_ledger where kind = 'adjust' limit 1))$$), 'PT404');

-- 9. Leitura no painel ----------------------------------------------------------------------------------------
select test.ok('extrato do cliente: saldo e lançamentos com número do pedido e cupom',
  (public.loyalty_customer(test.get('lpcust')::uuid)->>'balance')::int = 100
  and jsonb_array_length(public.loyalty_customer(test.get('lpcust')::uuid)->'entries') = (select count(*) from public.loyalty_ledger where customer_id = test.get('lpcust')::uuid)
  and exists (select 1 from jsonb_array_elements(public.loyalty_customer(test.get('lpcust')::uuid)->'entries') e
              where e->>'kind' = 'redeem' and (e->>'coupon_used')::boolean and e->>'coupon_code' like 'PTS-%')
  and jsonb_array_length(public.loyalty_customer(test.get('lpcust')::uuid)->'rewards') = 2);
select test.ok('resumo da loja: saldo em aberto e clientes com saldo',
  (public.loyalty_overview(test.get('lp_T')::uuid)->'stats'->>'outstanding')::int = 100
  and (public.loyalty_overview(test.get('lp_T')::uuid)->>'customers_with_balance')::int = 1
  and jsonb_array_length(public.loyalty_overview(test.get('lp_T')::uuid)->'rewards') = 3);

-- 10. Desligar: não rende, não resgata; histórico mantido -----------------------------------------------------------
select public.loyalty_save_settings(test.get('lp_T')::uuid, false, 1.5, 30);
call test.login('lp.att@t.local');
insert into test.ctx values ('lpoE', test.lp_order('lp_T', 2)::text);
select test.lp_deliver(test.get('lpoE')::uuid);
call test.login('lp.man@t.local');
select test.ok('desligado: pedido entregue não rende e o saldo continua', test.lp_count('lpoE', 'earn') = 0 and test.lp_bal('lpcust') = 100);
select test.fails('desligado: sem resgate', format($$select public.loyalty_redeem(%L, %L)$$, test.get('lpcust'), test.get('lpR1')), '22023');
select public.loyalty_save_settings(test.get('lp_T')::uuid, true, 1.5, 30);

-- 11. Plano BASIC: bloqueado também no banco ----------------------------------------------------------------------
call test.login('lp.basic@t.local');
select test.fails('BASIC não liga o programa', format($$select public.loyalty_save_settings(%L, true, 1, 0)$$, test.get('lp_B')));
select test.fails('BASIC não lê o programa', format($$select public.loyalty_overview(%L)$$, test.get('lp_B')));
call test.su();
insert into public.loyalty_settings(tenant_id, enabled) values (test.get('lp_B')::uuid, true);
call test.login('lp.basic@t.local');
insert into test.ctx values ('lpoBas', test.lp_order('lp_B', 2)::text);
select test.lp_deliver(test.get('lpoBas')::uuid);
call test.su();
select test.ok('BASIC: mesmo com regra ligada no banco, pedido entregue não rende', test.lp_count('lpoBas', 'earn') = 0);
-- downgrade simulado: a loja PRO perde o recurso crm por direito da loja; nada é apagado
insert into public.tenant_entitlements(tenant_id, feature_key, enabled, reason, granted_by) values (test.get('lp_T')::uuid, 'crm', false, 'teste de downgrade', test.uid('lp.owner@t.local'));
call test.login('lp.man@t.local');
select test.fails('sem o recurso crm: funções bloqueadas', format($$select public.loyalty_customer(%L)$$, test.get('lpcust')));
call test.login('lp.att@t.local');
insert into test.ctx values ('lpoF', test.lp_order('lp_T', 2)::text);
select test.lp_deliver(test.get('lpoF')::uuid);
call test.su();
select test.ok('sem o recurso: não rende, e os lançamentos continuam guardados', test.lp_count('lpoF', 'earn') = 0 and test.lp_bal('lpcust') = 100);
delete from public.tenant_entitlements where tenant_id = test.get('lp_T')::uuid and feature_key = 'crm';

-- 12. LGPD e isolamento ----------------------------------------------------------------------------------------------
call test.login('lp.owner@t.local');
select public.erase_customer(test.get('lpcust')::uuid);
call test.su();
select test.ok('excluir o cliente (LGPD) apaga os lançamentos dele', test.lp_bal('lpcust') = 0
  and not exists (select 1 from public.loyalty_ledger where customer_id = test.get('lpcust')::uuid));
select test.ok('cupons gerados continuam (sem dado pessoal) e prêmios intactos',
  exists (select 1 from public.coupons where code = test.get('lpred1')::jsonb->>'coupon_code') and (select count(*) from public.loyalty_rewards where tenant_id = test.get('lp_T')::uuid) = 3);
select test.ok('outras lojas, papéis e cupons intactos', test.lp_fp() = test.get('lp_fp0'));

select count(*) from test.results;
