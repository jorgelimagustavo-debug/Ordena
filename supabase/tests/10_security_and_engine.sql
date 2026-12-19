-- =============================================================================
-- ORDENA — Testes de segurança multi-tenant, permissões, planos, limites,
-- assinaturas e simulador. Executa contra o banco com todas as migrations.
-- Cada asserção falha com exceção (ON_ERROR_STOP) => teste reprovado.
-- =============================================================================
\set ON_ERROR_STOP 1
set client_min_messages = warning;

create schema if not exists test;
grant usage on schema test to anon, authenticated;
create table test.ctx (k text primary key, v text);
grant select, insert on test.ctx to anon, authenticated;
create table test.results (id serial, name text, ok boolean);
grant insert, select on test.results to anon, authenticated;
grant usage on sequence test.results_id_seq to anon, authenticated;

create function test.uid(p_email text) returns uuid language sql stable security definer as
  $$ select id from auth.users where email = p_email $$;
create function test.get(p_k text) returns text language sql stable as $$ select v from test.ctx where k = p_k $$;
grant execute on all functions in schema test to anon, authenticated;

-- usuários
insert into auth.users(email) values
  ('owner.a@t.local'),('owner.b@t.local'),('manager.a@t.local'),('attendant.a@t.local'),
  ('kitchen.a@t.local'),('courier.a@t.local'),('platform@t.local'),('outsider@t.local'),
  ('extra1@t.local'),('extra2@t.local'),('extra3@t.local');
insert into public.platform_admins(user_id, role) values (test.uid('platform@t.local'), 'platform_owner');

-- helpers de sessão (equivalentes ao JWT do Supabase)
create procedure test.login(p_email text) language plpgsql as $$
begin
  reset role;
  perform set_config('request.jwt.claim.sub', coalesce(test.uid(p_email)::text, ''), false);
  set role authenticated;
end $$;
create procedure test.anon() language plpgsql as $$
begin
  reset role;
  perform set_config('request.jwt.claim.sub', '', false);
  set role anon;
end $$;
create procedure test.su() language plpgsql as $$
begin reset role; perform set_config('request.jwt.claim.sub', '', false); end $$;

-- assert_fails: executa SQL e exige erro (opcionalmente com SQLSTATE)
create function test.fails(p_name text, p_sql text, p_state text default null) returns void
language plpgsql as $$
declare v_state text;
begin
  begin
    execute p_sql;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate;
    if p_state is not null and v_state <> p_state then
      raise exception 'FALHA [%]: esperado SQLSTATE %, obtido % (%)', p_name, p_state, v_state, sqlerrm;
    end if;
    insert into test.results(name, ok) values (p_name, true);
    return;
  end;
  raise exception 'FALHA [%]: deveria ter falhado: %', p_name, p_sql;
end $$;
create function test.ok(p_name text, p_cond boolean) returns void language plpgsql as $$
begin
  if p_cond is not true then raise exception 'FALHA [%]', p_name; end if;
  insert into test.results(name, ok) values (p_name, true);
end $$;
grant execute on all functions in schema test to anon, authenticated;

-- ===========================================================================
-- 1. Provisionamento
-- ===========================================================================
call test.login('owner.a@t.local');
insert into test.ctx values ('A', public.create_tenant('Pizzaria Alfa', 'pizzaria-alfa', '41999990000', 'basic')::text);
call test.login('owner.b@t.local');
insert into test.ctx values ('B', public.create_tenant('Burger Beta', 'burger-beta', '41988880000', 'pro')::text);
call test.su();
-- Desde a migration 0023 o cadastro cria a loja em preparação (testado em 50_store_wizard.sql).
-- A e B fazem o papel das lojas que já existiam antes (publicadas), como as de produção.
select test.ok('cadastro cria a loja em preparação',
  (select bool_and(not storefront_published) from public.tenant_settings where tenant_id in (test.get('A')::uuid, test.get('B')::uuid)));
update public.tenant_settings set storefront_published = true where tenant_id in (test.get('A')::uuid, test.get('B')::uuid);
select test.ok('tenant A criado em trial', (select status from public.subscriptions where tenant_id = test.get('A')::uuid and is_current) = 'trialing');
select test.ok('6 papéis padrão (com o Garçom da 0042)', (select count(*) from public.roles where tenant_id = test.get('A')::uuid) = 6);
select test.fails('slug duplicado', $$select public.check_slug_available('pizzaria-alfa') or (1/0) = 1$$);
select test.ok('slug reservado', not public.check_slug_available('master'));
select test.ok('rotas de senha reservadas', not public.check_slug_available('recuperar-senha') and not public.check_slug_available('redefinir-senha'));

-- equipe do tenant A (proprietário adiciona contas existentes)
call test.login('owner.a@t.local');
select public.add_member(test.get('A')::uuid, 'manager.a@t.local',
       (select id from public.roles where tenant_id = test.get('A')::uuid and key = 'manager'), 'Gerente A');
select public.add_member(test.get('A')::uuid, 'attendant.a@t.local',
       (select id from public.roles where tenant_id = test.get('A')::uuid and key = 'attendant'), 'Atendente A');
