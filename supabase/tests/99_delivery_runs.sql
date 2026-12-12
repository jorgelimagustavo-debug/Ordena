-- =============================================================================
-- ORDENA — Despacho de entregas em lote + código do talão (migration 0036).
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
    raise exception 'ABORTADO: 99_delivery_runs.sql só roda no banco local descartável (dados reais detectados)';
  end if;
end $$;

-- 0. Aditiva -------------------------------------------------------------------------
select test.ok('colunas novas em deliveries: nulas e sem valor padrão',
  (select count(*) = 3 and bool_and(is_nullable = 'YES' and column_default is null) from information_schema.columns
    where table_schema = 'public' and table_name = 'deliveries' and column_name in ('run_id', 'run_position', 'checked_at')));
select test.ok('nenhuma entrega existente nasce em saída', not exists (select 1 from public.deliveries where run_id is not null));
select test.ok('nenhuma permissão nova de entregas', (select count(*) from public.permissions where key like 'deliver%' or key like 'courier%') = 4);
select test.ok('nenhum papel ganhou permissão nova', not exists (select 1 from public.role_permissions where permission_key like '%run%' or permission_key like '%dispatch%'));
select test.ok('nenhum recurso de plano novo', not exists (select 1 from public.feature_catalog where key like '%run%' or key like '%dispatch%' or key like '%lote%'));
select test.ok('RLS ligada em delivery_runs', (select relrowsecurity from pg_class where oid = 'public.delivery_runs'::regclass));
select test.ok('delivery_runs no realtime (quando a publicação existe)', not exists (select 1 from pg_publication where pubname = 'supabase_realtime')
  or exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'delivery_runs'));
select test.ok('cliente não escreve direto em delivery_runs',
  not has_table_privilege('authenticated', 'public.delivery_runs', 'insert') and not has_table_privilege('authenticated', 'public.delivery_runs', 'update')
  and not has_table_privilege('authenticated', 'public.delivery_runs', 'delete') and not has_table_privilege('anon', 'public.delivery_runs', 'select'));
select test.ok('visitante não executa as funções de saída',
  not has_function_privilege('anon', 'public.create_delivery_run(uuid, uuid, uuid[])', 'execute')
  and not has_function_privilege('anon', 'public.courier_check_code(uuid, text)', 'execute')
  and not has_function_privilege('anon', 'public.dispatch_delivery_run(uuid)', 'execute'));

-- 1. Código do talão (Luhn) ----------------------------------------------------------
select test.ok('Luhn: vetor clássico 7992739871 -> 3', private.dispatch_check_digit(7992739871) = 3);
select test.ok('código de 1234 = 1234-4; de 7 = 7-5; de 100 = 100-8',
  private.dispatch_code(1234) = '1234-4' and private.dispatch_code(7) = '7-5' and private.dispatch_code(100) = '100-8');
select test.ok('leitura aceita com e sem traço, com # e espaços',
  private.parse_dispatch_code('1234-4') = 1234 and private.parse_dispatch_code('12344') = 1234
  and private.parse_dispatch_code(' #1234 - 4 ') = 1234 and private.parse_dispatch_code('7-5') = 7);
select test.ok('dígito errado, letras, zero ou vazio são recusados',
  private.parse_dispatch_code('1234-5') is null and private.parse_dispatch_code('12a4-4') is null
  and private.parse_dispatch_code('0-0') is null and private.parse_dispatch_code('') is null and private.parse_dispatch_code(null) is null);
select test.ok('troca de dois dígitos vizinhos é detectada', private.parse_dispatch_code('2134-4') is null and private.parse_dispatch_code('1324-4') is null);
select test.ok('dígito verificador sempre de 0 a 9 (1 a 99999)',
  (select bool_and(private.dispatch_check_digit(n) between 0 and 9 and private.parse_dispatch_code(private.dispatch_code(n)) = n) from generate_series(1, 99999) n));

-- 2. Cenário -----------------------------------------------------------------------------
create function test.dr_fp() returns text language sql stable security definer as $$
  select md5(coalesce((select string_agg(to_jsonb(o)::text, '' order by o.id) from public.orders o where o.tenant_id <> test.get('dr_T')::uuid), '')
          || coalesce((select string_agg(to_jsonb(d)::text, '' order by d.id) from public.deliveries d where d.tenant_id <> test.get('dr_T')::uuid), '')
          || coalesce((select string_agg(rp.role_id::text || rp.permission_key, '' order by rp.role_id, rp.permission_key) from public.role_permissions rp), '')) $$;
