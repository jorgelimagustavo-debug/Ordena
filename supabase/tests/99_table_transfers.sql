-- =============================================================================
-- Transferências e correções das comandas (migration 0045): trocar a comanda de mesa/comanda, mover
-- itens (rodada inteira ou parte), corrigir/remover itens com motivo, estoque coerente, nenhuma
-- receita nova no Financeiro, linha do tempo completa e permissões (Garçom não transfere nem corrige).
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
    raise exception 'ABORTADO: 99_table_transfers.sql só roda no banco local descartável (dados reais detectados)';
  end if;
end $$;

-- 0. Aditiva ------------------------------------------------------------------------------------
select test.ok('nenhuma permissão nova e nenhum recurso novo de plano',
  (select count(*) = 3 from public.permissions where key like 'tables.%')
  and not exists (select 1 from public.permissions where key ilike '%transfer%' or key ilike '%correct%')
  and not exists (select 1 from public.feature_catalog where key ilike '%transfer%'));
select test.ok('Garçom continua só com ver e lançar nas mesas',
  (select array_agg(permission_key order by permission_key) from public.role_templates where base_role = 'waiter') = array['tables.create', 'tables.view']);
select test.ok('visitante não executa as funções novas; funcionário logado chama (a permissão é checada dentro)',
  not has_function_privilege('anon', 'public.transfer_session(uuid, uuid, int, text)', 'execute')
  and not has_function_privilege('anon', 'public.move_table_items(uuid, jsonb, uuid, uuid, int, text)', 'execute')
  and not has_function_privilege('anon', 'public.correct_table_item(uuid, int, text)', 'execute')
  and has_function_privilege('authenticated', 'public.move_table_items(uuid, jsonb, uuid, uuid, int, text)', 'execute')
  and not has_function_privilege('authenticated', 'private.tab_for_number(uuid, int)', 'execute')
  and not has_function_privilege('authenticated', 'private.recalc_order_totals(uuid)', 'execute'));
select test.ok('transfer_table (fase 1) continua existindo',
  to_regprocedure('public.transfer_table(uuid, uuid)') is not null);

create function test.tx_fp() returns text language sql stable security definer as $$
  select md5(coalesce((select string_agg(to_jsonb(o)::text, '' order by o.id) from public.orders o where o.tenant_id not in (test.get('tx_T')::uuid, test.get('tx_U')::uuid)), '')
          || coalesce((select string_agg(to_jsonb(f)::text, '' order by f.id) from public.financial_transactions f where f.tenant_id not in (test.get('tx_T')::uuid, test.get('tx_U')::uuid)), '')
          || coalesce((select string_agg(to_jsonb(s)::text, '' order by s.id) from public.table_sessions s where s.tenant_id not in (test.get('tx_T')::uuid, test.get('tx_U')::uuid)), '')
          || coalesce((select string_agg(to_jsonb(m)::text, '' order by m.id) from public.stock_movements m where m.tenant_id not in (test.get('tx_T')::uuid, test.get('tx_U')::uuid)), '')
          || coalesce((select string_agg(rp.role_id::text || rp.permission_key, '' order by rp.role_id, rp.permission_key) from public.role_permissions rp
                        where rp.tenant_id not in (test.get('tx_T')::uuid, test.get('tx_U')::uuid)), '')) $$;
create function test.tx_round(p_session text, p_items jsonb) returns text language sql security definer as
  $$ select public.add_table_round(test.get(p_session)::uuid, p_items)->>'order_id' $$;
create function test.tx_line(p_product text, p_qty int) returns jsonb language sql stable as
  $$ select jsonb_build_object('product_id', test.get(p_product), 'quantity', p_qty) $$;
create function test.tx_bill(p_session text) returns jsonb language sql security definer as
  $$ select public.table_bill(test.get(p_session)::uuid) $$;
create function test.tx_item(p_session text, p_name text, p_nth int default 1) returns text language sql security definer as
  $$ select i->>'id' from (select i, row_number() over (order by (i->>'round')::int, i->>'id') n
                             from jsonb_array_elements(test.tx_bill(p_session)->'items') i where i->>'name' = p_name) x where n = p_nth $$;
create function test.tx_events(p_session text) returns text[] language sql stable security definer as
  $$ select array_agg(kind order by id) from public.table_session_events where session_id = test.get(p_session)::uuid $$;
create function test.tx_last(p_session text) returns jsonb language sql stable security definer as
  $$ select data from public.table_session_events where session_id = test.get(p_session)::uuid order by id desc limit 1 $$;
