-- =============================================================================
-- ORDENA — Garçom Mesa, regras da etapa 2 (migration 0035): mínimo dispensado só na mesa,
-- vitrine sem 'dine_in', cardápio da mesa e formas de pagamento na comanda.
-- Roda no banco LOCAL descartável do test:db, só com lojas criadas pelos testes. Nunca a morge.
-- =============================================================================
\set ON_ERROR_STOP 1
set client_min_messages = warning;
call test.su();

do $$
begin
  if current_database() <> 'ordena_test'
     or exists (select 1 from public.tenants where slug = 'morge' or id = '2ea6de69-6406-473a-b9bf-fef3956b01e7')
     or exists (select 1 from auth.users where email not like '%@t.local') then
    raise exception 'ABORTADO: 98_table_service_rules.sql só roda no banco local descartável (dados reais detectados)';
  end if;
end $$;

create function test.mr_place(p_fulfillment text, p_qty int) returns jsonb language sql security definer as
  $$ select public.place_order('regras-mesa-mr', 'Cliente Regras', '4197000' || lpad((floor(random() * 10000))::int::text, 4, '0'), p_fulfillment, 'pix',
                               jsonb_build_array(jsonb_build_object('product_id', test.get('mr_cf'), 'quantity', p_qty))) $$;
create function test.mr_manual(p_fulfillment text, p_qty int) returns uuid language sql security definer as
  $$ select public.create_manual_order(test.get('mr_T')::uuid, 'Balcão Regras', '41970004' || lpad((floor(random() * 1000))::int::text, 3, '0'), p_fulfillment, 'pix',
                                       jsonb_build_array(jsonb_build_object('product_id', test.get('mr_cf'), 'quantity', p_qty))) $$;
grant execute on all functions in schema test to anon, authenticated;

-- Cenário: loja PRO com pedido mínimo de R$ 30, café a R$ 6; dono e atendente.
insert into auth.users(email) values ('mr.owner@t.local'), ('mr.att@t.local'), ('mr.kit@t.local');
call test.login('mr.owner@t.local');
insert into test.ctx values ('mr_T', public.create_tenant('Regras Mesa', 'regras-mesa-mr', '41999994001', 'pro', 'restaurante')::text);
select public.add_member(test.get('mr_T')::uuid, 'mr.att@t.local',
  (select id from public.roles where tenant_id = test.get('mr_T')::uuid and key = 'attendant'), 'Atendente');
select public.add_member(test.get('mr_T')::uuid, 'mr.kit@t.local',
  (select id from public.roles where tenant_id = test.get('mr_T')::uuid and key = 'kitchen'), 'Cozinha');
call test.su();
update public.tenant_settings set min_order_value = 30, accepts_pickup = true, accepts_delivery = true, storefront_published = true,
       opening_hours = '{}'::jsonb, is_open_override = null, payment_methods = array['pix', 'cash']
 where tenant_id = test.get('mr_T')::uuid;
insert into public.products(tenant_id, name, price) values (test.get('mr_T')::uuid, 'Café Regras', 6);
insert into test.ctx select 'mr_cf', id::text from public.products where tenant_id = test.get('mr_T')::uuid;
insert into public.dining_tables(tenant_id, label) values (test.get('mr_T')::uuid, 'Mesa 7');
insert into test.ctx select 'mr_m7', id::text from public.dining_tables where tenant_id = test.get('mr_T')::uuid;

-- 1. Pedido mínimo: dispensado só na rodada de mesa.
call test.login('mr.att@t.local');
insert into test.ctx select 'mr_s', public.open_table(test.get('mr_T')::uuid, test.get('mr_m7')::uuid)->>'session_id';
select test.ok('mesa: rodada de R$ 6 aceita abaixo do mínimo de R$ 30',
  (public.add_table_round(test.get('mr_s')::uuid, jsonb_build_array(jsonb_build_object('product_id', test.get('mr_cf'), 'quantity', 1)))->>'total')::numeric = 6);
select test.fails('balcão "No local" abaixo do mínimo segue recusado', 'select test.mr_manual(''dine_in'', 1)', '22023');
select test.fails('balcão retirada abaixo do mínimo segue recusado', 'select test.mr_manual(''pickup'', 1)', '22023');
select test.ok('balcão acima do mínimo segue aceito', test.mr_manual('pickup', 5) is not null);
-- o balcão nunca pula o mínimo, nem na mesma transação de uma rodada; a variante sem mínimo é fechada
do $$
begin
  perform public.add_table_round(test.get('mr_s')::uuid, jsonb_build_array(jsonb_build_object('product_id', test.get('mr_cf'), 'quantity', 1)));
  begin
    perform test.mr_manual('dine_in', 1);
    raise exception 'FALHA [mínimo dispensado no balcão]';
  exception when sqlstate '22023' then null;
  end;