create function test.dr_order(p_name text) returns uuid language plpgsql security definer as $$
begin
  return public.create_manual_order(test.get('dr_T')::uuid, p_name, '41988887777', 'delivery', 'cash',
    jsonb_build_array(jsonb_build_object('product_id', test.get('dr_P'), 'quantity', 1)),
    '{"street":"Rua das Flores","number":"10","neighborhood":"Centro"}'::jsonb, null, 50);
end $$;
create function test.dr_num(p_order text) returns bigint language sql stable security definer as
  $$ select number from public.orders where id = test.get(p_order)::uuid $$;
create function test.dr_code(p_order text) returns text language sql stable security definer as
  $$ select private.dispatch_code(test.dr_num(p_order)) $$;
create function test.dr_badcode(p_order text) returns text language sql stable security definer as
  $$ select test.dr_num(p_order) || '-' || ((private.dispatch_check_digit(test.dr_num(p_order)) + 1) % 10) $$;
create function test.dr_ost(p_order text) returns text language sql stable security definer as
  $$ select status from public.orders where id = test.get(p_order)::uuid $$;
create function test.dr_del(p_order text) returns public.deliveries language sql stable security definer as
  $$ select * from public.deliveries where order_id = test.get(p_order)::uuid $$;
create function test.dr_run(p_run text) returns public.delivery_runs language sql stable security definer as
  $$ select * from public.delivery_runs where id = test.get(p_run)::uuid $$;
grant execute on all functions in schema test to anon, authenticated;

insert into auth.users(email) values ('dr.owner@t.local'), ('dr.man@t.local'), ('dr.att@t.local'), ('dr.kit@t.local'),
  ('dr.c1@t.local'), ('dr.c2@t.local'), ('dr.other@t.local'), ('dr.oc@t.local');
call test.login('dr.owner@t.local');
insert into test.ctx values ('dr_T', public.create_tenant('Saída em Lote', 'saida-lote-dr', '41999994001', 'pro', 'pizzaria')::text);
select public.add_member(test.get('dr_T')::uuid, 'dr.man@t.local', (select id from public.roles where tenant_id = test.get('dr_T')::uuid and key = 'manager'), 'Gerente');
select public.add_member(test.get('dr_T')::uuid, 'dr.att@t.local', (select id from public.roles where tenant_id = test.get('dr_T')::uuid and key = 'attendant'), 'Atendente');
select public.add_member(test.get('dr_T')::uuid, 'dr.kit@t.local', (select id from public.roles where tenant_id = test.get('dr_T')::uuid and key = 'kitchen'), 'Cozinha');
select public.add_member(test.get('dr_T')::uuid, 'dr.c1@t.local', (select id from public.roles where tenant_id = test.get('dr_T')::uuid and key = 'courier'), 'Moto 1');
select public.add_member(test.get('dr_T')::uuid, 'dr.c2@t.local', (select id from public.roles where tenant_id = test.get('dr_T')::uuid and key = 'courier'), 'Moto 2');
insert into test.ctx values
  ('dr_C1', public.upsert_courier(test.get('dr_T')::uuid, null, 'Moto 1', '41955550001', 'Moto',
     (select id from public.tenant_users where user_id = test.uid('dr.c1@t.local')), true)::text),
  ('dr_C2', public.upsert_courier(test.get('dr_T')::uuid, null, 'Moto 2', '41955550002', 'Moto',
     (select id from public.tenant_users where user_id = test.uid('dr.c2@t.local')), true)::text),
  ('dr_C3', public.upsert_courier(test.get('dr_T')::uuid, null, 'Sem login', '41955550003', 'Bike', null, true)::text);
update public.tenant_settings set accepts_delivery = true, default_delivery_fee = 5, min_order_value = 0 where tenant_id = test.get('dr_T')::uuid;
insert into test.ctx values ('dr_P', null);
call test.su();
with c as (insert into public.categories(tenant_id, name) values (test.get('dr_T')::uuid, 'Pizzas Lote') returning id),
     p as (insert into public.products(tenant_id, category_id, name, price, is_active) select test.get('dr_T')::uuid, c.id, 'Pizza Lote', 40, true from c returning id)
update test.ctx set v = (select id::text from p) where k = 'dr_P';