create function test.tx_stock(p_product text) returns numeric language sql stable security definer as
  $$ select coalesce(sum(qty_delta), 0) from public.stock_movements where product_id = test.get(p_product)::uuid $$;
create function test.tx_fin() returns bigint language sql stable security definer as
  $$ select count(*) from public.financial_transactions where tenant_id = test.get('tx_T')::uuid $$;
create function test.tx_rounds(p_session text) returns bigint language sql stable security definer as
  $$ select count(*) from public.orders where table_session_id = test.get(p_session)::uuid and status <> 'cancelled' $$;
create function test.tx_ready(p_session text) returns void language plpgsql security definer as $$
declare r record;
begin
  for r in select id from public.orders where table_session_id = test.get(p_session)::uuid and status in ('pending', 'confirmed') loop
    perform public.update_order_status(r.id, 'preparing'); perform public.update_order_status(r.id, 'ready');
  end loop;
end $$;
grant execute on all functions in schema test to anon, authenticated;

-- Cenário: loja MASTER (com estoque) com dono, gerente, atendente, garçom e cozinha; loja BASIC de outra pessoa.
insert into auth.users(email) values ('tx.owner@t.local'), ('tx.man@t.local'), ('tx.att@t.local'), ('tx.wai@t.local'),
  ('tx.kit@t.local'), ('tx.other@t.local');
call test.login('tx.owner@t.local');
insert into test.ctx values ('tx_T', public.create_tenant('Bar das Trocas', 'bar-das-trocas-tx', '41999996001', 'master', 'restaurante')::text);
select public.add_member(test.get('tx_T')::uuid, 'tx.man@t.local', (select id from public.roles where tenant_id = test.get('tx_T')::uuid and key = 'manager'), 'Gerente Lia');
select public.add_member(test.get('tx_T')::uuid, 'tx.att@t.local', (select id from public.roles where tenant_id = test.get('tx_T')::uuid and key = 'attendant'), 'Atendente Rui');
select public.add_member(test.get('tx_T')::uuid, 'tx.wai@t.local', (select id from public.roles where tenant_id = test.get('tx_T')::uuid and key = 'waiter'), 'Garçom Téo');
select public.add_member(test.get('tx_T')::uuid, 'tx.kit@t.local', (select id from public.roles where tenant_id = test.get('tx_T')::uuid and key = 'kitchen'), 'Cozinha Ana');
call test.login('tx.other@t.local');
insert into test.ctx values ('tx_U', public.create_tenant('Outro Bar das Trocas', 'outro-bar-trocas-tx', '41999996002', 'basic', 'restaurante')::text);
call test.su();
insert into test.ctx values ('tx_fp0', test.tx_fp());
update public.tenant_settings set min_order_value = 0, payment_methods = array['pix', 'cash', 'credit_card']
 where tenant_id in (test.get('tx_T')::uuid, test.get('tx_U')::uuid);
insert into public.products(tenant_id, name, price, track_stock) values (test.get('tx_T')::uuid, 'Chopp Troca', 10, true),
  (test.get('tx_T')::uuid, 'Porção Troca', 30, false), (test.get('tx_T')::uuid, 'Água Troca', 5, false);
insert into test.ctx select 'tx_chopp', id::text from public.products where tenant_id = test.get('tx_T')::uuid and name = 'Chopp Troca';
insert into test.ctx select 'tx_porcao', id::text from public.products where tenant_id = test.get('tx_T')::uuid and name = 'Porção Troca';
insert into test.ctx select 'tx_agua', id::text from public.products where tenant_id = test.get('tx_T')::uuid and name = 'Água Troca';
insert into public.stock_movements(tenant_id, product_id, qty_delta, reason, note)
values (test.get('tx_T')::uuid, test.get('tx_chopp')::uuid, 50, 'purchase', 'estoque inicial do teste');
insert into public.dining_tables(tenant_id, label) values (test.get('tx_T')::uuid, 'Mesa 1'), (test.get('tx_T')::uuid, 'Mesa 2'),
  (test.get('tx_T')::uuid, 'Mesa 3'), (test.get('tx_T')::uuid, 'Mesa 4');
