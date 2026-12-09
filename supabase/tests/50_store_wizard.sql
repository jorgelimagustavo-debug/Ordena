-- =============================================================================
-- ORDENA — Assistente de criação de loja (migration 0023): loja nova em preparação,
-- prévia da equipe, pendências e publicação.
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
    raise exception 'ABORTADO: 50_store_wizard.sql só roda no banco local descartável (dados reais detectados)';
  end if;
end $$;

insert into auth.users(email) values ('wizard.owner@t.local'), ('wizard.other@t.local');
create function test.wz_settings() returns public.tenant_settings language sql stable security definer as
  $$ select * from public.tenant_settings where tenant_id = test.get('wz_T')::uuid $$;
grant execute on all functions in schema test to anon, authenticated;
insert into test.ctx select 'wz_A_before', md5(row_to_json(s)::text) from public.tenant_settings s where tenant_id = test.get('A')::uuid;

-- ===========================================================================
-- 1. Cadastro: loja nasce em preparação, com segmento e progresso
-- ===========================================================================
call test.login('wizard.owner@t.local');
select test.fails('segmento inválido no cadastro',
  $$select public.create_tenant('Loja X', 'loja-x-wz', '41999990001', 'basic', 'boate')$$, '22023');
insert into test.ctx values ('wz_T', public.create_tenant('Pizzaria Nova', 'pizzaria-nova-wz', '41999990002', 'basic', 'pizzaria')::text);
call test.su();
select test.ok('loja nova em preparação, com segmento e etapa 2',
  (select not storefront_published and segment = 'pizzaria'
          and onboarding = '{"v":1,"step":2,"done":["basics"]}'::jsonb from test.wz_settings()));
select test.ok('loja nova começa o teste do plano normalmente',
  (select status from public.subscriptions where tenant_id = test.get('wz_T')::uuid and is_current) = 'trialing');
select test.ok('cadastro sem segmento (formato antigo, 4 argumentos) continua funcionando',
  (select public.check_slug_available('loja-antiga-wz')));
call test.login('wizard.other@t.local');
insert into test.ctx values ('wz_O', public.create_tenant('Loja Antiga', 'loja-antiga-wz', '41999990003', 'basic')::text);
call test.su();
select test.ok('formato antigo: também em preparação e sem segmento',
  (select not storefront_published and segment is null from public.tenant_settings where tenant_id = test.get('wz_O')::uuid));

-- ===========================================================================
-- 2. Visitante: só o aviso; pedido recusado
-- ===========================================================================
insert into public.products(tenant_id, name, price) values (test.get('wz_T')::uuid, 'Pizza Teste', 40);
insert into test.ctx select 'wz_p', id::text from public.products where tenant_id = test.get('wz_T')::uuid;
call test.anon();
select test.ok('visitante vê "em preparação" sem cardápio',
  public.get_storefront('pizzaria-nova-wz') @> '{"preparing":true}'::jsonb
  and not public.get_storefront('pizzaria-nova-wz') ? 'products');
select test.fails('visitante não faz pedido online',
  format($$select public.place_order('pizzaria-nova-wz', 'Ana', '41970003333', 'pickup', 'pix', '[{"product_id":"%s","quantity":1}]')$$, test.get('wz_p')), 'P0403');
select test.fails('visitante não acessa a prévia', $$select public.get_storefront_preview('pizzaria-nova-wz')$$, '42501');
select test.fails('visitante não vê pendências', format($$select public.storefront_readiness(%L)$$, test.get('wz_T')), '42501');
select test.fails('visitante não publica', format($$select public.publish_storefront(%L)$$, test.get('wz_T')), '42501');
call test.su();

-- ===========================================================================
-- 3. Prévia só para a equipe da própria loja
-- ===========================================================================
call test.login('wizard.owner@t.local');
select test.ok('dono vê a prévia com o cardápio e a marca de prévia',
  (select p @> '{"preview":true,"published":false}'::jsonb and jsonb_array_length(p->'products') = 1
     from (select public.get_storefront_preview('pizzaria-nova-wz') p) x));
call test.login('owner.a@t.local');
select test.fails('dono de outra loja não vê a prévia', $$select public.get_storefront_preview('pizzaria-nova-wz')$$, '42501');
select test.fails('dono de outra loja não vê pendências', format($$select public.storefront_readiness(%L)$$, test.get('wz_T')), '42501');
select test.fails('dono de outra loja não publica', format($$select public.publish_storefront(%L)$$, test.get('wz_T')), '42501');
call test.login('attendant.a@t.local');
select test.fails('atendente de outra loja não vê a prévia', $$select public.get_storefront_preview('pizzaria-nova-wz')$$, '42501');
select test.fails('atendente não publica a própria loja (sem settings.edit)', format($$select public.publish_storefront(%L)$$, test.get('A')), '42501');
call test.login('owner.a@t.local');
select test.ok('prévia de loja publicada indica published=true',
  public.get_storefront_preview('pizzaria-alfa') @> '{"preview":true,"published":true}'::jsonb);