call test.login('dr.other@t.local');
insert into test.ctx values ('dr_U', public.create_tenant('Outra Pizzaria', 'outra-lote-dr', '41999994002', 'basic', 'pizzaria')::text);
select public.add_member(test.get('dr_U')::uuid, 'dr.oc@t.local', (select id from public.roles where tenant_id = test.get('dr_U')::uuid and key = 'courier'), 'Moto U');
select public.upsert_courier(test.get('dr_U')::uuid, null, 'Moto U', '41955550009', 'Moto',
  (select id from public.tenant_users where user_id = test.uid('dr.oc@t.local')), true);
call test.su();
insert into test.ctx values ('dr_fp0', test.dr_fp());

-- pedidos de entrega do balcão: o1..o5 prontos, o6 só confirmado
call test.login('dr.att@t.local');
insert into test.ctx select 'o' || g, test.dr_order('Cliente ' || g)::text from generate_series(1, 6) g;
select public.update_order_status(test.get('o' || g)::uuid, 'confirmed') from generate_series(1, 6) g;
select public.update_order_status(test.get('o' || g)::uuid, 'ready') from generate_series(1, 5) g;
select test.ok('cenário: 5 prontos e 1 confirmado, todos de entrega',
  (select count(*) filter (where status = 'ready') = 5 and count(*) filter (where status = 'confirmed') = 1 and bool_and(fulfillment = 'delivery')
     from public.orders where tenant_id = test.get('dr_T')::uuid));

-- 3. Montar a saída (loja) -----------------------------------------------------------------
select test.fails('só pedidos prontos entram na saída',
  format($$select public.create_delivery_run(%L, %L, array[%L, %L]::uuid[])$$, test.get('dr_T'), test.get('dr_C1'), test.get('o1'), test.get('o6')), '22023');
select test.ok('recusa sem efeito: nenhuma entrega criada', not exists (select 1 from public.deliveries where tenant_id = test.get('dr_T')::uuid));
select test.fails('entregador sem login não monta saída',
  format($$select public.create_delivery_run(%L, %L, array[%L]::uuid[])$$, test.get('dr_T'), test.get('dr_C3'), test.get('o1')), '22023');
select test.fails('saída vazia', format($$select public.create_delivery_run(%L, %L, '{}'::uuid[])$$, test.get('dr_T'), test.get('dr_C1')), '22023');
select test.fails('pedido repetido', format($$select public.create_delivery_run(%L, %L, array[%L, %L]::uuid[])$$, test.get('dr_T'), test.get('dr_C1'), test.get('o1'), test.get('o1')), '22023');
select test.fails('entregador de outra loja', format($$select public.create_delivery_run(%L, (select id from public.couriers where name = 'Moto U'), array[%L]::uuid[])$$, test.get('dr_T'), test.get('o1')), '22023');
call test.login('dr.kit@t.local');
select test.fails('cozinha não monta saída', format($$select public.create_delivery_run(%L, %L, array[%L]::uuid[])$$, test.get('dr_T'), test.get('dr_C1'), test.get('o1')), '42501');
call test.login('dr.c1@t.local');
select test.fails('entregador não monta saída', format($$select public.create_delivery_run(%L, %L, array[%L]::uuid[])$$, test.get('dr_T'), test.get('dr_C1'), test.get('o1')), '42501');
call test.login('dr.other@t.local');
select test.fails('dono de outra loja: não encontrada', format($$select public.create_delivery_run(%L, %L, array[%L]::uuid[])$$, test.get('dr_T'), test.get('dr_C1'), test.get('o1')), 'P0002');

call test.login('dr.att@t.local');
insert into test.ctx values ('R1', public.create_delivery_run(test.get('dr_T')::uuid, test.get('dr_C1')::uuid,
  array[test.get('o1'), test.get('o2')]::uuid[])::text);
select test.ok('saída aberta com 2 paradas na ordem escolhida',
  (test.dr_run('R1')).status = 'open' and (test.dr_del('o1')).run_position = 1 and (test.dr_del('o2')).run_position = 2
  and (test.dr_del('o1')).run_id = test.get('R1')::uuid and (test.dr_del('o1')).status = 'assigned' and (test.dr_del('o1')).checked_at is null);
select test.ok('paradas usam a regra de sempre: entregador, taxa e quem atribuiu',
  (test.dr_del('o1')).courier_id = test.get('dr_C1')::uuid and (test.dr_del('o1')).fee = 5 and (test.dr_del('o1')).assigned_by = test.uid('dr.att@t.local'));