insert into public.dining_tables(tenant_id, label, is_active) values (test.get('tx_T')::uuid, 'Mesa Velha', false);
insert into test.ctx select 'tx_m' || right(label, 1), id::text from public.dining_tables where tenant_id = test.get('tx_T')::uuid and label like 'Mesa _';
insert into test.ctx select 'tx_mvelha', id::text from public.dining_tables where tenant_id = test.get('tx_T')::uuid and label = 'Mesa Velha';
insert into public.dining_tables(tenant_id, label) values (test.get('tx_U')::uuid, 'Mesa Fora');
insert into test.ctx select 'tx_mfora', id::text from public.dining_tables where tenant_id = test.get('tx_U')::uuid;

-- 1. Mesa 1 com duas rodadas (já confirmadas na cozinha): 4 chopes + 1 porção (baixa de 4 chopes) e 2 águas ---------
call test.login('tx.wai@t.local');
insert into test.ctx select 'tx_s1', public.open_service(test.get('tx_T')::uuid, test.get('tx_m1')::uuid, 4, 'Cliente Troca')->>'session_id';
insert into test.ctx values ('tx_r1', test.tx_round('tx_s1', jsonb_build_array(test.tx_line('tx_chopp', 4), test.tx_line('tx_porcao', 1))));
insert into test.ctx values ('tx_r2', test.tx_round('tx_s1', jsonb_build_array(test.tx_line('tx_agua', 2))));
call test.login('tx.man@t.local');
insert into test.ctx values ('tx_i_agua', test.tx_item('tx_s1', 'Água Troca'));
select test.ok('cenário: conta de 80 em 2 rodadas e baixa de 4 chopes', test.tx_bill('tx_s1') @> '{"subtotal": 80, "balance": 80}'
  and test.tx_stock('tx_chopp') = 46);
insert into test.ctx values ('tx_fin0', test.tx_fin()::text);

-- 2. Permissões --------------------------------------------------------------------------------------
call test.login('tx.wai@t.local');
select test.fails('garçom não troca a comanda de mesa', format($$select public.transfer_session(%L, %L)$$, test.get('tx_s1'), test.get('tx_m2')), '42501');
select test.fails('garçom não move itens',
  format($$select public.move_table_items(%L, %L::jsonb, null, %L)$$, test.get('tx_s1'),
         jsonb_build_array(jsonb_build_object('id', test.get('tx_i_agua'))), test.get('tx_m2')), '42501');
select test.fails('garçom não corrige item', format($$select public.correct_table_item(%L, 1, 'errado')$$, test.get('tx_i_agua')), '42501');
call test.login('tx.att@t.local');
select test.fails('atendente não troca a comanda de mesa', format($$select public.transfer_session(%L, %L)$$, test.get('tx_s1'), test.get('tx_m2')), '42501');
select test.fails('atendente não corrige item', format($$select public.correct_table_item(%L, 1, 'errado')$$, test.get('tx_i_agua')), '42501');
call test.login('tx.kit@t.local');
select test.fails('cozinha não corrige item', format($$select public.correct_table_item(%L, 1, 'errado')$$, test.get('tx_i_agua')), '42501');
call test.login('tx.other@t.local');
select test.fails('pessoa de outra loja não acha a comanda', format($$select public.transfer_session(%L, %L)$$, test.get('tx_s1'), test.get('tx_mfora')), 'P0002');
select test.fails('pessoa de outra loja não acha o item', format($$select public.correct_table_item(%L, 1, 'errado')$$, test.get('tx_i_agua')), 'P0002');
select test.fails('outra loja não move itens daqui',
  format($$select public.move_table_items(%L, %L::jsonb, null, %L)$$, test.get('tx_s1'),
         jsonb_build_array(jsonb_build_object('id', test.get('tx_i_agua'))), test.get('tx_mfora')), 'P0002');
call test.login('tx.man@t.local');
select test.ok('nada mudou depois das tentativas negadas', test.tx_bill('tx_s1') @> '{"subtotal": 80}' and test.tx_events('tx_s1') = array['opened', 'round_added', 'round_added']);