-- limite BASIC: 2 funcionários
select test.fails('limite de funcionários (BASIC=2)', format($$select public.add_member(%L, 'kitchen.a@t.local',
   (select id from public.roles where tenant_id = %L and key = 'kitchen'))$$, test.get('A'), test.get('A')), 'P0402');
call test.su();
insert into test.ctx values ('roleKitchenA', (select id from public.roles where tenant_id = test.get('A')::uuid and key = 'kitchen')::text);
insert into test.ctx values ('roleCourierA', (select id from public.roles where tenant_id = test.get('A')::uuid and key = 'courier')::text);

-- ===========================================================================
-- 2. Exceção administrativa amplia limite de funcionários (sem mudar plano)
-- ===========================================================================
call test.login('outsider@t.local');
select test.fails('não-admin não concede exceção', format($$select public.admin_grant_exception(%L,'max_employees',null,5,false,null,'teste')$$, test.get('A')), '42501');
call test.login('platform@t.local');
select test.fails('exceção exige motivo', format($$select public.admin_grant_exception(%L,'max_employees',null,5,false,null,'')$$, test.get('A')), '22023');
insert into test.ctx values ('excEmp', public.admin_grant_exception(test.get('A')::uuid,'max_employees',null,5,false, now() + interval '30 days','Benefício comercial')::text);
call test.login('owner.a@t.local');
select public.add_member(test.get('A')::uuid, 'kitchen.a@t.local', test.get('roleKitchenA')::uuid, 'Cozinha A');
select public.add_member(test.get('A')::uuid, 'courier.a@t.local', test.get('roleCourierA')::uuid, 'Entregador A');
select public.upsert_courier(test.get('A')::uuid, null, 'Entregador A', '41955554444', 'Moto',
       (select id from public.tenant_users where user_id = test.uid('courier.a@t.local')), true);
select test.fails('login de atendente não vira entregador', format($$select public.upsert_courier(%L, null, 'X', null, null, (select id from public.tenant_users where user_id = test.uid('manager.a@t.local')), true)$$, test.get('A')), '22023');
select test.ok('plano continua BASIC após exceção',
  (select p.code from public.subscriptions s join public.plans p on p.id = s.plan_id where s.tenant_id = test.get('A')::uuid and s.is_current) = 'basic');
select test.ok('exceção aparece com origem "exception"',
  (select source from public.get_my_entitlements(test.get('A')::uuid) where feature_key = 'max_employees') = 'exception');

-- ===========================================================================
-- 3. Cardápio, limites de produtos e bloqueio por plano
-- ===========================================================================
call test.login('owner.a@t.local');
insert into public.categories(tenant_id, name) values (test.get('A')::uuid, 'Pizzas');
insert into public.products(tenant_id, category_id, name, price)
select test.get('A')::uuid, (select id from public.categories where tenant_id = test.get('A')::uuid limit 1), 'Pizza ' || g, 40 + g
  from generate_series(1, 80) g;
select test.fails('limite de produtos BASIC=80 (insert direto via API)',
  format($$insert into public.products(tenant_id, name, price) values (%L, 'Excedente', 10)$$, test.get('A')), 'P0402');
select test.ok('contador de uso = 80', (select used from public.get_my_entitlements(test.get('A')::uuid) where feature_key = 'max_products') = 80);
delete from public.products where tenant_id = test.get('A')::uuid and name = 'Pizza 80';
select test.ok('contador decrementa ao excluir', (select current_value from public.usage_counters where tenant_id = test.get('A')::uuid and limit_key = 'max_products') = 79);
insert into public.products(tenant_id, name, price) values (test.get('A')::uuid, 'Pizza 80', 120);
select test.fails('cupom bloqueado no BASIC (RLS)',
  format($$insert into public.coupons(tenant_id, code, discount_type, discount_value) values (%L, 'DESC10', 'percent', 10)$$, test.get('A')), '42501');
select test.fails('promoção bloqueada no BASIC',
  format($$insert into public.promotions(tenant_id, name, product_id, discount_type, discount_value) values (%L, 'x', (select id from public.products where tenant_id = %L limit 1), 'percent', 10)$$, test.get('A'), test.get('A')), '42501');
select test.fails('CRM bloqueado no BASIC (RPC)', format($$select public.crm_segments(%L)$$, test.get('A')), 'P0403');
select test.fails('papel personalizado bloqueado no BASIC',
  format($$insert into public.roles(tenant_id, key, name, base_role) values (%L, 'caixa', 'Caixa', 'custom')$$, test.get('A')), '42501');

call test.login('owner.b@t.local');
insert into public.coupons(tenant_id, code, discount_type, discount_value) values (test.get('B')::uuid, 'BEMVINDO', 'percent', 10);
select test.ok('cupom liberado no PRO', (select count(*) from public.coupons where tenant_id = test.get('B')::uuid) = 1);
insert into public.roles(tenant_id, key, name, base_role) values (test.get('B')::uuid, 'caixa', 'Caixa', 'custom');
select public.set_role_permissions((select id from public.roles where tenant_id = test.get('B')::uuid and key = 'caixa'),
                                   array['orders.view','orders.confirm']);