select test.ok('pedidos continuam prontos até a saída', (select bool_and(status = 'ready') from public.orders where id in (test.get('o1')::uuid, test.get('o2')::uuid)));
select test.fails('uma saída em montagem por entregador',
  format($$select public.create_delivery_run(%L, %L, array[%L]::uuid[])$$, test.get('dr_T'), test.get('dr_C1'), test.get('o3')), '22023');
select test.fails('pedido não entra em duas saídas',
  format($$select public.create_delivery_run(%L, %L, array[%L]::uuid[])$$, test.get('dr_T'), test.get('dr_C2'), test.get('o1')), '22023');

select public.delivery_run_add(test.get('R1')::uuid, test.get('o3')::uuid);
select test.ok('adicionar: vai para o fim', (test.dr_del('o3')).run_position = 3);
select test.ok('adicionar de novo não duplica', jsonb_array_length(public.delivery_run_add(test.get('R1')::uuid, test.get('o3')::uuid)->'stops') = 3);
select test.fails('adicionar pedido não pronto', format($$select public.delivery_run_add(%L, %L)$$, test.get('R1'), test.get('o6')), '22023');
select public.delivery_run_reorder(test.get('R1')::uuid, array[test.get('o3'), test.get('o1'), test.get('o2')]::uuid[]);
select test.ok('reordenar: o3, o1, o2', (test.dr_del('o3')).run_position = 1 and (test.dr_del('o1')).run_position = 2 and (test.dr_del('o2')).run_position = 3);
select test.fails('reordenar com pedido de fora', format($$select public.delivery_run_reorder(%L, array[%L, %L, %L]::uuid[])$$, test.get('R1'), test.get('o3'), test.get('o1'), test.get('o4')), '22023');
select test.fails('reordenar faltando pedido', format($$select public.delivery_run_reorder(%L, array[%L, %L]::uuid[])$$, test.get('R1'), test.get('o3'), test.get('o1')), '22023');
select public.delivery_run_remove(test.get('R1')::uuid, test.get('o2')::uuid);
select test.ok('tirar da saída: pedido volta para prontos sem entregador e as posições se reorganizam',
  (test.dr_del('o2')).id is null and (select status from public.orders where id = test.get('o2')::uuid) = 'ready'
  and (test.dr_del('o3')).run_position = 1 and (test.dr_del('o1')).run_position = 2);
select test.fails('tirar pedido que não está na saída', format($$select public.delivery_run_remove(%L, %L)$$, test.get('R1'), test.get('o2')), 'P0002');

-- 4. Entregador: ver e conferir ------------------------------------------------------------
call test.login('dr.c1@t.local');
select test.ok('entregador vê a saída com 2 paradas, em ordem, com o código do talão',
  (select jsonb_array_length(r) = 1 and r->0->>'status' = 'open' and jsonb_array_length(r->0->'stops') = 2
     and r->0->'stops'->0->>'code' = test.dr_code('o3') and r->0->'stops'->1->>'code' = test.dr_code('o1')
     and r->0->'stops'->0->'order'->>'customer_name' = 'Cliente 3' and (r->0->'stops'->0->>'checked')::boolean = false
     from (select public.courier_my_runs(test.get('dr_T')::uuid) r) x));
select test.ok('entregador lê só a própria saída na tabela', (select count(*) from public.delivery_runs) = 1);
select test.fails('código com dígito errado', format($$select public.courier_check_code(%L, %L)$$, test.get('dr_T'), test.dr_badcode('o1')), '22023');
select test.fails('pacote de fora da saída: não revela nada', format($$select public.courier_check_code(%L, %L)$$, test.get('dr_T'), test.dr_code('o4')), 'P0002');
select test.ok('conferir o1: 1 de 2',
  (select r->>'checked' = '1' and r->>'total' = '2' and (r->>'number')::bigint = test.dr_num('o1') and r->>'position' = '2'
     from (select public.courier_check_code(test.get('dr_T')::uuid, test.dr_code('o1')) r) x));
select test.ok('conferir de novo não muda nada (sem traço também vale)',
  (select r->>'checked' = '1' from (select public.courier_check_code(test.get('dr_T')::uuid, replace(test.dr_code('o1'), '-', '')) r) x));