-- 3. Trocar a comanda inteira de mesa -----------------------------------------------------------------
call test.login('tx.man@t.local');
insert into test.ctx select 'tx_s2', public.open_service(test.get('tx_T')::uuid, test.get('tx_m2')::uuid, 2)->>'session_id';
select test.fails('destino ocupado é recusado', format($$select public.transfer_session(%L, %L)$$, test.get('tx_s1'), test.get('tx_m2')), '23505');
select test.fails('mesa desativada é recusada', format($$select public.transfer_session(%L, %L)$$, test.get('tx_s1'), test.get('tx_mvelha')), '22023');
select test.fails('mesa de outra loja não existe aqui', format($$select public.transfer_session(%L, %L)$$, test.get('tx_s1'), test.get('tx_mfora')), 'P0002');
select test.fails('sem destino', format($$select public.transfer_session(%L)$$, test.get('tx_s1')), '22023');
select test.fails('dois destinos ao mesmo tempo', format($$select public.transfer_session(%L, %L, 5)$$, test.get('tx_s1'), test.get('tx_m3')), '22023');
select test.fails('para a mesma mesa', format($$select public.transfer_session(%L, %L)$$, test.get('tx_s1'), test.get('tx_m1')), '22023');
select test.fails('motivo curto demais', format($$select public.transfer_session(%L, %L, null, 'x')$$, test.get('tx_s1'), test.get('tx_m3')), '22023');
call test.su();
update public.dining_tables set manual_status = 'reserved' where id = test.get('tx_m3')::uuid;
call test.login('tx.man@t.local');
select test.ok('gerente leva a comanda da Mesa 1 para a Mesa 3 com motivo',
  public.transfer_session(test.get('tx_s1')::uuid, test.get('tx_m3')::uuid, null, 'Cliente pediu mesa na janela') @> '{"label": "Mesa 3"}');
select test.ok('a conta, as rodadas e o histórico foram junto; os pedidos levam o nome da nova mesa',
  test.tx_bill('tx_s1') @> '{"subtotal": 80}' and test.tx_rounds('tx_s1') = 2
  and (select bool_and(customer_name = 'Mesa 3') from public.orders where table_session_id = test.get('tx_s1')::uuid));
select test.ok('a linha do tempo guarda origem, destino e motivo',
  test.tx_last('tx_s1') = '{"from": "Mesa 1", "to": "Mesa 3", "reason": "Cliente pediu mesa na janela"}'::jsonb
  and (select actor_id = auth.uid() from public.table_session_events where session_id = test.get('tx_s1')::uuid order by id desc limit 1));
select test.ok('a mesa de destino perde o status manual (reservada) e a Mesa 1 fica livre',
  (select manual_status = 'available' from public.dining_tables where id = test.get('tx_m3')::uuid)
  and not exists (select 1 from public.table_sessions where table_id = test.get('tx_m1')::uuid and status = 'open'));
select test.ok('para uma comanda numerada nova (cria a Comanda 21)',
  public.transfer_session(test.get('tx_s1')::uuid, null, 21) @> '{"label": "Comanda 21"}');
select test.ok('o cartão da Comanda 21 foi criado',
  exists (select 1 from public.dining_tables where tenant_id = test.get('tx_T')::uuid and kind = 'tab' and tab_number = 21));
select test.ok('sem motivo o evento não tem a chave reason', test.tx_last('tx_s1') = '{"from": "Mesa 3", "to": "Comanda 21"}'::jsonb);
select test.ok('e de volta para a Mesa 1', public.transfer_session(test.get('tx_s1')::uuid, test.get('tx_m1')::uuid) @> '{"label": "Mesa 1"}');
select test.ok('o cartão da Comanda 21 fica livre para reaproveitar',
  not exists (select 1 from public.table_sessions s join public.dining_tables d on d.id = s.table_id
               where d.tenant_id = test.get('tx_T')::uuid and d.tab_number = 21 and s.status = 'open'));
select test.ok('Financeiro e estoque não mudaram com as trocas', test.tx_fin() = test.get('tx_fin0')::bigint and test.tx_stock('tx_chopp') = 46);

-- 4. Mover itens ---------------------------------------------------------------------------------------
select test.fails('lista vazia', format($$select public.move_table_items(%L, '[]'::jsonb, %L)$$, test.get('tx_s1'), test.get('tx_s2')), '22023');
select test.fails('item repetido na lista', format($$select public.move_table_items(%L, %L::jsonb, %L)$$, test.get('tx_s1'),
  jsonb_build_array(jsonb_build_object('id', test.tx_item('tx_s1', 'Água Troca')), jsonb_build_object('id', test.tx_item('tx_s1', 'Água Troca'))), test.get('tx_s2')), '22023');
select test.fails('quantidade maior que a pedida', format($$select public.move_table_items(%L, %L::jsonb, %L)$$, test.get('tx_s1'),
  jsonb_build_array(jsonb_build_object('id', test.tx_item('tx_s1', 'Água Troca'), 'quantity', 3)), test.get('tx_s2')), '22023');