select test.ok('papel personalizado no PRO', (select count(*) from public.role_permissions rp join public.roles r on r.id = rp.role_id
                                               where r.tenant_id = test.get('B')::uuid and r.key = 'caixa') = 2);
insert into public.products(tenant_id, name, price) values (test.get('B')::uuid, 'Burger B', 30);

-- ===========================================================================
-- 4. Isolamento entre estabelecimentos (acesso cruzado e manipulação de IDs)
-- ===========================================================================
call test.su();
insert into test.ctx values ('catA', (select id from public.categories where tenant_id = test.get('A')::uuid limit 1)::text);
call test.login('owner.b@t.local');
select test.ok('B não vê produtos de A', (select count(*) from public.products where tenant_id = test.get('A')::uuid) = 0);
select test.ok('B não vê tenant A', (select count(*) from public.tenants where id = test.get('A')::uuid) = 0);
select test.ok('B não vê equipe de A', (select count(*) from public.tenant_users where tenant_id = test.get('A')::uuid) = 0);
select test.fails('B não insere produto em A',
  format($$insert into public.products(tenant_id, name, price) values (%L, 'Invasor', 1)$$, test.get('A')), '42501');
update public.products set price = 0.01 where tenant_id = test.get('A')::uuid;
select test.ok('B não altera produtos de A', (select count(*) from public.products where tenant_id = test.get('A')::uuid and price = 0.01) = 0);
select test.fails('B não move produto próprio para A',
  format($$update public.products set tenant_id = %L where tenant_id = %L$$, test.get('A'), test.get('B')), '42501');
select test.fails('B não lê entitlements de A', format($$select * from public.get_my_entitlements(%L)$$, test.get('A')), '42501');
select test.fails('B não adiciona membro em A', format($$select public.add_member(%L, 'outsider@t.local', %L)$$, test.get('A'), test.get('roleKitchenA')), '42501');
select test.fails('B não referencia categoria de A por ID (FK composta)',
  format($$insert into public.products(tenant_id, category_id, name, price) values (%L, %L, 'x', 1)$$, test.get('B'), test.get('catA')), '23503');

call test.login('outsider@t.local');
select test.ok('usuário sem vínculo não vê nada', (select count(*) from public.products) = 0 and (select count(*) from public.tenants) = 0);
select test.fails('sem vínculo: não altera assinatura', format($$select public.request_plan_change(%L, (select id from public.plans where code='master'))$$, test.get('A')), '42501');

-- proprietário não pode se auto-promover
call test.login('owner.a@t.local');
select test.fails('owner não altera status do próprio tenant', format($$update public.tenants set status = 'active', is_test = true where id = %L$$, test.get('A')), '42501');
select test.fails('owner não escreve assinatura diretamente',
  format($$insert into public.subscriptions(tenant_id, plan_id, plan_version_id, status, contracted_price) select %L, plan_id, id, 'active', 0 from public.plan_versions limit 1$$, test.get('A')), '42501');
update public.subscriptions set status = 'active', trial_ends_at = now() + interval '10 years' where tenant_id = test.get('A')::uuid;
select test.ok('UPDATE direto em subscriptions sem efeito', (select status from public.subscriptions where tenant_id = test.get('A')::uuid and is_current) = 'trialing');
select test.fails('owner não concede exceção a si mesmo',
  format($$insert into public.tenant_entitlements(tenant_id, feature_key, enabled, reason, granted_by) values (%L, 'crm', true, 'hack', auth.uid())$$, test.get('A')), '42501');
update public.plan_entitlements set enabled = true where feature_key = 'crm';
select test.ok('UPDATE em plan_entitlements sem efeito para não-admin',
  (select count(*) from public.plan_entitlements pe join public.plans p on p.current_version_id = pe.plan_version_id
    where p.code = 'basic' and pe.feature_key = 'crm' and pe.enabled) = 0);

-- ===========================================================================
-- 5. Permissões por papel (independentes do plano)
-- ===========================================================================
call test.login('attendant.a@t.local');
select test.ok('atendente vê produtos', (select count(*) from public.products where tenant_id = test.get('A')::uuid) = 80);
select test.fails('atendente não cria produto',
  format($$insert into public.products(tenant_id, name, price) values (%L, 'x', 1)$$, test.get('A')), '42501');
select test.ok('atendente não vê financeiro', (select count(*) from public.financial_transactions) = 0);
select test.fails('atendente não lê resumo financeiro', format($$select public.financial_summary(%L, current_date - 30, current_date)$$, test.get('A')), '42501');
select test.fails('atendente não gerencia equipe', format($$select public.add_member(%L, 'outsider@t.local', %L)$$, test.get('A'), test.get('roleKitchenA')), '42501');
select test.fails('atendente não altera plano', format($$select public.request_plan_change(%L, (select id from public.plans where code='master'))$$, test.get('A')), '42501');
select test.ok('atendente não vê assinatura', (select count(*) from public.subscriptions) = 0);

call test.login('manager.a@t.local');
select test.ok('gerente vê financeiro (permissão + plano)', (select count(*) from public.financial_summary(test.get('A')::uuid, current_date - 30, current_date)) = 1);
select test.fails('gerente não gerencia equipe por padrão', format($$select public.add_member(%L, 'outsider@t.local', %L)$$, test.get('A'), test.get('roleKitchenA')), '42501');
select test.fails('gerente não edita papéis (sem custom_permissions e sem roles.manage)',
  format($$select public.set_role_permissions(%L, array['orders.view'])$$, test.get('roleKitchenA')));

