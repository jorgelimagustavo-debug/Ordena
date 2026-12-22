-- =============================================================================
-- Pente-fino, fase 1 (migration 0051):
--   B1  lançamento financeiro de venda no dia da LOJA (tenants.timezone), não no dia UTC do servidor;
--   B4  conferência de estoque soma todas as linhas do mesmo produto;
--   B3  confirmação simultânea da última unidade: trava por produto, a segunda é recusada (concorrência REAL,
--       com duas conexões dblink) e travas em ordem fixa (sem deadlock);
--   S4  papel personalizado: quem não é proprietário só concede o que já possui.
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
    raise exception 'ABORTADO: 99_pente_fino_fase1.sql só roda no banco local descartável (dados reais detectados)';
  end if;
end $$;

create extension if not exists dblink schema test;

create function test.pf_order(p_tenant text, p_items jsonb) returns text language sql security definer as
  $$ select public.create_manual_order(test.get(p_tenant)::uuid, 'Cliente Teste', '41999990001', 'pickup', 'pix', p_items)::text $$;
create function test.pf_items(variadic p jsonb[]) returns jsonb language sql immutable as $$ select to_jsonb(p) $$;
create function test.pf_line(p_product text, p_qty int) returns jsonb language sql stable as
  $$ select jsonb_build_object('product_id', test.get(p_product), 'quantity', p_qty) $$;
create function test.pf_stock(p_product text) returns numeric language sql stable security definer as
  $$ select stock_qty from public.products where id = test.get(p_product)::uuid $$;
create function test.pf_status(p_order text) returns text language sql stable security definer as
  $$ select status from public.orders where id = test.get(p_order)::uuid $$;
create function test.pf_sales(p_order text) returns bigint language sql stable security definer as
  $$ select count(*) from public.stock_movements where order_id = test.get(p_order)::uuid and reason = 'sale' $$;
create function test.pf_due(p_order text) returns date language sql stable security definer as
  $$ select due_date from public.financial_transactions where order_id = test.get(p_order)::uuid and type = 'income' $$;
-- outra conexão (dblink) logada como p_email, sem transação aberta
create function test.pf_connect(p_name text, p_email text) returns void language plpgsql as $$
begin
  perform test.dblink_connect(p_name, format('dbname=%s host=%s port=%s user=postgres', current_database(),
    split_part(current_setting('unix_socket_directories'), ',', 1), current_setting('port')));
  perform test.dblink_exec(p_name, format('set client_min_messages = warning; select set_config(%L, %L, false); set role authenticated',
    'request.jwt.claim.sub', test.uid(p_email)::text));
end $$;
grant execute on all functions in schema test to anon, authenticated;

-- Cenário: loja MASTER (tem gestão de estoque) e loja PRO (não tem), mesmo dono; gerente delegado na MASTER.
insert into auth.users(email) values ('pf.owner@t.local'), ('pf.deleg@t.local'), ('pf.alvo@t.local'), ('pf.other@t.local');
call test.login('pf.owner@t.local');
insert into test.ctx values ('pf_T', public.create_tenant('Pente Fino Master', 'pente-fino-master', '41999996001', 'master', 'restaurante')::text);
insert into test.ctx values ('pf_P', public.create_tenant('Pente Fino Pro', 'pente-fino-pro', '41999996002', 'pro', 'restaurante')::text);
call test.su();
update public.tenant_settings set min_order_value = 0, payment_methods = array['pix', 'cash'], accepts_pickup = true, storefront_published = true
 where tenant_id in (test.get('pf_T')::uuid, test.get('pf_P')::uuid);
insert into public.products(tenant_id, name, price, track_stock, stock_qty) values
  (test.get('pf_T')::uuid, 'Pudim Estoque', 12, true, 3),
  (test.get('pf_T')::uuid, 'Torta Estoque', 15, true, 1),
  (test.get('pf_T')::uuid, 'Bolo X', 10, true, 50),
  (test.get('pf_T')::uuid, 'Bolo Y', 10, true, 50),
  (test.get('pf_T')::uuid, 'Café Livre', 5, false, 0),
  (test.get('pf_P')::uuid, 'Pudim Pro', 12, true, 0);