select test.fails('confirmar saída com pacote não conferido', format($$select public.dispatch_delivery_run(%L)$$, test.get('R1')), '22023');
select test.ok('nada mudou com a recusa', test.dr_ost('o1') = 'ready' and test.dr_ost('o3') = 'ready'
  and (test.dr_del('o3')).status = 'assigned' and (test.dr_run('R1')).status = 'open');

call test.login('dr.c2@t.local');
select test.ok('outro entregador não vê a saída', jsonb_array_length(public.courier_my_runs(test.get('dr_T')::uuid)) = 0
  and (select count(*) from public.delivery_runs) = 0);
select test.fails('outro entregador não confere pacote alheio', format($$select public.courier_check_code(%L, %L)$$, test.get('dr_T'), test.dr_code('o3')), 'P0002');
select test.fails('outro entregador não confirma saída alheia', format($$select public.dispatch_delivery_run(%L)$$, test.get('R1')), 'P0002');
call test.login('dr.man@t.local');
select test.fails('gerente não confirma pelo entregador', format($$select public.dispatch_delivery_run(%L)$$, test.get('R1')), '42501');
select test.fails('gerente não confere pacote', format($$select public.courier_check_code(%L, %L)$$, test.get('dr_T'), test.dr_code('o3')), '42501');
call test.login('dr.oc@t.local');
select test.fails('entregador de outra loja: não encontrada', format($$select public.courier_my_runs(%L)$$, test.get('dr_T')), 'P0002');

-- 5. Confirmar a saída ---------------------------------------------------------------------------
call test.login('dr.c1@t.local');
select test.fails('"Peguei o pedido" avulso numa parada em montagem é recusado', format($$select public.courier_update_delivery(%L, 'picked_up')$$, (test.dr_del('o3')).id), '22023');
select test.fails('"Não entregue" avulso numa parada em montagem é recusado', format($$select public.courier_update_delivery(%L, 'failed')$$, (test.dr_del('o3')).id), '22023');
select test.ok('a sessão não carrega a marca da saída', coalesce(current_setting('ordena.run_dispatch', true), '') = '');
select public.courier_check_code(test.get('dr_T')::uuid, test.dr_code('o3'));
select test.ok('saída confirmada: status na rua',
  (select r->>'status' = 'dispatched' from (select public.dispatch_delivery_run(test.get('R1')::uuid) r) x));
call test.su();
select test.ok('cada parada passou pelo "Peguei o pedido": entrega retirada e pedido saiu para entrega',
  (select bool_and(d.status = 'picked_up' and d.picked_up_at is not null and o.status = 'out_for_delivery')
     from public.deliveries d join public.orders o on o.id = d.order_id where d.run_id = test.get('R1')::uuid));
select test.ok('histórico do pedido registrou "saiu para entrega" (mesmo gatilho de sempre)',
  (select count(*) = 2 from public.order_status_history where order_id in (test.get('o1')::uuid, test.get('o3')::uuid) and to_status = 'out_for_delivery'));
select test.ok('saída com hora de saída', (test.dr_run('R1')).dispatched_at is not null);
call test.login('dr.c1@t.local');
select test.fails('confirmar duas vezes', format($$select public.dispatch_delivery_run(%L)$$, test.get('R1')), '22023');
select test.fails('conferir depois da saída', format($$select public.courier_check_code(%L, %L)$$, test.get('dr_T'), test.dr_code('o1')), 'P0002');
call test.login('dr.att@t.local');
select test.fails('loja não mexe em saída na rua', format($$select public.delivery_run_add(%L, %L)$$, test.get('R1'), test.get('o4')), '22023');
select test.fails('loja não desfaz saída na rua', format($$select public.cancel_delivery_run(%L)$$, test.get('R1')), '22023');

-- segunda saída do mesmo entregador: pode montar, mas só sai depois de concluir a atual
insert into test.ctx values ('R2', public.create_delivery_run(test.get('dr_T')::uuid, test.get('dr_C1')::uuid, array[test.get('o4')]::uuid[])::text);
call test.login('dr.c1@t.local');
select public.courier_check_code(test.get('dr_T')::uuid, test.dr_code('o4'));
select test.fails('uma saída na rua por vez', format($$select public.dispatch_delivery_run(%L)$$, test.get('R2')), '22023');
select test.ok('entregador vê a saída na rua primeiro e a próxima depois',
  (select r->0->>'status' = 'dispatched' and r->1->>'status' = 'open' from (select public.courier_my_runs(test.get('dr_T')::uuid) r) x));