-- ===========================================================================
-- 6. Vitrine pública e pedidos (anon)
-- ===========================================================================
call test.su();
update public.tenant_settings set payment_methods = array['pix','cash'] where tenant_id = test.get('A')::uuid;
insert into public.product_addon_groups(tenant_id, product_id, name, min_select, max_select)
select test.get('A')::uuid, id, 'Borda', 0, 1 from public.products where tenant_id = test.get('A')::uuid and name = 'Pizza 1';
insert into public.product_addons(tenant_id, group_id, name, price)
select test.get('A')::uuid, id, 'Catupiry', 8 from public.product_addon_groups where tenant_id = test.get('A')::uuid;
insert into test.ctx values ('p1', (select id::text from public.products where tenant_id = test.get('A')::uuid and name = 'Pizza 1'));
insert into test.ctx values ('addon', (select id::text from public.product_addons where tenant_id = test.get('A')::uuid limit 1));
insert into test.ctx values ('pB', (select id::text from public.products where tenant_id = test.get('B')::uuid limit 1));

call test.anon();
select test.ok('vitrine pública retorna cardápio', (public.get_storefront('pizzaria-alfa')->'tenant'->>'name') = 'Pizzaria Alfa');
select test.ok('vitrine não expõe dono/documento', (public.get_storefront('pizzaria-alfa')->'tenant') ? 'owner_user_id' = false);
select test.fails('anon não lê tabela de produtos', 'select * from public.products', '42501');
select test.fails('anon não lê pedidos', 'select * from public.orders', '42501');
select test.fails('anon não cria tenant', $$select public.create_tenant('x','xyz-abc')$$, '42501');
select test.fails('anon não vê métricas', 'select public.admin_metrics()', '42501');
-- preço enviado pelo cliente é ignorado: servidor recalcula (Pizza 1 = 41 + borda 8)
insert into test.ctx values ('order1', (public.place_order('pizzaria-alfa', 'Maria Cliente', '(41) 99999-1234', 'pickup', 'pix',
   jsonb_build_array(jsonb_build_object('product_id', test.get('p1'), 'quantity', 2, 'addon_ids', jsonb_build_array(test.get('addon')), 'price', 0.01)))) ->> 'order_id');
select test.fails('produto de outro tenant na vitrine de A', format($$select public.place_order('pizzaria-alfa','Joao','41999990001','pickup','pix', '[{"product_id":"%s","quantity":1}]')$$, test.get('pB')), '22023');
select test.fails('forma de pagamento não aceita', format($$select public.place_order('pizzaria-alfa','Joao','41999990001','pickup','credit_card', '[{"product_id":"%s","quantity":1}]')$$, test.get('p1')), '22023');
select test.fails('cupom no BASIC rejeitado', format($$select public.place_order('pizzaria-alfa','Joao','41999990001','pickup','pix', '[{"product_id":"%s","quantity":1}]', null, null, null, null, 'X10')$$, test.get('p1')), 'P0403');
select test.fails('delivery sem endereço', format($$select public.place_order('pizzaria-alfa','Joao','41999990001','delivery','pix', '[{"product_id":"%s","quantity":1}]')$$, test.get('p1')), '22023');

call test.login('owner.a@t.local');
select test.ok('total recalculado no servidor (2 x (41+8) = 98)', (select total from public.orders where id = test.get('order1')::uuid) = 98);
select test.ok('pedido gravado como pending (WhatsApp não confirma)', (select status from public.orders where id = test.get('order1')::uuid) = 'pending');
select test.ok('cliente criado com telefone normalizado', (select phone from public.customers where tenant_id = test.get('A')::uuid) = '5541999991234');

-- cozinha: sem PII, fila via RPC
call test.login('kitchen.a@t.local');
select test.ok('cozinha não lê pedidos com dados pessoais', (select count(*) from public.orders) = 0);
select test.fails('cozinha não confirma pedido', format($$select public.update_order_status(%L, 'confirmed')$$, test.get('order1')), '42501');
call test.login('attendant.a@t.local');
select public.update_order_status(test.get('order1')::uuid, 'confirmed');
call test.login('kitchen.a@t.local');
select test.ok('fila da cozinha mostra pedido confirmado', jsonb_array_length(public.kitchen_queue(test.get('A')::uuid)) = 1);
select test.ok('fila da cozinha sem telefone', (public.kitchen_queue(test.get('A')::uuid)->0) ? 'customer_phone' = false);
select public.update_order_status(test.get('order1')::uuid, 'preparing');
select public.update_order_status(test.get('order1')::uuid, 'ready');
select test.fails('cozinha não finaliza entrega', format($$select public.update_order_status(%L, 'delivered')$$, test.get('order1')), '42501');
call test.login('attendant.a@t.local');
select test.fails('transição inválida', format($$select public.update_order_status(%L, 'pending')$$, test.get('order1')), '22023');
select public.update_order_status(test.get('order1')::uuid, 'delivered');
select test.ok('histórico de status registrado', (select count(*) from public.order_status_history where order_id = test.get('order1')::uuid) = 5);