insert into test.ctx select 'pf_pudim', id::text from public.products where name = 'Pudim Estoque';
insert into test.ctx select 'pf_torta', id::text from public.products where name = 'Torta Estoque';
insert into test.ctx select 'pf_x', id::text from public.products where name = 'Bolo X';
insert into test.ctx select 'pf_y', id::text from public.products where name = 'Bolo Y';
insert into test.ctx select 'pf_cafe', id::text from public.products where name = 'Café Livre';
insert into test.ctx select 'pf_pudimpro', id::text from public.products where name = 'Pudim Pro';

select test.ok('MASTER tem gestão de estoque e PRO não (pré-condição dos testes)',
  private.has_feature(test.get('pf_T')::uuid, 'inventory_management')
  and not private.has_feature(test.get('pf_P')::uuid, 'inventory_management'));

-- ============================================================================================
-- B4. Linhas repetidas do mesmo produto somam na conferência
-- ============================================================================================
call test.login('pf.owner@t.local');
select test.fails('B4: 2 + 2 do mesmo produto com estoque 3 é recusado (antes passava linha a linha)',
  $q$ select test.pf_order('pf_T', test.pf_items(test.pf_line('pf_pudim', 2), test.pf_line('pf_pudim', 2))) $q$, '22023');
select test.ok('B4: a recusa não criou pedido nem mexeu no estoque',
  test.pf_stock('pf_pudim') = 3
  and not exists (select 1 from public.orders where tenant_id = test.get('pf_T')::uuid));
insert into test.ctx values ('pf_o3', test.pf_order('pf_T', test.pf_items(test.pf_line('pf_pudim', 2), test.pf_line('pf_pudim', 1))));
select test.ok('B4: 2 + 1 com estoque 3 é aceito (soma exata)', test.pf_status('pf_o3') = 'pending');
select test.ok('B4: o mesmo produto em uma linha só continua funcionando',
  (public.quote_order('pente-fino-master', test.pf_items(test.pf_line('pf_pudim', 3)), 'pickup', null, null)->>'subtotal')::numeric = 36);
select test.fails('B4: orçamento público também soma as linhas',
  $q$ select public.quote_order('pente-fino-master', test.pf_items(test.pf_line('pf_pudim', 3), test.pf_line('pf_pudim', 1)), 'pickup', null, null) $q$, '22023');

-- ============================================================================================
-- B3. Confirmação sequencial: a última unidade só sai uma vez
-- ============================================================================================
select public.update_order_status(test.get('pf_o3')::uuid, 'confirmed');
select test.ok('B3: confirmar pedido com linhas somadas baixa o total do produto',
  test.pf_stock('pf_pudim') = 0 and test.pf_sales('pf_o3') = 2);
insert into test.ctx values ('pf_a', test.pf_order('pf_T', test.pf_items(test.pf_line('pf_torta', 1))));
insert into test.ctx values ('pf_b', test.pf_order('pf_T', test.pf_items(test.pf_line('pf_torta', 1))));
select test.ok('B3: dois pedidos pendentes da última torta (o pedido não reserva estoque)',
  test.pf_status('pf_a') = 'pending' and test.pf_status('pf_b') = 'pending' and test.pf_stock('pf_torta') = 1);
select public.update_order_status(test.get('pf_a')::uuid, 'confirmed');
do $$
declare v_msg text;
begin
  perform public.update_order_status(test.get('pf_b')::uuid, 'confirmed');
  raise exception 'FALHA [B3 sequencial]: a segunda confirmação deveria ser recusada';
exception when sqlstate '22023' then
  get stacked diagnostics v_msg = message_text;
  insert into test.ctx values ('pf_msg_seq', v_msg);