select test.fails('item que não existe', format($$select public.move_table_items(%L, %L::jsonb, %L)$$, test.get('tx_s1'),
  jsonb_build_array(jsonb_build_object('id', gen_random_uuid())), test.get('tx_s2')), 'P0002');
select test.fails('item de outra comanda', format($$select public.move_table_items(%L, %L::jsonb, %L)$$, test.get('tx_s2'),
  jsonb_build_array(jsonb_build_object('id', test.tx_item('tx_s1', 'Água Troca'))), test.get('tx_s1')), 'P0002');
select test.fails('para a própria comanda', format($$select public.move_table_items(%L, %L::jsonb, %L)$$, test.get('tx_s1'),
  jsonb_build_array(jsonb_build_object('id', test.tx_item('tx_s1', 'Água Troca'))), test.get('tx_s1')), '22023');
select test.fails('dois destinos', format($$select public.move_table_items(%L, %L::jsonb, %L, %L)$$, test.get('tx_s1'),
  jsonb_build_array(jsonb_build_object('id', test.tx_item('tx_s1', 'Água Troca'))), test.get('tx_s2'), test.get('tx_m4')), '22023');

-- 4a. rodada inteira (as 2 águas) para a Mesa 2: muda de comanda sem criar pedido novo
insert into test.ctx select 'tx_orders0', count(*)::text from public.orders where tenant_id = test.get('tx_T')::uuid;
select test.ok('rodada inteira das águas vai para a Mesa 2',
  public.move_table_items(test.get('tx_s1')::uuid, jsonb_build_array(jsonb_build_object('id', test.tx_item('tx_s1', 'Água Troca'))),
                          test.get('tx_s2')::uuid, null, null, 'Pediu na mesa errada') @> '{"target_label": "Mesa 2", "items": 1}');
select test.ok('a rodada mudou de comanda (mesmo número, nenhum pedido novo)',
  (select table_session_id = test.get('tx_s2')::uuid and customer_name = 'Mesa 2' from public.orders where id = test.get('tx_r2')::uuid)
  and (select count(*) from public.orders where tenant_id = test.get('tx_T')::uuid) = test.get('tx_orders0')::bigint);
select test.ok('contas: Mesa 1 com 70 e Mesa 2 com 10', test.tx_bill('tx_s1') @> '{"subtotal": 70}' and test.tx_bill('tx_s2') @> '{"subtotal": 10}');
select test.ok('linha do tempo: saída na origem e entrada no destino, com itens e motivo',
  test.tx_last('tx_s1') = jsonb_build_object('to', 'Mesa 2', 'reason', 'Pediu na mesa errada',
                                             'items', jsonb_build_array(jsonb_build_object('name', 'Água Troca', 'quantity', 2, 'round', (select number from public.orders where id = test.get('tx_r2')::uuid))))
  and test.tx_events('tx_s2') = array['opened', 'items_moved_in']
  and test.tx_last('tx_s2') @> '{"from": "Mesa 1", "reason": "Pediu na mesa errada"}');

-- 4b. parte de uma rodada confirmada (1 dos 4 chopes) para a Mesa 4 (livre: abre a mesa)
select test.ok('1 chope vai para a Mesa 4, que estava livre e é aberta',
  public.move_table_items(test.get('tx_s1')::uuid, jsonb_build_array(jsonb_build_object('id', test.tx_item('tx_s1', 'Chopp Troca'), 'quantity', 1)),
                          null, test.get('tx_m4')::uuid) @> '{"target_label": "Mesa 4"}');
insert into test.ctx select 'tx_s4', id::text from public.table_sessions where table_id = test.get('tx_m4')::uuid and status = 'open';
insert into test.ctx select 'tx_r4', id::text from public.orders where table_session_id = test.get('tx_s4')::uuid;
select test.ok('a origem fica com 3 chopes (30) + porção (30) = 60 e recalculada',
  test.tx_bill('tx_s1') @> '{"subtotal": 60}'
  and (select subtotal = 60 and total = 60 from public.orders where id = test.get('tx_r1')::uuid)
  and (select quantity = 3 and total = 30 from public.order_items where order_id = test.get('tx_r1')::uuid and name = 'Chopp Troca'));