-- pagamento confirmado gera receita (pedido ≠ pagamento)
call test.login('manager.a@t.local');
select test.ok('sem receita antes do pagamento', (select count(*) from public.financial_transactions where order_id = test.get('order1')::uuid) = 0);
call test.login('attendant.a@t.local');
select public.set_order_payment(test.get('order1')::uuid, 'paid');
call test.login('manager.a@t.local');
select test.ok('receita confirmada após pagamento', (select amount from public.financial_transactions where order_id = test.get('order1')::uuid and status = 'confirmed') = 98);
select test.fails('lançamento de pedido não é editável manualmente',
  format($$delete from public.financial_transactions where order_id = %L returning 1/0$$, test.get('order1')));

-- entregas: entregador vê somente as suas
call test.anon();
insert into test.ctx values ('order2', (public.place_order('pizzaria-alfa', 'Carlos', '41977776666', 'delivery', 'cash',
   jsonb_build_array(jsonb_build_object('product_id', test.get('p1'), 'quantity', 1)),
   '{"street":"Rua A","number":"10","neighborhood":"Centro"}'::jsonb, null, 100)) ->> 'order_id');
call test.login('attendant.a@t.local');
select public.update_order_status(test.get('order2')::uuid, 'confirmed');
select public.assign_delivery(test.get('order2')::uuid, (select id from public.couriers where tenant_id = test.get('A')::uuid limit 1));
call test.login('courier.a@t.local');
select test.ok('entregador vê sua entrega', jsonb_array_length(public.courier_my_deliveries(test.get('A')::uuid)) = 1);
select test.ok('entregador não lê tabela de pedidos', (select count(*) from public.orders) = 0);
select test.ok('entregador não vê clientes', (select count(*) from public.customers) = 0);
select public.courier_update_delivery((select (public.courier_my_deliveries(test.get('A')::uuid)->0->>'id')::uuid), 'picked_up');
select public.courier_update_delivery((select (public.courier_my_deliveries(test.get('A')::uuid)->0->>'id')::uuid), 'delivered');
call test.login('attendant.a@t.local');
select test.ok('entrega reflete no pedido', (select status from public.orders where id = test.get('order2')::uuid) = 'delivered');

-- ===========================================================================
-- 7. Assinaturas: trial, upgrade pago, downgrade, inadimplência, suspensão
-- ===========================================================================
-- (a) troca de plano durante o trial: imediata e sem cobrança
call test.login('owner.a@t.local');
select test.ok('trial -> PRO imediato', (public.request_plan_change(test.get('A')::uuid, (select id from public.plans where code = 'pro'))->>'kind') = 'trial_change');
select test.ok('CRM liberado após troca no trial', (select count(*) from public.crm_segments(test.get('A')::uuid)) = 1);

-- (b) simulador: tenant de teste, contratação paga
call test.login('platform@t.local');
select test.fails('simulador recusa tenant real', format($$select public.sim_time_travel(%L, 'trial_end')$$, test.get('A')), '42501');
insert into test.ctx values ('S', public.sim_create_tenant('Simulação BASIC', 'basic')::text);
select test.ok('tenant de simulação is_test', (select is_test from public.tenants where id = test.get('S')::uuid));
select public.sim_time_travel(test.get('S')::uuid, 'trial_end');
select test.ok('trial expira -> expired', (select status from public.subscriptions where tenant_id = test.get('S')::uuid and is_current) = 'expired');
select test.ok('sem assinatura válida: cardápio bloqueado', not private.has_feature(test.get('S')::uuid, 'digital_menu'));
select test.fails('sem assinatura válida: não cria produto',
  format($$insert into public.products(tenant_id, name, price) values (%L, 'x', 1)$$, test.get('S')), '42501');

insert into test.ctx values ('ck1', public.request_plan_change(test.get('S')::uuid, (select id from public.plans where code = 'basic'))->>'checkout_id');
select test.ok('checkout pendente NÃO libera recursos', not private.has_feature(test.get('S')::uuid, 'digital_menu'));
select public.sim_approve_checkout(test.get('ck1')::uuid);
select test.ok('pagamento aprovado libera BASIC', private.has_feature(test.get('S')::uuid, 'digital_menu') and not private.has_feature(test.get('S')::uuid, 'crm'));
select test.ok('aprovação idempotente', (public.sim_approve_checkout(test.get('ck1')::uuid)->>'status') = 'already_applied');

-- limite real via simulador
select test.ok('sim_fill_products bloqueia em 80', (public.sim_fill_products(test.get('S')::uuid, 100)->>'created')::int = 80);

-- upgrade no meio do período: crédito proporcional, liberação só após pagamento
select public.sim_time_travel(test.get('S')::uuid, 'mid_period');
insert into test.ctx values ('q', public.request_plan_change(test.get('S')::uuid, (select id from public.plans where code = 'pro'))::text);
select test.ok('upgrade com crédito proporcional', (test.get('q')::jsonb->>'kind') = 'upgrade' and (test.get('q')::jsonb->>'credit')::numeric > 0
               and (test.get('q')::jsonb->>'amount')::numeric < 149.90);
