-- =============================================================================
-- ORDENA — Despacho em Lote, etapa 3 (migration 0037): código LOTE, eventos, capacidade,
-- troca de entregador, despacho pela loja, ocorrências, parcialmente concluída, resolução,
-- avisos e indicadores.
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
    raise exception 'ABORTADO: 99_delivery_runs_batches.sql só roda no banco local descartável (dados reais detectados)';
  end if;
end $$;

-- 0. Aditiva --------------------------------------------------------------------------------------
select test.ok('colunas novas em deliveries: nulas e sem valor padrão',
  (select count(*) = 2 and bool_and(is_nullable = 'YES' and column_default is null) from information_schema.columns
    where table_schema = 'public' and table_name = 'deliveries' and column_name in ('occurrence', 'occurrence_at')));
select test.ok('colunas novas em delivery_runs', (select count(*) = 5 from information_schema.columns
    where table_schema = 'public' and table_name = 'delivery_runs' and column_name in ('seq', 'code', 'dispatched_by', 'dispatch_channel', 'updated_at')));
select test.ok('nenhuma permissão, papel ou recurso de plano novo',
  (select count(*) from public.permissions where key like 'deliver%' or key like 'courier%') = 4
  and not exists (select 1 from public.role_permissions where permission_key like '%run%' or permission_key like '%dispatch%' or permission_key like '%batch%')
  and not exists (select 1 from public.feature_catalog where key like '%run%' or key like '%dispatch%' or key like '%lote%' or key like '%batch%'));
select test.ok('RLS ligada nas tabelas novas',
  (select bool_and(relrowsecurity) from pg_class where oid in ('public.delivery_run_events'::regclass, 'public.delivery_dispatch_settings'::regclass)));
select test.ok('cliente não escreve direto nas tabelas novas',
  not has_table_privilege('authenticated', 'public.delivery_run_events', 'insert') and not has_table_privilege('authenticated', 'public.delivery_run_events', 'update')
  and not has_table_privilege('authenticated', 'public.delivery_run_events', 'delete') and not has_table_privilege('anon', 'public.delivery_run_events', 'select')
  and not has_table_privilege('authenticated', 'public.delivery_dispatch_settings', 'insert') and not has_table_privilege('authenticated', 'public.delivery_dispatch_settings', 'update')
  and not has_table_privilege('anon', 'public.delivery_dispatch_settings', 'select'));
select test.ok('visitante não executa as funções novas',
  not has_function_privilege('anon', 'public.store_dispatch_run(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.resolve_run_stop(uuid, text, uuid, text)', 'execute')
  and not has_function_privilege('anon', 'public.courier_report_occurrence(uuid, text, text)', 'execute')
  and not has_function_privilege('anon', 'public.set_dispatch_settings(uuid, integer, boolean)', 'execute')
  and not has_function_privilege('anon', 'public.delivery_runs_summary(uuid, timestamptz, timestamptz)', 'execute'));