end $$;
select test.ok('B3: a segunda confirmação é recusada com mensagem clara (produto, disponível e pedido)',
  test.get('pf_msg_seq') = 'Estoque insuficiente para Torta Estoque: disponível 0, no pedido 1. Ajuste o estoque ou o pedido antes de confirmar.');
select test.ok('B3: estoque nunca fica negativo; o pedido recusado continua pendente e sem baixa',
  test.pf_stock('pf_torta') = 0 and test.pf_status('pf_b') = 'pending' and test.pf_sales('pf_b') = 0 and test.pf_sales('pf_a') = 1);
select public.update_order_status(test.get('pf_a')::uuid, 'cancelled', 'cliente desistiu');
select test.ok('B3: cancelar o confirmado devolve a unidade (fluxo antigo intacto)', test.pf_stock('pf_torta') = 1);
select public.update_order_status(test.get('pf_b')::uuid, 'confirmed');
select test.ok('B3: com a unidade de volta, o pedido pendente confirma normalmente',
  test.pf_status('pf_b') = 'confirmed' and test.pf_stock('pf_torta') = 0 and test.pf_sales('pf_b') = 1);

-- loja sem gestão de estoque no plano: nada muda (sem trava, sem recusa)
call test.su();
update public.tenant_settings set payment_methods = array['pix'] where tenant_id = test.get('pf_P')::uuid;
call test.login('pf.owner@t.local');
insert into test.ctx values ('pf_pro', test.pf_order('pf_P', test.pf_items(test.pf_line('pf_pudimpro', 2))));
select public.update_order_status(test.get('pf_pro')::uuid, 'confirmed');
select test.ok('B3: plano sem gestão de estoque confirma como antes, sem baixa e sem recusa',
  test.pf_status('pf_pro') = 'confirmed' and test.pf_stock('pf_pudimpro') = 0 and test.pf_sales('pf_pro') = 0);

-- ============================================================================================
-- B3. Concorrência REAL: duas conexões confirmam a última unidade ao mesmo tempo
-- ============================================================================================
call test.su();
update public.products set stock_qty = 1 where id = test.get('pf_torta')::uuid;
call test.login('pf.owner@t.local');
insert into test.ctx values ('pf_c1', test.pf_order('pf_T', test.pf_items(test.pf_line('pf_torta', 1))));
insert into test.ctx values ('pf_c2', test.pf_order('pf_T', test.pf_items(test.pf_line('pf_torta', 1))));
call test.su();
do $$
declare v_pid int; v_wait text; v_err text; v_busy int;
begin
  perform test.pf_connect('pf_a', 'pf.owner@t.local');
  perform test.pf_connect('pf_b', 'pf.owner@t.local');
  -- A confirma dentro de uma transação aberta (segura a trava do produto)
  perform test.dblink_exec('pf_a', 'begin');
  perform * from test.dblink('pf_a', format('select 1 from (select public.update_order_status(%L, ''confirmed'')) s', test.get('pf_c1'))) as t(x int);
  -- B tenta confirmar a outra ao mesmo tempo
  select x into v_pid from test.dblink('pf_b', 'select pg_backend_pid()') as t(x int);
  perform test.dblink_send_query('pf_b', format('select 1 from (select public.update_order_status(%L, ''confirmed'')) s', test.get('pf_c2')));
  perform pg_sleep(0.6);
  v_busy := test.dblink_is_busy('pf_b');
  select wait_event_type into v_wait from pg_stat_activity where pid = v_pid;
  insert into test.ctx values ('pf_busy', v_busy::text), ('pf_wait', coalesce(v_wait, '-'));
  -- A grava; B acorda, relê o estoque e é recusada
  perform test.dblink_exec('pf_a', 'commit');
  perform * from test.dblink_get_result('pf_b', false) as t(x int);
  v_err := test.dblink_error_message('pf_b');
  perform * from test.dblink_get_result('pf_b', false) as t(x int);
  insert into test.ctx values ('pf_err', v_err);
  perform test.dblink_disconnect('pf_a');
  perform test.dblink_disconnect('pf_b');