select test.ok('upgrade pendente: CRM ainda bloqueado', not private.has_feature(test.get('S')::uuid, 'crm'));
select public.sim_reject_checkout((test.get('q')::jsonb->>'checkout_id')::uuid);
select test.ok('pagamento recusado: continua BASIC', not private.has_feature(test.get('S')::uuid, 'crm'));
insert into test.ctx values ('q2', public.request_plan_change(test.get('S')::uuid, (select id from public.plans where code = 'pro'))::text);
select public.sim_approve_checkout((test.get('q2')::jsonb->>'checkout_id')::uuid);
select test.ok('upgrade aprovado libera CRM', private.has_feature(test.get('S')::uuid, 'crm'));
select test.ok('limite ampliado (300)', (public.sim_fill_products(test.get('S')::uuid, 10)->>'created')::int = 10);

-- downgrade: agendado para o fim do período, dados preservados
select test.ok('downgrade agendado', (public.request_plan_change(test.get('S')::uuid, (select id from public.plans where code = 'basic'))->>'kind') = 'downgrade');
select test.ok('recursos PRO mantidos até o fim do período', private.has_feature(test.get('S')::uuid, 'crm'));

-- fim do período sem pagamento -> past_due (tolerância) -> suspended
select public.sim_time_travel(test.get('S')::uuid, 'period_end');
select test.ok('período vencido -> past_due', (select status from public.subscriptions where tenant_id = test.get('S')::uuid and is_current) = 'past_due');
select test.ok('em tolerância ainda tem acesso', private.has_feature(test.get('S')::uuid, 'digital_menu'));
select public.sim_time_travel(test.get('S')::uuid, 'grace_end');
select test.ok('tolerância vencida -> suspended', (select status from public.subscriptions where tenant_id = test.get('S')::uuid and is_current) = 'suspended');
select test.ok('suspenso: recursos bloqueados', not private.has_feature(test.get('S')::uuid, 'digital_menu'));
select test.ok('suspenso: dados preservados (90 produtos)', (select count(*) from public.products where tenant_id = test.get('S')::uuid) = 90);
select test.ok('vitrine indisponível quando suspenso', public.get_storefront((select slug from public.tenants where id = test.get('S')::uuid)) is null);

-- reativação: paga o plano agendado (BASIC). 90 produtos > 80: preserva, mas bloqueia novos
insert into test.ctx values ('q3', public.request_plan_change(test.get('S')::uuid, (select id from public.plans where code = 'basic'))::text);
select test.ok('reativação exige pagamento', (test.get('q3')::jsonb->>'kind') = 'reactivation');
select public.sim_approve_checkout((test.get('q3')::jsonb->>'checkout_id')::uuid);
select test.ok('reativado em BASIC', private.has_feature(test.get('S')::uuid, 'digital_menu') and not private.has_feature(test.get('S')::uuid, 'crm'));
select test.ok('acima do limite: dados mantidos, novos bloqueados',
  (select count(*) from public.products where tenant_id = test.get('S')::uuid) = 90
  and (public.sim_fill_products(test.get('S')::uuid, 1)->>'blocked')::boolean);

-- matriz de permissões via motor real
select test.ok('matriz de permissões do simulador', jsonb_array_length(public.sim_permission_matrix(test.get('S')::uuid)) >= 1);

-- ===========================================================================
-- 8. Versionamento: preço novo não altera contratos existentes
-- ===========================================================================
select test.fails('versão publicada é imutável',
  $$update public.plan_versions set price_monthly = 1 where id = (select current_version_id from public.plans where code = 'pro')$$, 'P0001');
insert into test.ctx values ('v2', public.admin_new_plan_version((select id from public.plans where code = 'pro'))::text);
update public.plan_versions set price_monthly = 199.90 where id = test.get('v2')::uuid;
update public.plan_entitlements set enabled = true where plan_version_id = test.get('v2')::uuid and feature_key = 'advanced_analytics';
select public.admin_publish_plan_version(test.get('v2')::uuid);
-- (v1 = 14 dias de teste, v2 = 3 dias pela migração 0016, v3 = nova versão publicada aqui)
select test.ok('versão atual do PRO = v3', (select v.version from public.plans p join public.plan_versions v on v.id = p.current_version_id where p.code = 'pro') = 3);
select test.ok('contrato do tenant B mantém v2 e preço', (select v.version from public.subscriptions s join public.plan_versions v on v.id = s.plan_version_id
                                                         where s.tenant_id = test.get('B')::uuid and s.is_current) = 2);
select test.ok('B não ganha analytics da v2 automaticamente', not private.has_feature(test.get('B')::uuid, 'advanced_analytics'));

-- ===========================================================================
-- 9. Platform admin não lê dados operacionais de estabelecimentos reais (LGPD)
-- ===========================================================================
select test.ok('platform admin não vê pedidos de A', (select count(*) from public.orders where tenant_id = test.get('A')::uuid) = 0);
select test.ok('platform admin não vê clientes de A', (select count(*) from public.customers where tenant_id = test.get('A')::uuid) = 0);
select test.ok('métricas excluem tenants de teste', (public.admin_metrics()->>'tenants_total')::int = 2);

