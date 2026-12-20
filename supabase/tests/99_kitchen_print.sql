-- =============================================================================
-- Cozinha e impressão das comandas (migration 0046): "Entregue ao cliente" por rodada na linha do
-- tempo (quem e quando), impressão incremental só das rodadas novas, reimpressão, parte de rodada
-- movida, rodadas antigas fora da fila de impressão, permissões (Garçom imprime e entrega; Cozinha
-- não; ninguém de outra loja) e nenhum dado de contato ou preço no que vai para o papel.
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
    raise exception 'ABORTADO: 99_kitchen_print.sql só roda no banco local descartável (dados reais detectados)';
  end if;
end $$;

-- 0. Aditiva ------------------------------------------------------------------------------------
select test.ok('nenhuma permissão nova e nenhum recurso novo de plano',
  (select count(*) = 3 from public.permissions where key like 'tables.%')
  and not exists (select 1 from public.permissions where key ilike '%print%')
  and not exists (select 1 from public.feature_catalog where key ilike '%print%' or key ilike '%kitchen%'));
select test.ok('Garçom continua só com ver e lançar nas mesas',
  (select array_agg(permission_key order by permission_key) from public.role_templates where base_role = 'waiter') = array['tables.create', 'tables.view']);
select test.ok('visitante não executa as funções novas; funcionário logado chama (a permissão é checada dentro)',
  not has_function_privilege('anon', 'public.kitchen_print_rounds(uuid, uuid[])', 'execute')
  and not has_function_privilege('anon', 'public.round_service_state(uuid)', 'execute')
  and has_function_privilege('authenticated', 'public.kitchen_print_rounds(uuid, uuid[])', 'execute')
  and has_function_privilege('authenticated', 'public.round_service_state(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'private.round_seq(uuid, uuid, uuid)', 'execute')
  and not has_function_privilege('authenticated', 'private.staff_name(uuid, uuid)', 'execute')
  and not has_function_privilege('authenticated', 'private.kitchen_print_since()', 'execute'));
select test.ok('tabela nova com RLS, só leitura para o painel e nada para o visitante',
  (select relrowsecurity from pg_class where oid = 'public.table_round_prints'::regclass)
  and has_table_privilege('authenticated', 'public.table_round_prints', 'select')
  and not has_table_privilege('authenticated', 'public.table_round_prints', 'insert')
  and not has_table_privilege('authenticated', 'public.table_round_prints', 'update')
  and not has_table_privilege('authenticated', 'public.table_round_prints', 'delete')
  and not has_table_privilege('anon', 'public.table_round_prints', 'select')
  and (select count(*) from pg_policies where tablename = 'table_round_prints') = 1);
select test.ok('serve_table_round, add_table_round e update_order_status não mudaram de assinatura',
  to_regprocedure('public.serve_table_round(uuid)') is not null
  and to_regprocedure('public.add_table_round(uuid, jsonb, text)') is not null
  and to_regprocedure('public.update_order_status(uuid, text, text)') is not null);

create function test.kp_fp() returns text language sql stable security definer as $$
  select md5(coalesce((select string_agg(to_jsonb(o)::text, '' order by o.id) from public.orders o where o.tenant_id not in (test.get('kp_T')::uuid, test.get('kp_U')::uuid)), '')
          || coalesce((select string_agg(to_jsonb(s)::text, '' order by s.id) from public.table_sessions s where s.tenant_id not in (test.get('kp_T')::uuid, test.get('kp_U')::uuid)), '')
          || coalesce((select string_agg(to_jsonb(e)::text, '' order by e.id) from public.table_session_events e where e.tenant_id not in (test.get('kp_T')::uuid, test.get('kp_U')::uuid)), '')
          || coalesce((select string_agg(to_jsonb(f)::text, '' order by f.id) from public.financial_transactions f where f.tenant_id not in (test.get('kp_T')::uuid, test.get('kp_U')::uuid)), '')) $$;
create function test.kp_round(p_session text, p_product text, p_qty int, p_notes text default null) returns text language sql security definer as
  $$ select public.add_table_round(test.get(p_session)::uuid,
       jsonb_build_array(jsonb_build_object('product_id', test.get(p_product), 'quantity', p_qty, 'notes', p_notes)))->>'order_id' $$;
create function test.kp_print(p_session text, p_orders text[] default null) returns jsonb language sql security definer as
  $$ select public.kitchen_print_rounds(test.get(p_session)::uuid, (select array_agg(test.get(x)::uuid) from unnest(p_orders) x)) $$;
create function test.kp_rounds(p_print jsonb) returns int[] language sql immutable as
  $$ select coalesce(array_agg((r->>'round')::int order by (r->>'round')::int), '{}') from jsonb_array_elements(p_print->'rounds') r $$;
create function test.kp_state(p_session text, p_order text) returns jsonb language sql security definer as
  $$ select r from jsonb_array_elements(public.round_service_state(test.get(p_session)::uuid)) r where r->>'order_id' = test.get(p_order) $$;
create function test.kp_pending(p_session text) returns int language sql security definer as
  $$ select count(*)::int from jsonb_array_elements(public.round_service_state(test.get(p_session)::uuid)) r where (r->>'kitchen_pending')::boolean $$;
create function test.kp_events(p_session text, p_kind text) returns bigint language sql stable security definer as
  $$ select count(*) from public.table_session_events where session_id = test.get(p_session)::uuid and kind = p_kind $$;
create function test.kp_last(p_session text, p_kind text) returns public.table_session_events language sql stable security definer as
  $$ select * from public.table_session_events where session_id = test.get(p_session)::uuid and kind = p_kind order by id desc limit 1 $$;
create function test.kp_ready(p_order text) returns void language plpgsql security definer as $$
begin
  perform public.update_order_status(test.get(p_order)::uuid, 'preparing');
  perform public.update_order_status(test.get(p_order)::uuid, 'ready');
end $$;
create function test.kp_item(p_order text) returns text language sql stable security definer as
  $$ select id::text from public.order_items where order_id = test.get(p_order)::uuid order by id limit 1 $$;
create function test.kp_num(p_order text) returns bigint language sql stable security definer as
  $$ select number from public.orders where id = test.get(p_order)::uuid $$;
create function test.kp_uid(p_email text) returns uuid language sql stable security definer as
  $$ select id from auth.users where email = p_email $$;
grant execute on all functions in schema test to anon, authenticated;

-- Cenário: loja MASTER (equipe de 5) com dono, gerente, atendente, garçom e cozinha; outra loja de outra pessoa.
insert into auth.users(email) values ('kp.owner@t.local'), ('kp.man@t.local'), ('kp.att@t.local'), ('kp.wai@t.local'),
  ('kp.kit@t.local'), ('kp.other@t.local');
call test.login('kp.owner@t.local');
insert into test.ctx values ('kp_T', public.create_tenant('Bar da Cozinha', 'bar-da-cozinha-kp', '41999997001', 'master', 'restaurante')::text);
select public.add_member(test.get('kp_T')::uuid, 'kp.man@t.local', (select id from public.roles where tenant_id = test.get('kp_T')::uuid and key = 'manager'), 'Gerente Lia');
select public.add_member(test.get('kp_T')::uuid, 'kp.att@t.local', (select id from public.roles where tenant_id = test.get('kp_T')::uuid and key = 'attendant'), 'Atendente Rui');
select public.add_member(test.get('kp_T')::uuid, 'kp.wai@t.local', (select id from public.roles where tenant_id = test.get('kp_T')::uuid and key = 'waiter'), 'Garçom Téo');
select public.add_member(test.get('kp_T')::uuid, 'kp.kit@t.local', (select id from public.roles where tenant_id = test.get('kp_T')::uuid and key = 'kitchen'), 'Cozinha Ana');
call test.login('kp.other@t.local');
insert into test.ctx values ('kp_U', public.create_tenant('Outro Bar da Cozinha', 'outro-bar-cozinha-kp', '41999997002', 'basic', 'restaurante')::text);
call test.su();
insert into test.ctx values ('kp_fp0', test.kp_fp());
update public.tenant_settings set min_order_value = 0, payment_methods = array['pix', 'cash']
 where tenant_id in (test.get('kp_T')::uuid, test.get('kp_U')::uuid);
insert into public.products(tenant_id, name, price) values (test.get('kp_T')::uuid, 'Burger Cozinha', 30),
  (test.get('kp_T')::uuid, 'Suco Cozinha', 8), (test.get('kp_T')::uuid, 'Fritas Cozinha', 20);
insert into test.ctx select 'kp_burger', id::text from public.products where tenant_id = test.get('kp_T')::uuid and name = 'Burger Cozinha';
insert into test.ctx select 'kp_suco', id::text from public.products where tenant_id = test.get('kp_T')::uuid and name = 'Suco Cozinha';
insert into test.ctx select 'kp_fritas', id::text from public.products where tenant_id = test.get('kp_T')::uuid and name = 'Fritas Cozinha';
insert into public.dining_tables(tenant_id, label) values (test.get('kp_T')::uuid, 'Mesa 1'), (test.get('kp_T')::uuid, 'Mesa 2');
insert into test.ctx select 'kp_m' || right(label, 1), id::text from public.dining_tables where tenant_id = test.get('kp_T')::uuid and label like 'Mesa _';
insert into public.dining_tables(tenant_id, label) values (test.get('kp_U')::uuid, 'Mesa Fora');
insert into test.ctx select 'kp_mfora', id::text from public.dining_tables where tenant_id = test.get('kp_U')::uuid;

-- 1. Garçom abre a Mesa 1 (cliente com telefone) e lança duas rodadas ------------------------------
call test.login('kp.wai@t.local');
insert into test.ctx select 'kp_s1', public.open_service(test.get('kp_T')::uuid, test.get('kp_m1')::uuid, 3, 'Ana Paula Souza', '41988887777')->>'session_id';
insert into test.ctx values ('kp_r1', test.kp_round('kp_s1', 'kp_burger', 2, 'sem cebola'));
insert into test.ctx values ('kp_r2', test.kp_round('kp_s1', 'kp_suco', 3));
select test.ok('duas rodadas novas, ambas aguardando impressão', test.kp_pending('kp_s1') = 2
  and test.kp_state('kp_s1', 'kp_r1') @> '{"round": 1, "kitchen_pending": true}'
  and test.kp_state('kp_s1', 'kp_r2') @> '{"round": 2, "kitchen_pending": true}'
  and test.kp_state('kp_s1', 'kp_r1')->>'printed_at' is null);

-- 2. Impressão incremental -------------------------------------------------------------------------
insert into test.ctx values ('kp_p1', test.kp_print('kp_s1')::text);
select test.ok('primeira impressão leva as rodadas 1 e 2, sem reimpressão', test.kp_rounds(test.get('kp_p1')::jsonb) = array[1, 2]
  and not exists (select 1 from jsonb_array_elements(test.get('kp_p1')::jsonb->'rounds') r where (r->>'reprint')::boolean));
select test.ok('ticket identifica a mesa, o responsável, quem lançou e o primeiro nome do cliente',
  test.get('kp_p1')::jsonb @> '{"table": {"label": "Mesa 1", "kind": "table"}, "responsible": "Garçom Téo", "printed_by": "Garçom Téo", "customer_first_name": "Ana", "guests": 3}'
  and (test.get('kp_p1')::jsonb->'rounds'->0) @> '{"launched_by": "Garçom Téo"}');
select test.ok('itens com quantidade e observação, na ordem da rodada',
  (test.get('kp_p1')::jsonb->'rounds'->0->'items') @> '[{"name": "Burger Cozinha", "quantity": 2, "notes": "sem cebola"}]'
  and (test.get('kp_p1')::jsonb->'rounds'->1->'items') @> '[{"name": "Suco Cozinha", "quantity": 3}]');
select test.ok('nada de telefone, sobrenome, preço ou total no que vai para o papel',
  test.get('kp_p1') not like '%41988887777%' and test.get('kp_p1') not like '%988887777%' and test.get('kp_p1') not like '%Souza%'
  and test.get('kp_p1') not like '%"total"%' and test.get('kp_p1') not like '%"price"%' and test.get('kp_p1') not like '%phone%');
select test.ok('impressão registrada: quem imprimiu e quando, e linha do tempo com as rodadas',
  (select count(*) from public.table_round_prints where order_id in (test.get('kp_r1')::uuid, test.get('kp_r2')::uuid)
     and kind = 'printed' and printed_by = test.kp_uid('kp.wai@t.local')) = 2
  and test.kp_events('kp_s1', 'kitchen_printed') = 1
  and (test.kp_last('kp_s1', 'kitchen_printed')).data @> '{"rounds": [1, 2], "reprint": false}'
  and (test.kp_last('kp_s1', 'kitchen_printed')).actor_id = test.kp_uid('kp.wai@t.local'));
select test.ok('situação: impressas por Garçom Téo e nada pendente', test.kp_pending('kp_s1') = 0
  and test.kp_state('kp_s1', 'kp_r1') @> '{"printed_by": "Garçom Téo", "print_kind": "printed", "kitchen_pending": false}'
  and test.kp_state('kp_s1', 'kp_r1')->>'printed_at' is not null);
select test.ok('imprimir de novo sem nada novo não manda nada', test.kp_rounds(test.kp_print('kp_s1')) = '{}');
select test.ok('nem grava evento', test.kp_events('kp_s1', 'kitchen_printed') = 1);

insert into test.ctx values ('kp_r3', test.kp_round('kp_s1', 'kp_fritas', 1));
select test.ok('rodada 3 nova: só ela fica pendente', test.kp_pending('kp_s1') = 1 and test.kp_state('kp_s1', 'kp_r3') @> '{"round": 3, "kitchen_pending": true}');
select test.ok('segunda impressão leva só a rodada 3 (nada dos itens antigos)', test.kp_rounds(test.kp_print('kp_s1')) = array[3]);
select test.ok('e grava um segundo evento de impressão só com a rodada 3', test.kp_events('kp_s1', 'kitchen_printed') = 2
  and (test.kp_last('kp_s1', 'kitchen_printed')).data @> '{"rounds": [3], "reprint": false}');

-- 3. Reimpressão escolhida ---------------------------------------------------------------------------
insert into test.ctx values ('kp_p2', test.kp_print('kp_s1', array['kp_r1'])::text);
select test.ok('reimpressão da rodada 1: marcada como reimpressão, sem duplicar o registro',
  test.kp_rounds(test.get('kp_p2')::jsonb) = array[1] and (test.get('kp_p2')::jsonb->'rounds'->0) @> '{"reprint": true}'
  and (select count(*) from public.table_round_prints where order_id = test.get('kp_r1')::uuid) = 1
  and (test.kp_last('kp_s1', 'kitchen_printed')).data @> '{"rounds": [1], "reprint": true}');
select test.fails('lista vazia', format($$select public.kitchen_print_rounds(%L, '{}'::uuid[])$$, test.get('kp_s1')), '22023');

-- 4. Rodada cancelada antes de imprimir não vai para a cozinha ----------------------------------------
insert into test.ctx values ('kp_r4', test.kp_round('kp_s1', 'kp_suco', 1));
call test.login('kp.man@t.local');
select public.update_order_status(test.get('kp_r4')::uuid, 'cancelled', 'teste');
call test.login('kp.wai@t.local');
select test.ok('rodada cancelada não fica pendente nem sai na impressão', test.kp_pending('kp_s1') = 0
  and test.kp_rounds(test.kp_print('kp_s1')) = '{}');
select test.fails('rodada cancelada não é reimpressa', format($$select public.kitchen_print_rounds(%L, array[%L]::uuid[])$$, test.get('kp_s1'), test.get('kp_r4')), 'P0002');

-- 5. Rodadas anteriores à fase 4 não entram como novas (comanda própria, para não mexer na numeração) ------
insert into test.ctx select 'kp_s4', public.open_tab(test.get('kp_T')::uuid, 9)->>'session_id';
insert into test.ctx values ('kp_r5', test.kp_round('kp_s4', 'kp_suco', 1));
call test.su();
update public.orders set created_at = private.kitchen_print_since() - interval '1 minute' where id = test.get('kp_r5')::uuid;
call test.login('kp.wai@t.local');
select test.ok('rodada lançada antes da migração não fica pendente', test.kp_pending('kp_s4') = 0);
select test.ok('nem sai sozinha na impressão', test.kp_rounds(test.kp_print('kp_s4')) = '{}');
select test.ok('mas pode ser impressa se o garçom escolher', test.kp_rounds(test.kp_print('kp_s4', array['kp_r5'])) = array[1]);
select test.ok('e fica registrada como impressa', (select count(*) from public.table_round_prints where order_id = test.get('kp_r5')::uuid) = 1);

-- 6. Entregue ao cliente ------------------------------------------------------------------------------
select test.fails('rodada ainda na cozinha não é entregue (regra de status igual)', format($$select public.serve_table_round(%L)$$, test.get('kp_r2')), '22023');
call test.login('kp.man@t.local');
select test.kp_ready('kp_r1');
select test.kp_ready('kp_r2');
select test.ok('cozinha pronta não grava entrega', test.kp_events('kp_s1', 'round_served') = 0);
call test.login('kp.kit@t.local');
select test.fails('cozinha não marca entrega ao cliente', format($$select public.serve_table_round(%L)$$, test.get('kp_r1')), '42501');
call test.login('kp.wai@t.local');
select test.ok('garçom marca a rodada 1 como entregue', public.serve_table_round(test.get('kp_r1')::uuid) @> '{"status": "delivered"}');
select test.ok('linha do tempo: rodada 1 entregue, com quem marcou, quando e o número do pedido',
  test.kp_events('kp_s1', 'round_served') = 1
  and (test.kp_last('kp_s1', 'round_served')).data = jsonb_build_object('order_id', test.get('kp_r1'), 'round', 1,
        'number', test.kp_num('kp_r1'), 'note', 'Rodada servida na mesa')
  and (test.kp_last('kp_s1', 'round_served')).actor_id = test.kp_uid('kp.wai@t.local')
  and (test.kp_last('kp_s1', 'round_served')).created_at is not null);
select test.ok('situação da rodada 1: entregue por Garçom Téo',
  test.kp_state('kp_s1', 'kp_r1') @> '{"status": "delivered", "served_by": "Garçom Téo", "served_note": "Rodada servida na mesa"}'
  and test.kp_state('kp_s1', 'kp_r1')->>'served_at' is not null
  and test.kp_state('kp_s1', 'kp_r2')->>'served_at' is null);
select test.fails('não entrega duas vezes', format($$select public.serve_table_round(%L)$$, test.get('kp_r1')), '22023');
select test.ok('a entrega não mexe na impressão', test.kp_state('kp_s1', 'kp_r1') @> '{"print_kind": "printed"}');
call test.login('kp.att@t.local');
select test.ok('atendente também marca entrega (rodada 2)', public.serve_table_round(test.get('kp_r2')::uuid) @> '{"status": "delivered"}');
select test.ok('e a situação mostra quem entregou', test.kp_state('kp_s1', 'kp_r2') @> '{"served_by": "Atendente Rui"}');

-- 7. Permissões e isolamento -------------------------------------------------------------------------
call test.login('kp.kit@t.local');
select test.fails('cozinha não imprime pela comanda', format($$select public.kitchen_print_rounds(%L)$$, test.get('kp_s1')), '42501');
select test.fails('cozinha não vê a situação das rodadas da comanda', format($$select public.round_service_state(%L)$$, test.get('kp_s1')), '42501');
select test.ok('cozinha não lê o registro de impressões', (select count(*) from public.table_round_prints) = 0);
call test.login('kp.wai@t.local');
select test.ok('garçom lê o registro de impressões da própria loja', (select count(*) from public.table_round_prints) = 4);
call test.login('kp.other@t.local');
select test.fails('outra loja não imprime a comanda', format($$select public.kitchen_print_rounds(%L)$$, test.get('kp_s1')), 'P0002');
select test.fails('outra loja não vê a situação', format($$select public.round_service_state(%L)$$, test.get('kp_s1')), 'P0002');
select test.ok('outra loja não lê o registro de impressões', (select count(*) from public.table_round_prints) = 0);
insert into test.ctx select 'kp_sU', public.open_service(test.get('kp_U')::uuid, test.get('kp_mfora')::uuid, 1)->>'session_id';
call test.login('kp.wai@t.local');
select test.fails('rodada de outra comanda não entra na reimpressão', format($$select public.kitchen_print_rounds(%L, array[%L]::uuid[])$$,
  test.get('kp_sU'), test.get('kp_r1')), 'P0002');
call test.login('kp.man@t.local');
select test.fails('gerente desta loja não imprime comanda da outra', format($$select public.kitchen_print_rounds(%L)$$, test.get('kp_sU')), 'P0002');
select test.fails('nem mistura rodada de outra comanda', format($$select public.kitchen_print_rounds(%L, array[%L]::uuid[])$$,
  test.get('kp_s1'), gen_random_uuid()), 'P0002');
call test.login('kp.man@t.local');
select test.fails('gerente não insere impressão à mão', format($$insert into public.table_round_prints(tenant_id, order_id) values (%L, %L)$$,
  test.get('kp_T'), test.get('kp_r3')), '42501');

-- 8. Parte de rodada movida (fase 3) -----------------------------------------------------------------
call test.login('kp.wai@t.local');
insert into test.ctx select 'kp_s2', public.open_service(test.get('kp_T')::uuid, test.get('kp_m2')::uuid, 2)->>'session_id';
insert into test.ctx values ('kp_r6', test.kp_round('kp_s2', 'kp_burger', 3));
select test.ok('Mesa 2: rodada impressa', test.kp_rounds(test.kp_print('kp_s2')) = array[1]);
insert into test.ctx values ('kp_r7', test.kp_round('kp_s2', 'kp_suco', 2));
call test.login('kp.man@t.local');
insert into test.ctx values ('kp_orders0', (select count(*) from public.orders where tenant_id = test.get('kp_T')::uuid)::text);
select public.move_table_items(test.get('kp_s2')::uuid, jsonb_build_array(jsonb_build_object('id', test.kp_item('kp_r6'), 'quantity', 1)),
                               test.get('kp_s1')::uuid, null, null, 'Pediu na outra mesa');
insert into test.ctx select 'kp_r8', id::text from public.orders where table_session_id = test.get('kp_s1')::uuid and notes like 'Itens transferidos de Mesa 2%';
select test.ok('1 burger (de rodada já impressa) vira pedido novo na Mesa 1 e conta como impresso',
  (select count(*) from public.orders where tenant_id = test.get('kp_T')::uuid) = test.get('kp_orders0')::bigint + 1
  and (select kind from public.table_round_prints where order_id = test.get('kp_r8')::uuid) = 'moved'
  and test.kp_pending('kp_s1') = 0 and test.kp_state('kp_s1', 'kp_r8') @> '{"print_kind": "moved", "kitchen_pending": false}');
select public.move_table_items(test.get('kp_s2')::uuid, jsonb_build_array(jsonb_build_object('id', test.kp_item('kp_r7'), 'quantity', 1)),
                               test.get('kp_s1')::uuid, null, null, 'Pediu na outra mesa');
insert into test.ctx select 'kp_r9', id::text from public.orders where table_session_id = test.get('kp_s1')::uuid and notes like 'Itens transferidos de Mesa 2%'
  and id <> test.get('kp_r8')::uuid;
select test.ok('1 suco (de rodada ainda não impressa) chega na Mesa 1 pendente de impressão; a origem também segue pendente',
  not exists (select 1 from public.table_round_prints where order_id = test.get('kp_r9')::uuid)
  and test.kp_pending('kp_s1') = 1 and test.kp_pending('kp_s2') = 1);
call test.login('kp.wai@t.local');
select test.ok('Mesa 1 imprime só o suco que chegou', (select array_agg(i->>'name') from jsonb_array_elements(test.kp_print('kp_s1')->'rounds') r,
  jsonb_array_elements(r->'items') i) = array['Suco Cozinha']);
select test.ok('Mesa 2 imprime só o suco que ficou (rodada 2)', test.kp_rounds(test.kp_print('kp_s2')) = array[2]);
select test.ok('e nada fica pendente na Mesa 2', test.kp_pending('kp_s2') = 0);

-- 9. Comanda numerada e fechamento --------------------------------------------------------------------
insert into test.ctx select 'kp_s3', public.open_tab(test.get('kp_T')::uuid, 7)->>'session_id';
insert into test.ctx values ('kp_r10', test.kp_round('kp_s3', 'kp_fritas', 2));
insert into test.ctx values ('kp_p3', test.kp_print('kp_s3')::text);
select test.ok('ticket da comanda numerada: Comanda 07, rodada 1, sem cliente', test.get('kp_p3')::jsonb @> '{"table": {"label": "Comanda 07", "kind": "tab", "tab_number": 7}}'
  and test.get('kp_p3')::jsonb->>'customer_first_name' is null and test.kp_rounds(test.get('kp_p3')::jsonb) = array[1]);
call test.login('kp.man@t.local');
select test.kp_ready('kp_r10');
select public.add_table_payment(test.get('kp_s3')::uuid, 40, 'pix', null, 'amount', null, null);
select test.ok('fechar a conta funciona com a rodada pronta', public.settle_table(test.get('kp_s3')::uuid) is not null);
select test.ok('e entrega a rodada sem um evento por rodada (o "closed" já registra)',
  test.kp_events('kp_s3', 'round_served') = 0 and test.kp_events('kp_s3', 'closed') = 1);
call test.login('kp.wai@t.local');
select test.fails('comanda fechada não imprime', format($$select public.kitchen_print_rounds(%L)$$, test.get('kp_s3')), '22023');
select test.ok('situação continua legível depois de fechada', test.kp_state('kp_s3', 'kp_r10') @> '{"status": "delivered", "served_by": "Gerente Lia", "served_note": "Conta da mesa fechada"}');

-- 10. Pedidos que não são de comanda não ganham evento nem registro -----------------------------------
call test.su();
select test.ok('nenhum evento de entrega fora de comanda e nenhuma impressão de pedido comum',
  not exists (select 1 from public.table_round_prints p join public.orders o on o.id = p.order_id where o.table_session_id is null));
select test.ok('outras lojas intactas (pedidos, comandas, eventos e financeiro)', test.kp_fp() = test.get('kp_fp0'));
select test.ok('a loja de fora só tem a comanda aberta no teste, sem impressão nem entrega',
  not exists (select 1 from public.table_round_prints where tenant_id = test.get('kp_U')::uuid)
  and not exists (select 1 from public.table_session_events where tenant_id = test.get('kp_U')::uuid and kind in ('round_served', 'kitchen_printed')));

select count(*) from test.results;