-- 6. Concluir parada por parada (fluxo individual de sempre) --------------------------------------
select public.courier_update_delivery((test.dr_del('o3')).id, 'delivered');
select test.ok('parada entregue: pedido concluído e saída continua na rua',
  test.dr_ost('o3') = 'delivered' and (test.dr_run('R1')).status = 'dispatched');
select public.courier_update_delivery((test.dr_del('o1')).id, 'failed', 'Cliente ausente');
-- regra da 0037 (decisão aprovada): com parada não entregue a saída fica parcialmente concluída até a loja resolver
select test.ok('última parada "não entregue": saída parcialmente concluída; pedido fica para a loja decidir',
  (test.dr_run('R1')).status = 'partial' and (test.dr_run('R1')).closed_at is null
  and test.dr_ost('o1') = 'out_for_delivery' and (test.dr_del('o1')).status = 'failed');
select public.dispatch_delivery_run(test.get('R2')::uuid);
select test.ok('com a anterior encerrada, a próxima sai', (test.dr_run('R2')).status = 'dispatched');

call test.login('dr.att@t.local');
select public.assign_delivery(test.get('o1')::uuid, test.get('dr_C2')::uuid);
select test.ok('reatribuir o "não entregue" pelo seletor de sempre: vira entrega individual e resolve a saída (concluída)',
  (test.dr_del('o1')).run_id is null and (test.dr_del('o1')).run_position is null and (test.dr_del('o1')).status = 'assigned'
  and (test.dr_del('o1')).courier_id = test.get('dr_C2')::uuid and (test.dr_run('R1')).status = 'closed');

-- 7. Fluxo individual intacto e coerência -----------------------------------------------------------
select public.assign_delivery(test.get('o5')::uuid, test.get('dr_C2')::uuid);
select test.ok('atribuição individual segue sem saída', (test.dr_del('o5')).run_id is null and (test.dr_del('o5')).status = 'assigned');
select public.assign_delivery(test.get('o6')::uuid, test.get('dr_C2')::uuid);
select test.ok('individual continua aceitando pedido confirmado (regra de sempre)', (test.dr_del('o6')).status = 'assigned');
insert into test.ctx values ('R3', public.create_delivery_run(test.get('dr_T')::uuid, test.get('dr_C2')::uuid, array[test.get('o5'), test.get('o2')]::uuid[])::text);
select test.ok('pedido com atribuição individual pode entrar na saída', (test.dr_del('o5')).run_id = test.get('R3')::uuid and (test.dr_del('o5')).run_position = 1);
select public.assign_delivery(test.get('o2')::uuid, test.get('dr_C1')::uuid);
select test.ok('trocar o entregador de uma parada pelo seletor tira da saída',
  (test.dr_del('o2')).run_id is null and (test.dr_del('o2')).courier_id = test.get('dr_C1')::uuid and (test.dr_run('R3')).status = 'open');
call test.login('dr.c2@t.local');
call test.su();
update public.orders set status = 'cancelled' where id = test.get('o5')::uuid;
call test.login('dr.c2@t.local');
select public.courier_check_code(test.get('dr_T')::uuid, test.dr_code('o5'));
select test.fails('pedido cancelado depois de conferido: saída recusada', format($$select public.dispatch_delivery_run(%L)$$, test.get('R3')), '22023');
call test.login('dr.att@t.local');
select public.cancel_delivery_run(test.get('R3')::uuid);
select test.ok('desfazer saída: cancelada e sem paradas', (test.dr_run('R3')).status = 'cancelled' and (test.dr_del('o5')).id is null);

-- 8. Isolamento e loja vizinha ---------------------------------------------------------------------
call test.login('dr.other@t.local');
select test.ok('dono de outra loja não lê saídas nem paradas', (select count(*) from public.delivery_runs) = 0
  and not exists (select 1 from public.deliveries where tenant_id = test.get('dr_T')::uuid));
call test.login('dr.kit@t.local');
select test.ok('cozinha (sem ver entregas) não lê saídas', (select count(*) from public.delivery_runs) = 0);
call test.login('dr.man@t.local');
select test.ok('gerente lê as saídas da loja', (select count(*) from public.delivery_runs) = 3);
call test.su();
select test.ok('outras lojas, papéis e entregas intactos', test.dr_fp() = test.get('dr_fp0'));

select count(*) from test.results;