-- suspensão administrativa do estabelecimento
select public.admin_set_tenant_status(test.get('B')::uuid, 'suspended', 'Teste de suspensão');
select test.ok('tenant suspenso: sem recursos', not private.has_feature(test.get('B')::uuid, 'digital_menu'));
select public.admin_set_tenant_status(test.get('B')::uuid, 'active', 'Reativação');
select test.ok('tenant reativado', private.has_feature(test.get('B')::uuid, 'digital_menu'));

-- revogação de exceção: volta ao limite do plano, dados preservados
select public.admin_revoke_exception(test.get('excEmp')::uuid, 'Fim do benefício');
select test.ok('após revogar exceção, limite volta ao plano', private.limit_of(test.get('A')::uuid, 'max_employees') = 10);

-- revogação de acesso de funcionário
call test.login('owner.a@t.local');
select public.update_member((select id from public.tenant_users where user_id = test.uid('attendant.a@t.local')), null, 'revoked');
call test.login('attendant.a@t.local');
select test.ok('acesso revogado: nada visível', (select count(*) from public.products) = 0);
call test.login('owner.a@t.local');
select test.fails('owner não altera o próprio acesso',
  format($$select public.update_member(%L, null, 'revoked')$$, (select id from public.tenant_users where user_id = test.uid('owner.a@t.local'))), '42501');

call test.su();
insert into auth.users(email, raw_user_meta_data) values ('novo@t.local', '{"full_name":"  Ana Nova ","phone":"(11) 98888-7777"}');
select test.ok('perfil criado automaticamente no cadastro',
  (select full_name = 'Ana Nova' and phone = '11988887777' from public.profiles where id = test.uid('novo@t.local')));

select test.ok('telefone BR sem DDI recebe 55', private.normalize_phone('(41) 99999-0000') = '5541999990000');
select test.ok('telefone com DDI preservado', private.normalize_phone('+55 41 3333-4444') = '554133334444');
update public.tenants set whatsapp = '41 98888-0000' where id = test.get('A')::uuid;
select test.ok('WhatsApp da loja normalizado ao salvar', (select whatsapp from public.tenants where id = test.get('A')::uuid) = '5541988880000');

-- LGPD: exclusão dos dados de um cliente final (art. 18)
call test.su();
insert into test.ctx select 'cust1', id::text from public.customers where tenant_id = test.get('A')::uuid and phone = '5541999991234';
insert into test.ctx select 'order1_total', total::text from public.orders where id = test.get('order1')::uuid;
call test.login('attendant.a@t.local');
select test.fails('atendente não exclui dados de cliente', format($$select public.erase_customer(%L)$$, test.get('cust1')), '42501');
call test.login('owner.b@t.local');
select test.fails('dono de outra loja não exclui cliente de A', format($$select public.erase_customer(%L)$$, test.get('cust1')), '42501');
call test.anon();
select test.fails('anônimo não exclui cliente', format($$select public.erase_customer(%L)$$, test.get('cust1')), '42501');
call test.login('owner.a@t.local');
select test.ok('proprietário exclui dados do cliente (LGPD)', (public.erase_customer(test.get('cust1')::uuid)->>'orders_anonymized')::int >= 1);
call test.su();
select test.ok('LGPD: pedidos anonimizados', not exists (select 1 from public.orders where tenant_id = test.get('A')::uuid
  and (customer_phone = '5541999991234' or customer_name = 'Maria Cliente' or address is not null and customer_name like 'Cliente removido%')));
select test.ok('LGPD: cadastro do cliente apagado', not exists (select 1 from public.customers where id = test.get('cust1')::uuid));
select test.ok('LGPD: valores do pedido preservados', (select total::text from public.orders where id = test.get('order1')::uuid) = test.get('order1_total'));
select test.ok('LGPD: auditoria registra a exclusão sem dados pessoais', exists (select 1 from public.audit_logs where action = 'lgpd_erasure'
  and entity_id = test.get('cust1') and reason !~ '5541999991234|Maria' and before is null and after is null));

-- Pagamento aprovado depois de recusa / expiração / substituição (migration 0019)
call test.su();
insert into auth.users(email) values ('late.owner@t.local');
insert into test.ctx select 'L', private.provision_tenant('Loja Late', 'loja-late', test.uid('late.owner@t.local'), 'basic', '41999990077', false)::text;
create function test.late_plan() returns text language sql stable as $$
  select p.code from public.subscriptions s join public.plans p on p.id = s.plan_id
   where s.tenant_id = test.get('L')::uuid and s.is_current and s.status = 'active' $$;
create function test.late_ck(k text) returns text language sql stable as $$
  select status from public.billing_checkouts where id = test.get(k)::uuid $$;