select test.ok('prévia não existe para loja inexistente', public.get_storefront_preview('nao-existe-wz') is null);
call test.su();

-- ===========================================================================
-- 4. Pendências e publicação
-- ===========================================================================
update public.products set is_active = false where id = test.get('wz_p')::uuid;
update public.tenant_settings set accepts_delivery = false, accepts_pickup = false, payment_methods = '{}' where tenant_id = test.get('wz_T')::uuid;
call test.login('wizard.owner@t.local');
select test.ok('pendências: cardápio, forma de atendimento e pagamento',
  public.storefront_readiness(test.get('wz_T')::uuid) @> '{"published":false,"missing":["menu","fulfillment","payment"]}'::jsonb);
select test.fails('não publica com pendências', format($$select public.publish_storefront(%L)$$, test.get('wz_T')), 'P0422');
call test.su();
select test.ok('continua em preparação após a recusa', not (test.wz_settings()).storefront_published);

update public.products set is_active = true where id = test.get('wz_p')::uuid;
update public.tenant_settings set accepts_pickup = true, payment_methods = '{pix}' where tenant_id = test.get('wz_T')::uuid;
call test.login('wizard.owner@t.local');
select test.ok('sem pendências', public.storefront_readiness(test.get('wz_T')::uuid)->'missing' = '[]'::jsonb);
select test.ok('dono publica', public.publish_storefront(test.get('wz_T')::uuid) = '{"published":true}'::jsonb);
call test.su();
select test.ok('publicada, com data de conclusão e progresso preservado',
  (select storefront_published and onboarding ? 'completed_at' and onboarding->>'step' = '2' from test.wz_settings()));
insert into test.ctx select 'wz_done', onboarding->>'completed_at' from test.wz_settings();
call test.login('wizard.owner@t.local');
select test.ok('publicar de novo não muda nada', public.publish_storefront(test.get('wz_T')::uuid) = '{"published":true}'::jsonb);
call test.su();
select test.ok('data de conclusão mantida', (test.wz_settings()).onboarding->>'completed_at' = test.get('wz_done'));
call test.anon();
select test.ok('publicada: visitante vê o cardápio',
  not public.get_storefront('pizzaria-nova-wz') ? 'preparing' and jsonb_array_length(public.get_storefront('pizzaria-nova-wz')->'products') = 1);
select test.ok('publicada: pedido online aceito',
  (public.place_order('pizzaria-nova-wz', 'Ana', '41970003333', 'pickup', 'pix',
     jsonb_build_array(jsonb_build_object('product_id', test.get('wz_p'), 'quantity', 1)))->>'order_id') is not null);
call test.su();

-- loja suspensa não publica nem mostra prévia
call test.login('platform@t.local');
update public.tenants set status = 'suspended' where id = test.get('wz_O')::uuid;
call test.su();
call test.login('wizard.other@t.local');
select test.fails('loja suspensa não publica', format($$select public.publish_storefront(%L)$$, test.get('wz_O')), 'P0403');
select test.ok('loja suspensa sem prévia', public.get_storefront_preview('loja-antiga-wz') is null);
call test.login('platform@t.local');
update public.tenants set status = 'active' where id = test.get('wz_O')::uuid;
call test.su();

-- ===========================================================================
-- 5. Outros caminhos de criação e lojas existentes não mudam
-- ===========================================================================
call test.login('platform@t.local');
insert into test.ctx values ('wz_S', public.sim_create_tenant('Simulação Assistente', 'pro')::text);
call test.su();
select test.ok('loja de simulação continua nascendo publicada',
  (select storefront_published and onboarding = '{}'::jsonb from public.tenant_settings where tenant_id = test.get('wz_S')::uuid));
select test.ok('loja existente (A) intacta neste arquivo',
  (select md5(row_to_json(s)::text) from public.tenant_settings s where tenant_id = test.get('A')::uuid) = test.get('wz_A_before'));
select test.ok('nenhuma outra loja existente ficou em preparação',
  not exists (select 1 from public.tenant_settings s join public.tenants t on t.id = s.tenant_id
               where not s.storefront_published and t.slug not in ('loja-antiga-wz')));

select count(*) from test.results;