select test.ok('funções internas fora do alcance do cliente',
  not has_function_privilege('authenticated', 'private.run_event(uuid, uuid, uuid, text, jsonb)', 'execute')
  and not has_function_privilege('authenticated', 'private.run_recompute(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'private.run_dispatch(public.delivery_runs, text)', 'execute'));
select test.ok('estado "partial" aceito; inventado recusado',
  (select pg_get_constraintdef(oid) like '%partial%' from pg_constraint where conname = 'delivery_runs_status_check'));

-- 1. Cenário --------------------------------------------------------------------------------------
create function test.db_fp() returns text language sql stable security definer as $$
  select md5(coalesce((select string_agg(to_jsonb(o)::text, '' order by o.id) from public.orders o where o.tenant_id not in (test.get('db_T')::uuid, test.get('db_U')::uuid)), '')
          || coalesce((select string_agg(to_jsonb(d)::text, '' order by d.id) from public.deliveries d where d.tenant_id not in (test.get('db_T')::uuid, test.get('db_U')::uuid)), '')
          || coalesce((select string_agg(to_jsonb(r)::text, '' order by r.id) from public.delivery_runs r where r.tenant_id not in (test.get('db_T')::uuid, test.get('db_U')::uuid)), '')
          || coalesce((select string_agg(rp.role_id::text || rp.permission_key, '' order by rp.role_id, rp.permission_key) from public.role_permissions rp), '')) $$;
create function test.db_order(p_name text) returns uuid language plpgsql security definer as $$
begin
  return public.create_manual_order(test.get('db_T')::uuid, p_name, '41988887777', 'delivery', 'cash',
    jsonb_build_array(jsonb_build_object('product_id', test.get('db_P'), 'quantity', 1)),
    '{"street":"Rua das Flores","number":"10","neighborhood":"Centro"}'::jsonb, null, 50);
end $$;
create function test.db_code(p_order text) returns text language sql stable security definer as
  $$ select private.dispatch_code(number) from public.orders where id = test.get(p_order)::uuid $$;
create function test.db_ost(p_order text) returns text language sql stable security definer as
  $$ select status from public.orders where id = test.get(p_order)::uuid $$;
create function test.db_del(p_order text) returns public.deliveries language sql stable security definer as
  $$ select * from public.deliveries where order_id = test.get(p_order)::uuid $$;
create function test.db_run(p_run text) returns public.delivery_runs language sql stable security definer as
  $$ select * from public.delivery_runs where id = test.get(p_run)::uuid $$;
create function test.db_ev(p_run text, p_type text) returns bigint language sql stable security definer as
  $$ select count(*) from public.delivery_run_events where run_id = test.get(p_run)::uuid and event_type = p_type $$;
create function test.db_check_all(p_run text) returns void language plpgsql security definer as $$
declare v record;
begin
  for v in select o.number from public.deliveries d join public.orders o on o.id = d.order_id where d.run_id = test.get(p_run)::uuid loop
    perform public.courier_check_code(test.get('db_T')::uuid, private.dispatch_code(v.number));
  end loop;
end $$;
grant execute on all functions in schema test to anon, authenticated;

insert into auth.users(email) values ('db.owner@t.local'), ('db.man@t.local'), ('db.att@t.local'), ('db.kit@t.local'),
  ('db.c1@t.local'), ('db.c2@t.local'), ('db.other@t.local'), ('db.oc@t.local');
call test.login('db.owner@t.local');
insert into test.ctx values ('db_T', public.create_tenant('Lote Pizzaria', 'lote-pizzaria-db', '41999995001', 'pro', 'pizzaria')::text);
select public.add_member(test.get('db_T')::uuid, 'db.man@t.local', (select id from public.roles where tenant_id = test.get('db_T')::uuid and key = 'manager'), 'Gerente');
select public.add_member(test.get('db_T')::uuid, 'db.att@t.local', (select id from public.roles where tenant_id = test.get('db_T')::uuid and key = 'attendant'), 'Atendente');
select public.add_member(test.get('db_T')::uuid, 'db.kit@t.local', (select id from public.roles where tenant_id = test.get('db_T')::uuid and key = 'kitchen'), 'Cozinha');
select public.add_member(test.get('db_T')::uuid, 'db.c1@t.local', (select id from public.roles where tenant_id = test.get('db_T')::uuid and key = 'courier'), 'Moto 1');
select public.add_member(test.get('db_T')::uuid, 'db.c2@t.local', (select id from public.roles where tenant_id = test.get('db_T')::uuid and key = 'courier'), 'Moto 2');
insert into test.ctx values
  ('db_C1', public.upsert_courier(test.get('db_T')::uuid, null, 'Moto 1', '41955551001', 'Moto',
     (select id from public.tenant_users where user_id = test.uid('db.c1@t.local')), true)::text),
  ('db_C2', public.upsert_courier(test.get('db_T')::uuid, null, 'Moto 2', '41955551002', 'Moto',
     (select id from public.tenant_users where user_id = test.uid('db.c2@t.local')), true)::text),
  ('db_C3', public.upsert_courier(test.get('db_T')::uuid, null, 'Sem login', '41955551003', 'Bike', null, true)::text);
update public.tenant_settings set accepts_delivery = true, default_delivery_fee = 5, min_order_value = 0 where tenant_id = test.get('db_T')::uuid;
insert into test.ctx values ('db_P', null);
call test.su();
with c as (insert into public.categories(tenant_id, name) values (test.get('db_T')::uuid, 'Pizzas DB') returning id),
     p as (insert into public.products(tenant_id, category_id, name, price, is_active) select test.get('db_T')::uuid, c.id, 'Pizza DB', 40, true from c returning id)
update test.ctx set v = (select id::text from p) where k = 'db_P';

call test.login('db.other@t.local');
insert into test.ctx values ('db_U', public.create_tenant('Outra Lote', 'outra-lote-db', '41999995002', 'pro', 'pizzaria')::text);
select public.add_member(test.get('db_U')::uuid, 'db.oc@t.local', (select id from public.roles where tenant_id = test.get('db_U')::uuid and key = 'courier'), 'Moto U');
insert into test.ctx values ('db_CU', public.upsert_courier(test.get('db_U')::uuid, null, 'Moto U', '41955551009', 'Moto',
  (select id from public.tenant_users where user_id = test.uid('db.oc@t.local')), true)::text);
call test.su();
insert into test.ctx values ('db_fp0', test.db_fp());

call test.login('db.att@t.local');
insert into test.ctx select 'dbp' || g, test.db_order('Cliente ' || g)::text from generate_series(1, 12) g;
select public.update_order_status(test.get('dbp' || g)::uuid, 'confirmed') from generate_series(1, 12) g;
select public.update_order_status(test.get('dbp' || g)::uuid, 'ready') from generate_series(1, 12) g;

-- 2. Capacidade da loja ------------------------------------------------------------------------------
select test.ok('sem configuração: padrão igual à regra atual (20 paradas, pode montar a próxima com outra na rua)',
  public.get_dispatch_settings(test.get('db_T')::uuid) = '{"max_stops": 20, "allow_next_while_out": true}'::jsonb);
select test.fails('atendente não muda a capacidade', format($$select public.set_dispatch_settings(%L, 3, true)$$, test.get('db_T')), '42501');
call test.login('db.c1@t.local');
select test.fails('entregador não muda a capacidade', format($$select public.set_dispatch_settings(%L, 3, true)$$, test.get('db_T')), '42501');
call test.login('db.other@t.local');
select test.fails('dono de outra loja: não encontrada (404)', format($$select public.set_dispatch_settings(%L, 3, true)$$, test.get('db_T')), 'PT404');
select test.fails('dono de outra loja não lê a capacidade', format($$select public.get_dispatch_settings(%L)$$, test.get('db_T')), 'PT404');
call test.login('db.man@t.local');
select test.fails('limite fora de 1 a 50', format($$select public.set_dispatch_settings(%L, 51, true)$$, test.get('db_T')), '22023');
select test.fails('limite zero', format($$select public.set_dispatch_settings(%L, 0, true)$$, test.get('db_T')), '22023');
select test.ok('gerente define 3 paradas e proíbe montar com outra na rua',
  public.set_dispatch_settings(test.get('db_T')::uuid, 3, false) = '{"max_stops": 3, "allow_next_while_out": false}'::jsonb);
select test.ok('configuração registra quem alterou',
  (select updated_by = test.uid('db.man@t.local') from public.delivery_dispatch_settings where tenant_id = test.get('db_T')::uuid));
call test.login('db.other@t.local');
select test.ok('outra loja segue no padrão', public.get_dispatch_settings(test.get('db_U')::uuid)->>'max_stops' = '20');
select test.ok('outra loja não lê a configuração da vizinha', (select count(*) from public.delivery_dispatch_settings) = 0);

call test.login('db.att@t.local');
select test.fails('acima do limite da loja na criação',
  format($$select public.create_delivery_run(%L, %L, array[%L, %L, %L, %L]::uuid[])$$, test.get('db_T'), test.get('db_C1'), test.get('dbp1'), test.get('dbp2'), test.get('dbp3'), test.get('dbp4')), '22023');

-- 3. Código LOTE, histórico da montagem e troca de entregador ------------------------------------------
insert into test.ctx values ('dbA', public.create_delivery_run(test.get('db_T')::uuid, test.get('db_C1')::uuid,
  array[test.get('dbp1'), test.get('dbp2')]::uuid[])::text);
select test.ok('primeira saída da loja: LOTE-0001', (test.db_run('dbA')).seq = 1 and (test.db_run('dbA')).code = 'LOTE-0001');
select test.ok('criação registrada com quem montou', test.db_ev('dbA', 'created') = 1
  and (select actor_id = test.uid('db.att@t.local') and metadata->>'courier_id' = test.get('db_C1') and jsonb_array_length(metadata->'orders') = 2
         from public.delivery_run_events where run_id = test.get('dbA')::uuid and event_type = 'created'));
select public.delivery_run_add(test.get('dbA')::uuid, test.get('dbp3')::uuid);
select test.fails('acima do limite da loja ao adicionar', format($$select public.delivery_run_add(%L, %L)$$, test.get('dbA'), test.get('dbp4')), '22023');
select public.delivery_run_reorder(test.get('dbA')::uuid, array[test.get('dbp3'), test.get('dbp1'), test.get('dbp2')]::uuid[]);
select public.delivery_run_remove(test.get('dbA')::uuid, test.get('dbp2')::uuid);
select test.ok('adicionar, reordenar e tirar ficam no histórico',
  test.db_ev('dbA', 'stop_added') = 1 and test.db_ev('dbA', 'reordered') = 1 and test.db_ev('dbA', 'stop_removed') = 1);
select test.ok('resposta da saída traz código, conferência e paradas (compatível com a tela atual)',
  (select r->>'code' = 'LOTE-0001' and r->>'status' = 'open' and (r->>'all_checked')::boolean = false
     and jsonb_array_length(r->'stops') = 2 and r->'stops'->0 ? 'occurrence' and r->'stops'->0 ? 'checked'
     from (select public.delivery_run_add(test.get('dbA')::uuid, test.get('dbp3')::uuid) r) x));

call test.login('db.c1@t.local');
select public.courier_check_code(test.get('db_T')::uuid, test.db_code('dbp3'));
select public.courier_check_code(test.get('db_T')::uuid, test.db_code('dbp3'));
select test.ok('conferência registrada uma vez só', test.db_ev('dbA', 'stop_checked') = 1);

call test.login('db.att@t.local');
select test.fails('trocar para entregador sem login', format($$select public.delivery_run_set_courier(%L, %L)$$, test.get('dbA'), test.get('db_C3')), '22023');
select test.fails('trocar para entregador de outra loja', format($$select public.delivery_run_set_courier(%L, %L)$$, test.get('dbA'), test.get('db_CU')), '22023');
call test.login('db.kit@t.local');
select test.fails('cozinha não troca o entregador', format($$select public.delivery_run_set_courier(%L, %L)$$, test.get('dbA'), test.get('db_C2')), '42501');
call test.login('db.other@t.local');
select test.fails('outra loja: saída não encontrada (404)', format($$select public.delivery_run_set_courier(%L, %L)$$, test.get('dbA'), test.get('db_C2')), 'PT404');
call test.login('db.att@t.local');
select public.delivery_run_set_courier(test.get('dbA')::uuid, test.get('db_C2')::uuid);
select test.ok('troca antes da saída: paradas com o novo entregador, conferência recomeça, nada sai da saída',
  (test.db_run('dbA')).courier_id = test.get('db_C2')::uuid
  and (test.db_del('dbp3')).courier_id = test.get('db_C2')::uuid and (test.db_del('dbp3')).checked_at is null
  and (test.db_del('dbp3')).run_id = test.get('dbA')::uuid and (test.db_del('dbp1')).run_id = test.get('dbA')::uuid
  and (test.db_del('dbp3')).status = 'assigned' and test.db_ost('dbp3') = 'ready');
select test.ok('troca registrada (de, para, quem)', (select metadata->>'from' = test.get('db_C1') and metadata->>'to' = test.get('db_C2') and actor_id = test.uid('db.att@t.local')
  from public.delivery_run_events where run_id = test.get('dbA')::uuid and event_type = 'courier_changed'));
call test.login('db.c1@t.local');
select test.ok('entregador antigo não vê mais a saída', jsonb_array_length(public.courier_my_runs(test.get('db_T')::uuid)) = 0);
select test.fails('entregador antigo não confere mais', format($$select public.courier_check_code(%L, %L)$$, test.get('db_T'), test.db_code('dbp1')), 'P0002');
call test.login('db.c2@t.local');
select test.ok('novo entregador vê a saída LOTE-0001', (select r->0->>'code' = 'LOTE-0001' from (select public.courier_my_runs(test.get('db_T')::uuid) r) x));

-- 4. Despacho pela loja ----------------------------------------------------------------------------
call test.login('db.att@t.local');
select test.fails('loja não despacha sem a conferência concluída', format($$select public.store_dispatch_run(%L)$$, test.get('dbA')), '22023');
select test.ok('recusa sem efeito', (test.db_run('dbA')).status = 'open' and test.db_ost('dbp1') = 'ready');
call test.login('db.c2@t.local');
select test.db_check_all('dbA');
call test.login('db.kit@t.local');
select test.fails('cozinha não despacha', format($$select public.store_dispatch_run(%L)$$, test.get('dbA')), '42501');
call test.login('db.c2@t.local');
select test.fails('entregador não usa o despacho da loja', format($$select public.store_dispatch_run(%L)$$, test.get('dbA')), '42501');
call test.login('db.other@t.local');
select test.fails('outra loja não despacha (404)', format($$select public.store_dispatch_run(%L)$$, test.get('dbA')), 'PT404');
call test.login('db.att@t.local');
select test.ok('conferência completa aparece na resposta', (select (r->>'all_checked')::boolean from (select public.delivery_run_add(test.get('dbA')::uuid, test.get('dbp3')::uuid) r) x));
select test.ok('loja despacha: saída na rua',
  (select r->>'status' = 'dispatched' and r->>'dispatch_channel' = 'store' from (select public.store_dispatch_run(test.get('dbA')::uuid) r) x));
call test.su();
select test.ok('registrado quem despachou (atendente, pela loja) e a hora',
  (test.db_run('dbA')).dispatched_by = test.uid('db.att@t.local') and (test.db_run('dbA')).dispatch_channel = 'store' and (test.db_run('dbA')).dispatched_at is not null);
select test.ok('pedidos saíram pelo caminho de sempre: entrega retirada, pedido "saiu para entrega" e histórico',
  (select bool_and(d.status = 'picked_up' and o.status = 'out_for_delivery') from public.deliveries d join public.orders o on o.id = d.order_id where d.run_id = test.get('dbA')::uuid)
  and (select count(*) = 2 from public.order_status_history where order_id in (test.get('dbp1')::uuid, test.get('dbp3')::uuid) and to_status = 'out_for_delivery'));
select test.ok('evento de despacho com a foto das paradas (pedido, número e ordem)',
  (select metadata->>'channel' = 'store' and jsonb_array_length(metadata->'stops') = 2
          and metadata->'stops'->0->>'order_id' = test.get('dbp3') and metadata->'stops'->0->>'position' = '1'
     from public.delivery_run_events where run_id = test.get('dbA')::uuid and event_type = 'dispatched'));
call test.login('db.att@t.local');
select test.fails('despachar duas vezes (clique repetido)', format($$select public.store_dispatch_run(%L)$$, test.get('dbA')), '22023');
call test.login('db.c2@t.local');
select test.fails('entregador não confirma de novo saída já despachada pela loja', format($$select public.dispatch_delivery_run(%L)$$, test.get('dbA')), '22023');

-- 5. Capacidade: próxima saída com outra na rua ------------------------------------------------------
call test.login('db.att@t.local');
select test.fails('loja proibiu: entregador na rua não recebe nova saída',
  format($$select public.create_delivery_run(%L, %L, array[%L]::uuid[])$$, test.get('db_T'), test.get('db_C2'), test.get('dbp4')), '22023');
insert into test.ctx values ('dbB', public.create_delivery_run(test.get('db_T')::uuid, test.get('db_C1')::uuid, array[test.get('dbp4'), test.get('dbp5')]::uuid[])::text);
select test.ok('segunda saída da loja: LOTE-0002', (test.db_run('dbB')).code = 'LOTE-0002');
select test.fails('troca para entregador na rua também é recusada', format($$select public.delivery_run_set_courier(%L, %L)$$, test.get('dbB'), test.get('db_C2')), '22023');
call test.login('db.man@t.local');
select public.set_dispatch_settings(test.get('db_T')::uuid, 20, true);

-- 6. Despacho pelo entregador registra o entregador ---------------------------------------------------
call test.login('db.c1@t.local');
select test.db_check_all('dbB');
select public.dispatch_delivery_run(test.get('dbB')::uuid);
call test.su();
select test.ok('entregador despachou: registrado o próprio entregador',
  (test.db_run('dbB')).dispatched_by = test.uid('db.c1@t.local') and (test.db_run('dbB')).dispatch_channel = 'courier');

-- 7. Ocorrências e "parcialmente concluída" ----------------------------------------------------------------
call test.login('db.c2@t.local');
select test.fails('motivo inválido', format($$select public.courier_report_occurrence(%L, 'gps')$$, (test.db_del('dbp3')).id), '22023');
call test.login('db.c1@t.local');
select test.fails('entregador não registra ocorrência em entrega alheia', format($$select public.courier_report_occurrence(%L, 'refused')$$, (test.db_del('dbp3')).id), '42501');
call test.login('db.oc@t.local');
select test.fails('entregador de outra loja: entrega não encontrada (404)', format($$select public.courier_report_occurrence(%L, 'refused')$$, (test.db_del('dbp3')).id), 'PT404');
call test.login('db.c2@t.local');
select public.courier_report_occurrence((test.db_del('dbp3')).id, 'customer_absent', E'Tocou\n3 vezes');
select test.ok('ocorrência: não entregue com motivo, hora e observação limpa',
  (test.db_del('dbp3')).status = 'failed' and (test.db_del('dbp3')).occurrence = 'customer_absent' and (test.db_del('dbp3')).occurrence_at is not null
  and (test.db_del('dbp3')).notes = 'Cliente ausente: Tocou 3 vezes' and test.db_ost('dbp3') = 'out_for_delivery');
select test.ok('saída segue na rua enquanto houver parada pendente', (test.db_run('dbA')).status = 'dispatched');
select test.ok('ocorrência no histórico com o motivo', (select metadata->>'occurrence' = 'customer_absent' and actor_id = test.uid('db.c2@t.local')
  from public.delivery_run_events where run_id = test.get('dbA')::uuid and event_type = 'stop_failed' and order_id = test.get('dbp3')::uuid));
select public.courier_update_delivery((test.db_del('dbp1')).id, 'delivered');
select test.ok('última parada concluída com uma não entregue: parcialmente concluída, não concluída',
  (test.db_run('dbA')).status = 'partial' and (test.db_run('dbA')).closed_at is null and test.db_ev('dbA', 'partial') = 1 and test.db_ev('dbA', 'closed') = 0
  and test.db_ost('dbp1') = 'delivered');
select test.ok('parcialmente concluída não prende o entregador (fora da lista de saídas dele)',
  jsonb_array_length(public.courier_my_runs(test.get('db_T')::uuid)) = 0);

-- 8. Resolução: nova tentativa ------------------------------------------------------------------------------
call test.login('db.c2@t.local');
select test.fails('entregador não resolve pendência', format($$select public.resolve_run_stop(%L, 'retry')$$, (test.db_del('dbp3')).id), '42501');
call test.login('db.att@t.local');
select test.fails('ação inválida', format($$select public.resolve_run_stop(%L, 'teleport')$$, (test.db_del('dbp3')).id), '22023');
select test.fails('só parada não entregue tem resolução', format($$select public.resolve_run_stop(%L, 'retry')$$, (test.db_del('dbp1')).id), '22023');
select test.fails('nova tentativa com entregador de outra loja', format($$select public.resolve_run_stop(%L, 'retry', %L)$$, (test.db_del('dbp3')).id, test.get('db_CU')), '22023');
select public.resolve_run_stop((test.db_del('dbp3')).id, 'retry');
select test.ok('nova tentativa: volta para o mesmo entregador, continua na saída, motivo limpo, saída segue parcial',
  (test.db_del('dbp3')).status = 'assigned' and (test.db_del('dbp3')).courier_id = test.get('db_C2')::uuid
  and (test.db_del('dbp3')).run_id = test.get('dbA')::uuid and (test.db_del('dbp3')).occurrence is null
  and (test.db_run('dbA')).status = 'partial' and test.db_ost('dbp3') = 'out_for_delivery');
select test.ok('nova tentativa no histórico com o motivo anterior', (select metadata->>'previous_occurrence' = 'customer_absent'
  from public.delivery_run_events where run_id = test.get('dbA')::uuid and event_type = 'stop_retry'));
call test.login('db.c2@t.local');
select public.courier_update_delivery((test.db_del('dbp3')).id, 'picked_up');
select public.courier_update_delivery((test.db_del('dbp3')).id, 'delivered');
select test.ok('nova tentativa entregue: saída concluída', (test.db_run('dbA')).status = 'closed' and (test.db_run('dbA')).closed_at is not null
  and test.db_ost('dbp3') = 'delivered' and test.db_ev('dbA', 'closed') = 1);
call test.login('db.att@t.local');
select test.fails('saída concluída não aceita resolução', format($$select public.resolve_run_stop(%L, 'retry')$$, (test.db_del('dbp3')).id), '22023');

-- 9. Resolução: voltar para a loja e cancelar (saída B: p4, p5) -------------------------------------------
call test.login('db.c1@t.local');
select public.courier_report_occurrence((test.db_del('dbp4')).id, 'wrong_address');
select public.courier_report_occurrence((test.db_del('dbp5')).id, 'refused');
select test.ok('duas não entregues: saída B parcialmente concluída', (test.db_run('dbB')).status = 'partial');
call test.login('db.att@t.local');
select public.resolve_run_stop((test.db_del('dbp4')).id, 'return');
select test.ok('voltar para a loja: pedido volta a Pronto, sem entregador; saída segue parcial pela outra',
  test.db_ost('dbp4') = 'ready' and (test.db_del('dbp4')).id is null and (test.db_run('dbB')).status = 'partial');
select test.ok('histórico do pedido explica a volta', (select note like 'Voltou para a loja (LOTE-0002)%' from public.order_status_history
  where order_id = test.get('dbp4')::uuid and from_status = 'out_for_delivery' and to_status = 'ready'));
select test.ok('volta registrada na saída', test.db_ev('dbB', 'stop_returned') = 1);
select test.fails('atendente não cancela pedido (regra de sempre: orders.cancel)', format($$select public.resolve_run_stop(%L, 'cancel')$$, (test.db_del('dbp5')).id), '42501');
select test.ok('recusa sem efeito', test.db_ost('dbp5') = 'out_for_delivery' and (test.db_del('dbp5')).status = 'failed' and (test.db_run('dbB')).status = 'partial');
call test.login('db.man@t.local');
select public.resolve_run_stop((test.db_del('dbp5')).id, 'cancel', null, 'Cliente desistiu');
select test.ok('cancelar: pedido cancelado com motivo, parada cancelada, saída concluída',
  test.db_ost('dbp5') = 'cancelled' and (select cancel_reason = 'Cliente desistiu' from public.orders where id = test.get('dbp5')::uuid)
  and (test.db_del('dbp5')).status = 'cancelled' and (test.db_run('dbB')).status = 'closed');
select test.ok('cancelamento registrado uma vez (sem evento duplicado)', test.db_ev('dbB', 'stop_cancelled') = 1 and test.db_ev('dbB', 'order_closed') = 0);
call test.login('db.att@t.local');
insert into test.ctx values ('dbC', public.create_delivery_run(test.get('db_T')::uuid, test.get('db_C1')::uuid, array[test.get('dbp4')]::uuid[])::text);
select test.ok('pedido que voltou para a loja entra em nova saída', (test.db_del('dbp4')).run_id = test.get('dbC')::uuid);
select public.cancel_delivery_run(test.get('dbC')::uuid);
select test.ok('desfazer saída registrado', test.db_ev('dbC', 'cancelled') = 1 and (test.db_run('dbC')).code = 'LOTE-0003');

-- 10. Resolução por fora (tela Pedidos) e pela troca de entregador de sempre ----------------------------
insert into test.ctx values ('dbD', public.create_delivery_run(test.get('db_T')::uuid, test.get('db_C2')::uuid, array[test.get('dbp6'), test.get('dbp7')]::uuid[])::text);
call test.login('db.c2@t.local');
select test.db_check_all('dbD');
select public.dispatch_delivery_run(test.get('dbD')::uuid);
select public.courier_update_delivery((test.db_del('dbp6')).id, 'failed', 'Não entregue');
select public.courier_report_occurrence((test.db_del('dbp7')).id, 'delivery_problem');
select test.ok('"não entregue" antigo, sem motivo, também deixa a saída parcial', (test.db_run('dbD')).status = 'partial' and (test.db_del('dbp6')).occurrence is null);
call test.login('db.man@t.local');
select public.update_order_status(test.get('dbp6')::uuid, 'cancelled', 'Cancelado no balcão');
select test.ok('pedido cancelado pela tela de pedidos resolve a parada', test.db_ev('dbD', 'order_closed') = 1 and (test.db_run('dbD')).status = 'partial');
select public.assign_delivery(test.get('dbp7')::uuid, test.get('db_C1')::uuid);
select test.ok('reatribuir pelo seletor de sempre: entrega individual e saída concluída',
  (test.db_del('dbp7')).run_id is null and (test.db_del('dbp7')).status = 'assigned' and (test.db_run('dbD')).status = 'closed' and test.db_ev('dbD', 'stop_detached') = 1);

-- 11. Avisos (só registro; nada é enviado) ------------------------------------------------------------------
call test.login('db.att@t.local');
insert into test.ctx values ('dbE', public.create_delivery_run(test.get('db_T')::uuid, test.get('db_C2')::uuid, array[test.get('dbp8')]::uuid[])::text);
select test.fails('aviso antes da saída', format($$select public.log_run_notice(%L, %L)$$, test.get('dbE'), test.get('dbp8')), '22023');
select test.fails('aviso de pedido fora da saída (404)', format($$select public.log_run_notice(%L, %L)$$, test.get('dbA'), test.get('dbp8')), 'PT404');
select test.ok('primeiro aviso aberto', (public.log_run_notice(test.get('dbA')::uuid, test.get('dbp1')::uuid))->>'count' = '1');
select test.ok('segundo aviso: a resposta mostra que já foi aberto', (select r->>'count' = '2' and r->>'first_at' <= r->>'last_at'
  from (select public.log_run_notice(test.get('dbA')::uuid, test.get('dbp1')::uuid) r) x));
call test.login('db.c2@t.local');
select test.fails('entregador não registra aviso da loja', format($$select public.log_run_notice(%L, %L)$$, test.get('dbA'), test.get('dbp1')), '42501');

-- 12. Histórico (leitura) e indicadores --------------------------------------------------------------------------
select test.ok('entregador lê só o histórico das saídas que são dele',
  (select count(distinct run_id) from public.delivery_run_events) = 3
  and not exists (select 1 from public.delivery_run_events where run_id = test.get('dbB')::uuid));
call test.login('db.kit@t.local');
select test.ok('cozinha não lê o histórico', (select count(*) from public.delivery_run_events) = 0);
select test.fails('cozinha não vê indicadores', format($$select public.delivery_runs_summary(%L, now() - interval '1 day', now() + interval '1 day')$$, test.get('db_T')), '42501');
call test.login('db.other@t.local');
select test.ok('outra loja não lê o histórico', (select count(*) from public.delivery_run_events) = 0);
select test.fails('outra loja não vê indicadores (404)', format($$select public.delivery_runs_summary(%L, now() - interval '1 day', now() + interval '1 day')$$, test.get('db_T')), 'PT404');
call test.login('db.att@t.local');
select test.fails('período inválido', format($$select public.delivery_runs_summary(%L, now(), now() - interval '1 day')$$, test.get('db_T')), '22023');
select test.fails('período longo demais', format($$select public.delivery_runs_summary(%L, now() - interval '400 days', now())$$, test.get('db_T')), '22023');
select test.ok('indicadores reais: 4 saídas (sem a desfeita), 3 despachadas, 6 pedidos, média 2, 3 concluídas, 1 em montagem, 5 paradas com ocorrência',
  public.delivery_runs_summary(test.get('db_T')::uuid, now() - interval '1 day', now() + interval '1 day')
  = '{"runs": 4, "dispatched_runs": 3, "orders_dispatched": 6, "avg_orders_per_run": 2.0, "open": 1, "in_progress": 0, "partial": 0, "closed": 3, "stops_with_occurrence": 5}'::jsonb);

-- 13. Fluxo individual intacto e numeração por loja ---------------------------------------------------------------
select public.assign_delivery(test.get('dbp9')::uuid, test.get('db_C3')::uuid);
call test.su();
select test.ok('individual: sem saída e sem evento', (test.db_del('dbp9')).run_id is null
  and not exists (select 1 from public.delivery_run_events where order_id = test.get('dbp9')::uuid));
call test.su();
select test.ok('numeração é por loja: a vizinha começa do zero', not exists (select 1 from public.delivery_runs where tenant_id = test.get('db_U')::uuid));
update public.delivery_runs set seq = 10000 where id = test.get('dbC')::uuid;
select test.ok('código acima de 9999 não corta números', (test.db_run('dbC')).code = 'LOTE-10000');
update public.delivery_runs set seq = 3 where id = test.get('dbC')::uuid;
select test.fails('número repetido na mesma loja é recusado', format($$update public.delivery_runs set seq = 1 where id = %L$$, test.get('dbC')), '23505');
select test.ok('updated_at acompanha as mudanças', (test.db_run('dbC')).updated_at >= (test.db_run('dbC')).created_at);
select test.ok('outras lojas, papéis e entregas intactos', test.db_fp() = test.get('db_fp0'));

select count(*) from test.results;