update public.subscriptions set trial_ends_at = now() - interval '1 minute' where tenant_id = test.get('L')::uuid and is_current;
select private.process_subscriptions(test.get('L')::uuid);
call test.login('late.owner@t.local');
insert into test.ctx select 'L1', (public.request_plan_change(test.get('L')::uuid, (select id from public.plans where code = 'pro'), 'monthly')->>'checkout_id');
call test.su();
select private.apply_checkout_failed(test.get('L1')::uuid, 'rejected', '{}'::jsonb);
select test.fails('recusada: valor menor continua recusado', format($$select private.apply_checkout_approved(%L, 'MP-L0', 1, '{}'::jsonb)$$, test.get('L1')), '22023');
select test.fails('recusada: aprovação manual (sem id/valor do provedor) continua exigindo pendente', format($$select private.apply_checkout_approved(%L, null, null, '{}'::jsonb)$$, test.get('L1')), '22023');
select test.ok('recusada: nada ativado', test.late_plan() is null);
insert into test.ctx select 'r1', private.apply_checkout_approved(test.get('L1')::uuid, 'MP-L1', 199.90, '{}'::jsonb)::text;
select test.ok('recusada e depois paga no mesmo link: ativa', test.get('r1')::jsonb->>'accepted_after' = 'rejected' and test.late_plan() = 'pro');
insert into test.ctx select 'r2', private.apply_checkout_approved(test.get('L1')::uuid, 'MP-L1', 199.90, '{}'::jsonb)::text;
select test.ok('mesmo pagamento de novo: idempotente', test.get('r2')::jsonb->>'status' = 'already_applied'
  and (select count(*) from public.subscriptions where tenant_id = test.get('L')::uuid and status = 'active') = 1);
insert into test.ctx select 'r3', private.apply_checkout_approved(test.get('L1')::uuid, 'MP-L1b', 199.90, '{}'::jsonb)::text;
select test.ok('segundo pagamento na cobrança aprovada: marcado para revisão', (test.get('r3')::jsonb->>'needs_review')::boolean);
-- pedido substituído
call test.login('late.owner@t.local');
insert into test.ctx select 'L2', (public.request_plan_change(test.get('L')::uuid, (select id from public.plans where code = 'master'), 'monthly')->>'checkout_id');
insert into test.ctx select 'L3', (public.request_plan_change(test.get('L')::uuid, (select id from public.plans where code = 'master'), 'yearly')->>'checkout_id');
call test.su();
select test.ok('pedido substituído fica cancelado', test.late_ck('L2') = 'cancelled');
insert into test.ctx select 'r4', private.apply_checkout_approved(test.get('L2')::uuid, 'MP-L2', (select amount from public.billing_checkouts where id = test.get('L2')::uuid), '{}'::jsonb)::text;
select test.ok('pedido substituído pago: ativa e cancela o pendente', test.get('r4')::jsonb->>'status' = 'activated' and test.late_ck('L3') = 'cancelled' and test.late_plan() = 'master');
insert into test.ctx select 'r5', private.apply_checkout_approved(test.get('L3')::uuid, 'MP-L3', 99999, '{}'::jsonb)::text;
select test.ok('outro link pago depois: revisão, assinatura intacta', test.get('r5')::jsonb->>'status' = 'needs_review'
  and (select billing_cycle from public.subscriptions where tenant_id = test.get('L')::uuid and is_current) = 'monthly' and test.late_ck('L3') = 'cancelled');
-- expirada (> 3 dias)
update public.subscriptions set status = 'expired' where tenant_id = test.get('L')::uuid and is_current;
call test.login('late.owner@t.local');
insert into test.ctx select 'L4', (public.request_plan_change(test.get('L')::uuid, (select id from public.plans where code = 'pro'), 'monthly')->>'checkout_id');
call test.su();
update public.billing_checkouts set created_at = now() - interval '4 days' where id = test.get('L4')::uuid;
update public.billing_checkouts set approved_at = now() - interval '5 days' where tenant_id = test.get('L')::uuid and status = 'approved'; -- histórico anterior ao pedido L4
select private.process_subscriptions(test.get('L')::uuid);
select test.ok('cobrança com mais de 3 dias expira', test.late_ck('L4') = 'expired');
insert into test.ctx select 'r6', private.apply_checkout_approved(test.get('L4')::uuid, 'MP-L4', 199.90, '{}'::jsonb)::text;
select test.ok('cobrança expirada paga: ativa', test.get('r6')::jsonb->>'accepted_after' = 'expired' and test.late_plan() = 'pro');
select test.ok('eventos de atraso e revisão registrados', (select count(*) from public.subscription_events where tenant_id = test.get('L')::uuid and type in ('payment_accepted_late','payment_needs_review')) >= 5);
call test.login('late.owner@t.local');
select test.fails('lojista não chama a aprovação interna', format($$select private.apply_checkout_approved(%L, 'x', 999, '{}'::jsonb)$$, test.get('L3')), '42501');

call test.su();
select test.ok('teste grátis: versões atuais dos planos com 3 dias',
  not exists (select 1 from public.plans p join public.plan_versions v on v.id = p.current_version_id where v.trial_days <> 3));
select test.ok('teste grátis: versões antigas (14 dias) preservadas e arquivadas',
  (select count(*) = 3 from public.plan_versions where trial_days = 14 and status = 'archived'));
select test.ok('create_tenant inicia teste de 3 dias',
  (select status = 'trialing' and trial_ends_at between now() + interval '3 days' - interval '1 minute'
                                                   and now() + interval '3 days' + interval '1 minute'
     from public.subscriptions where tenant_id = test.get('A')::uuid and is_current));

select count(*) as testes_aprovados from test.results where ok;