end $$;
select test.ok('B3 concorrente: a segunda conexão ficou PARADA esperando a trava do produto',
  test.get('pf_busy') = '1' and test.get('pf_wait') = 'Lock');
select test.ok('B3 concorrente: liberada a trava, a segunda é recusada por estoque',
  test.get('pf_err') like '%Estoque insuficiente para Torta Estoque: disponível 0, no pedido 1%');
select test.ok('B3 concorrente: uma única baixa, estoque 0 (nunca -1), primeiro confirmado e segundo pendente',
  test.pf_stock('pf_torta') = 0 and test.pf_status('pf_c1') = 'confirmed' and test.pf_status('pf_c2') = 'pending'
  and test.pf_sales('pf_c1') = 1 and test.pf_sales('pf_c2') = 0);

-- Mesmos produtos em ordem inversa nos dois pedidos: travas em ordem fixa, os dois confirmam (sem deadlock)
call test.login('pf.owner@t.local');
insert into test.ctx values ('pf_d1', test.pf_order('pf_T', test.pf_items(test.pf_line('pf_x', 1), test.pf_line('pf_y', 1))));
insert into test.ctx values ('pf_d2', test.pf_order('pf_T', test.pf_items(test.pf_line('pf_y', 1), test.pf_line('pf_x', 1))));
call test.su();
do $$
declare v_err text; v_busy int;
begin
  perform test.pf_connect('pf_a', 'pf.owner@t.local');
  perform test.pf_connect('pf_b', 'pf.owner@t.local');
  perform test.dblink_exec('pf_a', 'begin');
  perform * from test.dblink('pf_a', format('select 1 from (select public.update_order_status(%L, ''confirmed'')) s', test.get('pf_d1'))) as t(x int);
  perform test.dblink_send_query('pf_b', format('select 1 from (select public.update_order_status(%L, ''confirmed'')) s', test.get('pf_d2')));
  perform pg_sleep(0.6);
  v_busy := test.dblink_is_busy('pf_b');
  perform test.dblink_exec('pf_a', 'commit');
  perform * from test.dblink_get_result('pf_b', false) as t(x int);
  v_err := test.dblink_error_message('pf_b');
  perform * from test.dblink_get_result('pf_b', false) as t(x int);
  insert into test.ctx values ('pf_dl_busy', v_busy::text), ('pf_dl_err', coalesce(nullif(v_err, ''), 'OK'));
  perform test.dblink_disconnect('pf_a');
  perform test.dblink_disconnect('pf_b');
end $$;
select test.ok('B3 ordem fixa: a segunda esperou e confirmou sem erro (nada de deadlock)',
  test.get('pf_dl_busy') = '1' and test.get('pf_dl_err') = 'OK'
  and test.pf_status('pf_d1') = 'confirmed' and test.pf_status('pf_d2') = 'confirmed'
  and test.pf_stock('pf_x') = 48 and test.pf_stock('pf_y') = 48);

-- ============================================================================================
-- B1. Lançamento de venda no dia da loja (independe do fuso do servidor e da sessão)
-- ============================================================================================
-- Kiritimati (UTC+14) e Etc/GMT+12 (UTC-12): a qualquer hora, ao menos um dos dois está em outro dia
-- que o UTC, então o teste sempre distingue o comportamento antigo (current_date em UTC).
create function test.pf_paid_day(p_tz text, p_session_tz text) returns date language plpgsql as $$
declare v_o text;
begin
  call test.su();
  update public.tenants set timezone = p_tz where id = test.get('pf_T')::uuid;
  call test.login('pf.owner@t.local');
  perform set_config('timezone', p_session_tz, false);
  v_o := public.create_manual_order(test.get('pf_T')::uuid, 'Cliente Fuso', '41999990002', 'pickup', 'pix',
           test.pf_items(test.pf_line('pf_cafe', 1)))::text;
  perform public.set_order_payment(v_o::uuid, 'paid');
  call test.su();
  perform set_config('timezone', 'UTC', false);
  return (select due_date from public.financial_transactions where order_id = v_o::uuid and type = 'income');