select test.ok('o destino ganha uma rodada nova com o mesmo status na cozinha (confirmada) e nota de origem',
  (select status = 'confirmed' and total = 10 and payment_method = 'tab' and fulfillment = 'dine_in' and notes like 'Itens transferidos de Mesa 1%'
     from public.orders where id = test.get('tx_r4')::uuid)
  and (select quantity = 1 and unit_price = 10 and product_id = test.get('tx_chopp')::uuid from public.order_items where order_id = test.get('tx_r4')::uuid));
select test.ok('a rodada transferida não aparece como "rodada lançada"', test.tx_events('tx_s4') = array['opened', 'items_moved_in']);
select test.ok('estoque: a baixa continua 4 chopes no total (passa 1 da origem para o destino)',
  test.tx_stock('tx_chopp') = 46
  and (select sum(qty_delta) = -3 from public.stock_movements where order_id = test.get('tx_r1')::uuid)
  and (select sum(qty_delta) = -1 from public.stock_movements where order_id = test.get('tx_r4')::uuid));
select test.ok('Financeiro: nenhuma receita criada pelos movimentos', test.tx_fin() = test.get('tx_fin0')::bigint);

-- 4c. para uma comanda numerada (Comanda 22, nova) e para a comanda aberta de uma mesa ocupada
select test.ok('a porção vai para a Comanda 22 (criada e aberta)',
  public.move_table_items(test.get('tx_s1')::uuid, jsonb_build_array(jsonb_build_object('id', test.tx_item('tx_s1', 'Porção Troca'))),
                          null, null, 22) @> '{"target_label": "Comanda 22"}');
insert into test.ctx select 'tx_s22', s.id::text from public.table_sessions s join public.dining_tables d on d.id = s.table_id
  where d.tenant_id = test.get('tx_T')::uuid and d.tab_number = 22 and s.status = 'open';
select test.ok('Mesa 1 com 30, Comanda 22 com 30', test.tx_bill('tx_s1') @> '{"subtotal": 30}' and test.tx_bill('tx_s22') @> '{"subtotal": 30}');
select test.ok('mesa ocupada como destino: vai para a comanda aberta dela',
  public.move_table_items(test.get('tx_s22')::uuid, jsonb_build_array(jsonb_build_object('id', test.tx_item('tx_s22', 'Porção Troca'))),
                          null, test.get('tx_m2')::uuid) ->> 'target_session_id' = test.get('tx_s2'));
select test.ok('a Comanda 22 fica vazia (aberta, sem consumo) e a Mesa 2 com 40',
  test.tx_bill('tx_s22') @> '{"subtotal": 0}' and test.tx_bill('tx_s2') @> '{"subtotal": 40}');

-- 4d. itens pagos não mudam de comanda
select test.ok('Mesa 2 paga a porção por itens', public.add_table_payment(test.get('tx_s2')::uuid, 1, 'pix', null, 'items', null,
  jsonb_build_array(jsonb_build_object('id', test.tx_item('tx_s2', 'Porção Troca')))) @> '{"amount": 30}');
insert into test.ctx values ('tx_fin1', test.tx_fin()::text);
select test.fails('item já pago não sai da comanda', format($$select public.move_table_items(%L, %L::jsonb, %L)$$, test.get('tx_s2'),
  jsonb_build_array(jsonb_build_object('id', test.tx_item('tx_s2', 'Porção Troca'))), test.get('tx_s1')), '22023');
select test.fails('item já pago não é corrigido', format($$select public.correct_table_item(%L, 0, 'erro')$$, test.tx_item('tx_s2', 'Porção Troca')), '22023');
select test.ok('a água (não paga) da Mesa 2 ainda pode ir para a Mesa 1',
  public.move_table_items(test.get('tx_s2')::uuid, jsonb_build_array(jsonb_build_object('id', test.tx_item('tx_s2', 'Água Troca'), 'quantity', 1)),
                          test.get('tx_s1')::uuid) @> '{"items": 1}');
select test.ok('saldo da Mesa 2: 35 de consumo, 30 pagos', test.tx_bill('tx_s2') @> '{"subtotal": 35, "paid": 30, "balance": 5}');
select test.ok('mover a última água deixa a conta igual ao pago (30): permitido, saldo zero',
  public.move_table_items(test.get('tx_s2')::uuid, jsonb_build_array(jsonb_build_object('id', test.tx_item('tx_s2', 'Água Troca'))),
                          test.get('tx_s1')::uuid) @> '{"items": 1}'
  and test.tx_bill('tx_s2') @> '{"subtotal": 30, "balance": 0}');