end $$;
select test.ok('rodada não afeta o balcão na mesma transação', true);
select test.fails('cliente não chama o cálculo sem mínimo',
  format($$select private.price_order(%L, %L::jsonb, 'dine_in', null, null, false, true)$$, test.get('mr_T'),
         jsonb_build_array(jsonb_build_object('product_id', test.get('mr_cf'), 'quantity', 1))), '42501');
call test.su();
select test.ok('assinatura antiga mantém o mínimo (repasse com p_skip_min = false)',
  exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'private' and p.proname = 'price_order' and pg_get_function_identity_arguments(p.oid) like '%p_consume_coupon boolean'
             and pg_get_functiondef(p.oid) like '%p_consume_coupon, false)%'));
call test.login('mr.att@t.local');

-- 2. Vitrine: só entrega e retirada; mínimo intacto.
call test.anon();
select test.fails('vitrine: "No local" recusado', 'select test.mr_place(''dine_in'', 10)', '22023');
do $$ begin perform test.mr_place('dine_in', 10);
  exception when others then if sqlerrm not like 'Pelo site, a loja recebe pedidos para entrega ou retirada%' then raise exception 'FALHA mensagem dine_in: %', sqlerrm; end if; end $$;
select test.fails('vitrine: tipo desconhecido recusado', 'select test.mr_place(''drive_thru'', 10)', '22023');
select test.fails('vitrine: retirada abaixo do mínimo segue recusada', 'select test.mr_place(''pickup'', 1)', '22023');
select test.ok('vitrine: retirada acima do mínimo segue aceita', test.mr_place('pickup', 5) ? 'order_id');
call test.su();
select test.ok('vitrine: nenhum pedido "No local" gravado',
  not exists (select 1 from public.orders where tenant_id = test.get('mr_T')::uuid and source = 'storefront' and fulfillment = 'dine_in'));

-- 3. Cardápio da mesa: quem lança rodadas, mesmo preço da vitrine, também em preparação.
call test.login('mr.att@t.local');
select test.ok('cardápio da mesa traz o produto com o preço do servidor',
  (select (p->>'final_price')::numeric = 6 from jsonb_array_elements(public.table_menu(test.get('mr_T')::uuid)->'products') p where p->>'id' = test.get('mr_cf')));
call test.su();
update public.tenant_settings set storefront_published = false where tenant_id = test.get('mr_T')::uuid;
call test.login('mr.att@t.local');
select test.ok('loja em preparação: cardápio da mesa segue disponível',
  jsonb_array_length(public.table_menu(test.get('mr_T')::uuid)->'products') = 1);
select test.ok('loja em preparação: rodada de mesa segue aceita',
  public.add_table_round(test.get('mr_s')::uuid, jsonb_build_array(jsonb_build_object('product_id', test.get('mr_cf'), 'quantity', 1))) ? 'order_id');
call test.su();
update public.tenant_settings set storefront_published = true where tenant_id = test.get('mr_T')::uuid;
call test.login('mr.kit@t.local');
select test.fails('cozinha não lê o cardápio da mesa', format($$select public.table_menu(%L)$$, test.get('mr_T')), '42501');
call test.login('outsider@t.local');
select test.fails('pessoa de fora não lê o cardápio da mesa', format($$select public.table_menu(%L)$$, test.get('mr_T')), '42501');
call test.anon();
select test.fails('visitante não lê o cardápio da mesa', format($$select public.table_menu(%L)$$, test.get('mr_T')), '42501');

-- 4. Comanda informa as formas de pagamento da loja.
call test.login('mr.att@t.local');
select test.ok('comanda traz as formas de pagamento aceitas e 3 rodadas de R$ 6',
  (select d->'payment_methods' = '["pix", "cash"]'::jsonb and jsonb_array_length(d->'rounds') = 3 and (d->>'total')::numeric = 18
     from (select public.table_session_detail(test.get('mr_s')::uuid) d) x));

-- 5. Mesa desativada com comanda aberta continua no quadro até fechar; depois some.
call test.su();
update public.dining_tables set is_active = false where id = test.get('mr_m7')::uuid;
call test.login('mr.att@t.local');
select test.ok('desativada com comanda aberta: segue no quadro',
  (select count(*) = 1 from jsonb_array_elements(public.table_board(test.get('mr_T')::uuid)) b where b->>'id' = test.get('mr_m7') and b->'session'->>'id' = test.get('mr_s')));
call test.login('mr.owner@t.local');
select public.update_order_status(o.id, 'ready') from public.orders o where o.table_session_id = test.get('mr_s')::uuid;
select test.ok('fecha a conta da mesa desativada', public.close_table(test.get('mr_s')::uuid, 'cash')->>'status' = 'closed');
select test.ok('depois de fechar, a mesa desativada sai do quadro', jsonb_array_length(public.table_board(test.get('mr_T')::uuid)) = 0);
select test.fails('mesa desativada não abre comanda nova', format($$select public.open_table(%L, %L)$$, test.get('mr_T'), test.get('mr_m7')), '22023');

call test.su();
select test.ok('função nova fora do alcance do visitante', not has_function_privilege('anon', 'public.table_menu(uuid)', 'execute'));

select count(*) from test.results;