end $$;
select test.ok('B1: pedido pago entra no dia da loja em UTC+14 (sessão em UTC, como no Supabase)',
  test.pf_paid_day('Pacific/Kiritimati', 'UTC') = (now() at time zone 'Pacific/Kiritimati')::date);
select test.ok('B1: pedido pago entra no dia da loja em UTC-12 (sessão em UTC)',
  test.pf_paid_day('Etc/GMT+12', 'UTC') = (now() at time zone 'Etc/GMT+12')::date);
select test.ok('B1: pedido pago entra no dia de São Paulo, com a sessão em UTC',
  test.pf_paid_day('America/Sao_Paulo', 'UTC') = (now() at time zone 'America/Sao_Paulo')::date);
select test.ok('B1: pedido pago entra no dia de São Paulo, com a sessão em America/Sao_Paulo',
  test.pf_paid_day('America/Sao_Paulo', 'America/Sao_Paulo') = (now() at time zone 'America/Sao_Paulo')::date);
select test.ok('B1: o fuso da SESSÃO não influencia (loja UTC-12, sessão UTC+14)',
  test.pf_paid_day('Etc/GMT+12', 'Pacific/Kiritimati') = (now() at time zone 'Etc/GMT+12')::date);
select test.ok('B1: o teste distingue o erro antigo (um dos fusos extremos difere do dia UTC agora)',
  (now() at time zone 'Pacific/Kiritimati')::date <> (now() at time zone 'UTC')::date
  or (now() at time zone 'Etc/GMT+12')::date <> (now() at time zone 'UTC')::date);

-- pagamento de conta de mesa
create function test.pf_table_paid_day(p_tz text) returns date language plpgsql as $$
declare v_s uuid; v_t uuid; v_p jsonb;
begin
  call test.su();
  update public.tenants set timezone = p_tz where id = test.get('pf_T')::uuid;
  insert into public.dining_tables(tenant_id, label) values (test.get('pf_T')::uuid, 'Mesa ' || p_tz) returning id into v_t;
  call test.login('pf.owner@t.local');
  v_s := (public.open_service(test.get('pf_T')::uuid, v_t, 2, null, null)->>'session_id')::uuid;
  perform public.add_table_round(v_s, test.pf_items(test.pf_line('pf_cafe', 2)), null);
  v_p := public.add_table_payment(v_s, 10, 'pix');
  call test.su();
  return (select f.due_date from public.financial_transactions f join public.table_payments tp on tp.id = f.table_payment_id
           where tp.session_id = v_s order by f.created_at desc limit 1);
end $$;
select test.ok('B1: pagamento de conta de mesa entra no dia da loja (UTC+14)',
  test.pf_table_paid_day('Pacific/Kiritimati') = (now() at time zone 'Pacific/Kiritimati')::date);
select test.ok('B1: pagamento de conta de mesa entra no dia da loja (UTC-12)',
  test.pf_table_paid_day('Etc/GMT+12') = (now() at time zone 'Etc/GMT+12')::date);
select test.ok('B1: pagamento de conta de mesa entra no dia de São Paulo',
  test.pf_table_paid_day('America/Sao_Paulo') = (now() at time zone 'America/Sao_Paulo')::date);
call test.su();
update public.tenants set timezone = 'America/Sao_Paulo' where id = test.get('pf_T')::uuid;
set timezone = 'UTC';