select test.ok('Financeiro: só a receita do pagamento (nenhuma duplicada pelos movimentos)', test.tx_fin() = test.get('tx_fin1')::bigint
  and test.get('tx_fin1')::bigint = test.get('tx_fin0')::bigint + 1);

-- 5. Corrigir e remover itens --------------------------------------------------------------------------
-- Mesa 1 agora: rodada 1 com 3 chopes (30) e duas rodadas de 1 água cada.
select test.ok('cenário de correção: Mesa 1 com 40', test.tx_bill('tx_s1') @> '{"subtotal": 40}');
select test.fails('sem motivo', format($$select public.correct_table_item(%L, 2, '  ')$$, test.tx_item('tx_s1', 'Chopp Troca')), '22023');
select test.fails('aumentar não é correção', format($$select public.correct_table_item(%L, 4, 'mais um')$$, test.tx_item('tx_s1', 'Chopp Troca')), '22023');
select test.fails('mesma quantidade', format($$select public.correct_table_item(%L, 3, 'nada')$$, test.tx_item('tx_s1', 'Chopp Troca')), '22023');
select test.fails('quantidade negativa', format($$select public.correct_table_item(%L, -1, 'nada')$$, test.tx_item('tx_s1', 'Chopp Troca')), '22023');
select test.ok('gerente corrige 3 → 2 chopes com motivo',
  public.correct_table_item(test.tx_item('tx_s1', 'Chopp Troca')::uuid, 2, 'Lançado a mais') @> '{"quantity": 2, "round_cancelled": false, "round_total": 20}');
select test.ok('evento "item corrigido" com rodada, de, para, valor e motivo',
  test.tx_last('tx_s1') = jsonb_build_object('number', (select number from public.orders where id = test.get('tx_r1')::uuid),
    'name', 'Chopp Troca', 'from', 3, 'to', 2, 'amount', 10.00, 'reason', 'Lançado a mais')
  and (select kind = 'item_corrected' from public.table_session_events where session_id = test.get('tx_s1')::uuid order by id desc limit 1));
select test.ok('estoque: o chope corrigido volta (baixa de 3 no total)', test.tx_stock('tx_chopp') = 47);
call test.login('tx.owner@t.local');
select test.ok('remover 2 → 0 do único item da rodada cancela a rodada',
  public.correct_table_item(test.tx_item('tx_s1', 'Chopp Troca')::uuid, 0, 'Cliente desistiu') @> '{"round_cancelled": true}');
select test.ok('rodada cancelada com o motivo, conta sem ela (10) e estoque todo devolvido',
  (select status = 'cancelled' and cancel_reason = 'Cliente desistiu' from public.orders where id = test.get('tx_r1')::uuid)
  and test.tx_bill('tx_s1') @> '{"subtotal": 10}' and test.tx_stock('tx_chopp') = 49
  and (select kind = 'round_cancelled' from public.table_session_events where session_id = test.get('tx_s1')::uuid order by id desc limit 1)
  and test.tx_last('tx_s1') @> '{"reason": "Cliente desistiu", "amount": 20}');
select test.ok('o histórico da rodada guarda a nota do cancelamento',
  exists (select 1 from public.order_status_history h where h.order_id = test.get('tx_r1')::uuid and h.to_status = 'cancelled' and h.note like '%Cliente desistiu%'));
select test.fails('rodada cancelada não é corrigida de novo', format($$select public.correct_table_item(%L, 0, 'de novo')$$,
  (select id from public.order_items where order_id = test.get('tx_r1')::uuid)), '22023');
-- Remover um item de rodada com mais itens: apaga só a linha
call test.login('tx.man@t.local');
insert into test.ctx values ('tx_r5', test.tx_round('tx_s1', jsonb_build_array(test.tx_line('tx_porcao', 1), test.tx_line('tx_agua', 2))));
select test.ok('remove a porção de uma rodada com porção + águas',
  public.correct_table_item((select id from public.order_items where order_id = test.get('tx_r5')::uuid and name = 'Porção Troca'), 0, 'Saiu errado') @> '{"round_cancelled": false, "round_total": 10}');
select test.ok('a linha some, a rodada continua com as águas e o evento é "item removido"',
  not exists (select 1 from public.order_items where order_id = test.get('tx_r5')::uuid and name = 'Porção Troca')
  and (select status = 'confirmed' and subtotal = 10 from public.orders where id = test.get('tx_r5')::uuid)
  and (select kind = 'item_removed' from public.table_session_events where session_id = test.get('tx_s1')::uuid order by id desc limit 1));