-- ============================================================================================
-- S4. Papel personalizado: quem não é proprietário só concede o que já possui
-- ============================================================================================
call test.login('pf.owner@t.local');
insert into public.roles(tenant_id, key, name, base_role) values (test.get('pf_T')::uuid, 'delegado_pf', 'Delegado', 'custom');
insert into test.ctx select 'pf_rdel', id::text from public.roles where tenant_id = test.get('pf_T')::uuid and key = 'delegado_pf';
select public.set_role_permissions(test.get('pf_rdel')::uuid, array['roles.manage', 'orders.view']);
select public.add_member(test.get('pf_T')::uuid, 'pf.deleg@t.local', test.get('pf_rdel')::uuid, 'Delegado PF');
insert into public.roles(tenant_id, key, name, base_role) values (test.get('pf_T')::uuid, 'caixa_pf', 'Caixa', 'custom');
insert into test.ctx select 'pf_rcaixa', id::text from public.roles where tenant_id = test.get('pf_T')::uuid and key = 'caixa_pf';
select public.set_role_permissions(test.get('pf_rcaixa')::uuid, array['financial.view']);
select test.ok('S4: o proprietário continua concedendo qualquer permissão',
  (select array_agg(permission_key order by permission_key) from public.role_permissions where role_id = test.get('pf_rcaixa')::uuid) = array['financial.view']);

call test.login('pf.deleg@t.local');
select test.fails('S4: delegado não amplia o próprio papel com permissão que não tem',
  $q$ select public.set_role_permissions(test.get('pf_rdel')::uuid, array['roles.manage', 'orders.view', 'financial.view']) $q$, '42501');
select test.ok('S4: a tentativa não alterou o papel do delegado',
  (select array_agg(permission_key order by permission_key) from public.role_permissions where role_id = test.get('pf_rdel')::uuid) = array['orders.view', 'roles.manage']);
insert into public.roles(tenant_id, key, name, base_role) values (test.get('pf_T')::uuid, 'novo_pf', 'Novo', 'custom');
insert into test.ctx select 'pf_rnovo', id::text from public.roles where tenant_id = test.get('pf_T')::uuid and key = 'novo_pf';
select test.fails('S4: delegado não cria papel com permissão que não tem',
  $q$ select public.set_role_permissions(test.get('pf_rnovo')::uuid, array['subscription.manage']) $q$, '42501');
select public.set_role_permissions(test.get('pf_rnovo')::uuid, array['orders.view']);
select test.ok('S4: delegado concede o que ele mesmo tem',
  (select array_agg(permission_key) from public.role_permissions where role_id = test.get('pf_rnovo')::uuid) = array['orders.view']);
select test.fails('S4: INSERT direto em role_permissions também é barrado',
  $q$ insert into public.role_permissions(role_id, tenant_id, permission_key) values (test.get('pf_rnovo')::uuid, test.get('pf_T')::uuid, 'financial.view') $q$, '42501');
select public.set_role_permissions(test.get('pf_rcaixa')::uuid, array['financial.view', 'orders.view']);
select test.ok('S4: delegado pode manter uma permissão que o papel já tinha (definida pelo proprietário) e somar uma que ele tem',
  (select array_agg(permission_key order by permission_key) from public.role_permissions where role_id = test.get('pf_rcaixa')::uuid) = array['financial.view', 'orders.view']);
select public.set_role_permissions(test.get('pf_rcaixa')::uuid, array['orders.view']);
select test.ok('S4: retirar permissões continua permitido',
  (select array_agg(permission_key) from public.role_permissions where role_id = test.get('pf_rcaixa')::uuid) = array['orders.view']);
select test.fails('S4: e, depois de retirada, ele não a devolve',
  $q$ select public.set_role_permissions(test.get('pf_rcaixa')::uuid, array['financial.view']) $q$, '42501');
call test.login('pf.other@t.local');
select test.fails('S4: quem é de outra loja não mexe em papel nenhum',
  $q$ select public.set_role_permissions(test.get('pf_rnovo')::uuid, array['orders.view']) $q$);

call test.su();
select count(*) from test.results;