-- Guarda de saldo: com 15 pagos, a conta de 20 não pode ir abaixo de 15
select test.ok('Mesa 1 paga 15 em valor livre', public.add_table_payment(test.get('tx_s1')::uuid, 15, 'pix') @> '{"balance": 5}');
select test.fails('mover a rodada das águas deixaria a conta (10) menor que o pago (15)',
  format($$select public.move_table_items(%L, %L::jsonb, null, %L)$$, test.get('tx_s1'),
         jsonb_build_array(jsonb_build_object('id', (select id from public.order_items where order_id = test.get('tx_r5')::uuid))), test.get('tx_m3')), '22023');
select test.ok('a tentativa recusada não deixou nada para trás (Mesa 3 continua livre)',
  not exists (select 1 from public.table_sessions where table_id = test.get('tx_m3')::uuid and status = 'open'));
select test.fails('remover as águas também deixaria a conta menor que o pago',
  format($$select public.correct_table_item(%L, 0, 'erro')$$, (select id from public.order_items where order_id = test.get('tx_r5')::uuid)), '22023');
select test.ok('corrigir 2 → 1 água deixa a conta igual ao pago: permitido',
  public.correct_table_item((select id from public.order_items where order_id = test.get('tx_r5')::uuid), 1, 'Era uma só') @> '{"round_total": 5}'
  and test.tx_bill('tx_s1') @> '{"subtotal": 15, "balance": 0}');

-- 6. Conta fechada: nada muda -------------------------------------------------------------------------
select test.tx_ready('tx_s2');
select test.ok('Mesa 2 (quitada) é fechada', public.settle_table(test.get('tx_s2')::uuid) is not null);
select test.fails('comanda fechada não é transferida', format($$select public.transfer_session(%L, %L)$$, test.get('tx_s2'), test.get('tx_m2')), '22023');
select test.fails('comanda fechada não recebe itens', format($$select public.move_table_items(%L, %L::jsonb, %L)$$, test.get('tx_s1'),
  jsonb_build_array(jsonb_build_object('id', test.tx_item('tx_s1', 'Água Troca'))), test.get('tx_s2')), '22023');
select test.fails('comanda fechada não tem item corrigido', format($$select public.correct_table_item(%L, 0, 'erro')$$,
  (select oi.id from public.order_items oi join public.orders o on o.id = oi.order_id where o.table_session_id = test.get('tx_s2')::uuid limit 1)), '22023');
-- Mesa 4 (que recebeu o chope transferido) fecha pelo fechamento rápido
select test.tx_ready('tx_s4');
select test.ok('Mesa 4 fecha pelo fechamento rápido (rodada paga)', public.close_table(test.get('tx_s4')::uuid, 'pix') is not null);
select test.ok('a receita da Mesa 4 nasce uma vez só (pelo pagamento, nenhuma pela rodada transferida)',
  (select count(*) = 1 from public.financial_transactions f join public.table_payments p on p.id = f.table_payment_id where p.session_id = test.get('tx_s4')::uuid)
  and not exists (select 1 from public.financial_transactions where order_id = test.get('tx_r4')::uuid));

-- 7. Concorrência: travas -----------------------------------------------------------------------------
select test.ok('as funções travam a comanda, os pedidos e os itens (FOR UPDATE) e os cartões (advisory lock)',
  (select prosrc ~ 'lock_table_session' and prosrc ~* 'for update' from pg_proc where oid = 'public.move_table_items(uuid, jsonb, uuid, uuid, int, text)'::regprocedure)
  and (select prosrc ~ 'lock_table_session' and prosrc ~* 'for update' from pg_proc where oid = 'public.correct_table_item(uuid, int, text)'::regprocedure)
  and (select prosrc ~ 'pg_advisory_xact_lock' from pg_proc where oid = 'private.tab_for_number(uuid, int)'::regprocedure));

-- 8. Outras lojas intactas -------------------------------------------------------------------------
call test.su();
select test.ok('a loja BASIC de outra pessoa não foi tocada',
  not exists (select 1 from public.table_sessions where tenant_id = test.get('tx_U')::uuid)
  and not exists (select 1 from public.orders where tenant_id = test.get('tx_U')::uuid));
select test.ok('outras lojas intactas (pedidos, financeiro, comandas, estoque e permissões)', test.tx_fp() = test.get('tx_fp0'));

select count(*) from test.results;
