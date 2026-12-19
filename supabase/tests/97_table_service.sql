-- =============================================================================
-- ORDENA — Garçom Mesa: mesas e comandas (migration 0034).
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
    raise exception 'ABORTADO: 97_table_service.sql só roda no banco local descartável (dados reais detectados)';
  end if;
end $$;

-- 0. Aditiva: coluna nula, nenhum pedido existente ligado a comanda, permissões no recurso existente.
select test.ok('coluna nova em orders: nula e sem valor padrão',
  (select is_nullable = 'YES' and column_default is null from information_schema.columns
    where table_schema = 'public' and table_name = 'orders' and column_name = 'table_session_id'));
select test.ok('nenhum pedido existente nasce ligado a mesa', not exists (select 1 from public.orders where table_session_id is not null));
select test.ok('3 permissões de mesas ligadas a order_management',
  (select count(*) = 3 and bool_and(feature_key = 'order_management' and module = 'mesas') from public.permissions where key like 'tables.%'));
select test.ok('modelos: gerente 3, atendente 2 (ver e lançar), cozinha e entregador nenhuma',
  (select count(*) from public.role_templates where base_role = 'manager' and permission_key like 'tables.%') = 3
  and (select array_agg(permission_key order by permission_key) from public.role_templates where base_role = 'attendant' and permission_key like 'tables.%')
      = array['tables.create', 'tables.view']
  and not exists (select 1 from public.role_templates where base_role in ('kitchen', 'courier') and permission_key like 'tables.%'));
select test.ok('nenhum plano ganhou recurso novo', not exists (select 1 from public.feature_catalog where key like '%table%' or key like '%mesa%'));
select test.ok('RLS ligada nas tabelas novas',
  (select bool_and(relrowsecurity) from pg_class where oid in ('public.dining_tables'::regclass, 'public.table_sessions'::regclass)));

create function test.tb_fp() returns text language sql stable security definer as $$
  select md5(coalesce((select string_agg(to_jsonb(o)::text, '' order by o.id) from public.orders o where o.tenant_id not in (test.get('tb_T')::uuid, test.get('tb_U')::uuid)), '')
          || coalesce((select string_agg(rp.role_id::text || rp.permission_key, '' order by rp.role_id, rp.permission_key) from public.role_permissions rp
                        where rp.tenant_id not in (test.get('tb_T')::uuid, test.get('tb_U')::uuid)), '')
          || coalesce((select string_agg(to_jsonb(c)::text, '' order by c.id) from public.customers c), '')
          || coalesce((select string_agg(to_jsonb(p)::text, '' order by p.id) from public.products p where p.tenant_id not in (test.get('tb_T')::uuid, test.get('tb_U')::uuid)), '')) $$;
create function test.tb_board() returns jsonb language sql stable security definer as
  $$ select public.table_board(test.get('tb_T')::uuid) $$;
create function test.tb_round(p_session text, p_item jsonb) returns jsonb language sql security definer as
  $$ select public.add_table_round(test.get(p_session)::uuid, jsonb_build_array(p_item)) $$;
create function test.tb_table(p_board jsonb, p_label text) returns jsonb language sql immutable as
  $$ select t from jsonb_array_elements(p_board) t where t->>'label' = p_label $$;
grant execute on all functions in schema test to anon, authenticated;

-- Cenário: loja PRO nova (dono, gerente, atendente, cozinha) e loja BASIC de outra pessoa.
insert into auth.users(email) values ('tb.owner@t.local'), ('tb.man@t.local'), ('tb.att@t.local'), ('tb.kit@t.local'), ('tb.other@t.local');
call test.login('tb.owner@t.local');
insert into test.ctx values ('tb_T', public.create_tenant('Salão Mesas', 'salao-mesas-tb', '41999993001', 'pro', 'restaurante')::text);
select public.add_member(test.get('tb_T')::uuid, 'tb.man@t.local',
  (select id from public.roles where tenant_id = test.get('tb_T')::uuid and key = 'manager'), 'Gerente');
select public.add_member(test.get('tb_T')::uuid, 'tb.att@t.local',
  (select id from public.roles where tenant_id = test.get('tb_T')::uuid and key = 'attendant'), 'Atendente');
select public.add_member(test.get('tb_T')::uuid, 'tb.kit@t.local',
  (select id from public.roles where tenant_id = test.get('tb_T')::uuid and key = 'kitchen'), 'Cozinha');
call test.login('tb.other@t.local');
insert into test.ctx values ('tb_U', public.create_tenant('Outro Salão', 'outro-salao-tb', '41999993002', 'basic', 'restaurante')::text);
call test.su();
select test.ok('loja nova: gerente e atendente já nascem com as permissões de mesas',
  (select count(*) from public.role_permissions rp join public.roles r on r.id = rp.role_id
    where r.tenant_id = test.get('tb_T')::uuid and rp.permission_key like 'tables.%' and r.key = 'manager') = 3
  and (select count(*) from public.role_permissions rp join public.roles r on r.id = rp.role_id
    where r.tenant_id = test.get('tb_T')::uuid and rp.permission_key like 'tables.%' and r.key = 'attendant') = 2);
update public.tenant_settings set min_order_value = 0, accepts_pickup = true, storefront_published = true, opening_hours = '{}'::jsonb
 where tenant_id in (test.get('tb_T')::uuid, test.get('tb_U')::uuid);
insert into public.products(tenant_id, name, price) select test.get('tb_T')::uuid, n, p from (values ('Prato Mesa', 52), ('Refri Mesa', 7)) v(n, p);
insert into test.ctx select 'tb_'||k, id::text from public.products p, (values ('pr','Prato Mesa'),('rf','Refri Mesa')) v(k, n)
 where p.tenant_id = test.get('tb_T')::uuid and p.name = v.n;
insert into public.products(tenant_id, name, price) values (test.get('tb_U')::uuid, 'Prato Outro', 30);
insert into test.ctx select 'tb_uprod', id::text from public.products where tenant_id = test.get('tb_U')::uuid;
insert into test.ctx select 'tb_fp0', test.tb_fp();

-- 1. Cadastro de mesas: só quem gerencia, e só na própria loja.
call test.login('tb.att@t.local');
select test.fails('atendente não cadastra mesa',
  format($$insert into public.dining_tables(tenant_id, label) values (%L, 'Mesa X')$$, test.get('tb_T')), '42501');
call test.login('tb.other@t.local');
select test.fails('dono de outra loja não cadastra mesa aqui',
  format($$insert into public.dining_tables(tenant_id, label) values (%L, 'Mesa X')$$, test.get('tb_T')), '42501');
insert into public.dining_tables(tenant_id, label) values (test.get('tb_U')::uuid, 'Mesa Outra');
call test.login('tb.man@t.local');
insert into public.dining_tables(tenant_id, label, sort_order) values
  (test.get('tb_T')::uuid, 'Mesa 1', 1), (test.get('tb_T')::uuid, 'Mesa 2', 2), (test.get('tb_T')::uuid, 'Varanda', 3), (test.get('tb_T')::uuid, 'Mesa Velha', 9);
select test.fails('nome de mesa repetido recusado',
  format($$insert into public.dining_tables(tenant_id, label) values (%L, ' mesa 1 ')$$, test.get('tb_T')), '23505');
select test.fails('nome de mesa vazio recusado',
  format($$insert into public.dining_tables(tenant_id, label) values (%L, '  ')$$, test.get('tb_T')), '23514');
update public.dining_tables set is_active = false where tenant_id = test.get('tb_T')::uuid and label = 'Mesa Velha';
select test.ok('gerente não vê mesas de outra loja', not exists (select 1 from public.dining_tables where tenant_id = test.get('tb_U')::uuid));
call test.su();
insert into test.ctx select 'tb_m'||k, id::text from public.dining_tables d, (values ('1','Mesa 1'),('2','Mesa 2'),('v','Varanda'),('x','Mesa Velha')) v(k, n)
 where d.tenant_id = test.get('tb_T')::uuid and d.label = v.n;
insert into test.ctx select 'tb_mu', id::text from public.dining_tables where tenant_id = test.get('tb_U')::uuid;
call test.login('tb.kit@t.local');
select test.ok('cozinha não vê mesas', not exists (select 1 from public.dining_tables));
call test.anon();
select test.fails('visitante não lê mesas', 'select * from public.dining_tables', '42501');

-- 2. Quem abre a mesa.
select test.fails('visitante não abre mesa', format($$select public.open_table(%L, %L)$$, test.get('tb_T'), test.get('tb_m1')), '42501');
call test.login('outsider@t.local');
select test.fails('pessoa de fora não abre mesa', format($$select public.open_table(%L, %L)$$, test.get('tb_T'), test.get('tb_m1')), '42501');
select test.fails('pessoa de fora não vê o quadro', format($$select public.table_board(%L)$$, test.get('tb_T')), '42501');
call test.login('tb.kit@t.local');
select test.fails('cozinha não abre mesa', format($$select public.open_table(%L, %L)$$, test.get('tb_T'), test.get('tb_m1')), '42501');
call test.login('tb.att@t.local');
select test.fails('mesa de outra loja não é encontrada', format($$select public.open_table(%L, %L)$$, test.get('tb_T'), test.get('tb_mu')), 'P0002');
select test.fails('mesa desativada não abre', format($$select public.open_table(%L, %L)$$, test.get('tb_T'), test.get('tb_mx')), '22023');
select test.fails('número de pessoas inválido', format($$select public.open_table(%L, %L, 0)$$, test.get('tb_T'), test.get('tb_m1')), '22023');
insert into test.ctx select 'tb_s1', public.open_table(test.get('tb_T')::uuid, test.get('tb_m1')::uuid, 4)->>'session_id';
select test.ok('abrir de novo devolve a mesma comanda',
  (select r->>'session_id' = test.get('tb_s1') and (r->>'already_open')::boolean
     from (select public.open_table(test.get('tb_T')::uuid, test.get('tb_m1')::uuid) r) x));
select test.ok('quadro: só mesas ativas, na ordem, Mesa 1 ocupada e Mesa 2 livre',
  (select jsonb_agg(t->>'label') from jsonb_array_elements(test.tb_board()) t) = '["Mesa 1", "Mesa 2", "Varanda"]'::jsonb
  and test.tb_table(test.tb_board(), 'Mesa 1')->'session'->>'id' = test.get('tb_s1')
  and (test.tb_table(test.tb_board(), 'Mesa 1')->'session'->>'guests')::int = 4
  and test.tb_table(test.tb_board(), 'Mesa 2')->'session' = 'null'::jsonb);

-- 3. Rodadas: pedido normal dine_in/manual, preço do servidor, sem cliente nem telefone.
select test.fails('rodada vazia recusada', format($$select public.add_table_round(%L, '[]'::jsonb)$$, test.get('tb_s1')), '22023');
select test.fails('produto de outra loja recusado na rodada',
  format($$select test.tb_round('tb_s1', %L::jsonb)$$, jsonb_build_object('product_id', test.get('tb_uprod'), 'quantity', 1)), '22023');
insert into test.ctx select 'tb_r1', test.tb_round('tb_s1', jsonb_build_object('product_id', test.get('tb_pr'), 'quantity', 2, 'price', 0.01))->>'order_id';
call test.su();
select test.ok('rodada virou pedido dine_in/manual confirmado, na comanda, com preço do servidor',
  (select fulfillment = 'dine_in' and source = 'manual' and status = 'confirmed' and table_session_id = test.get('tb_s1')::uuid
          and total = 104 and subtotal = 104 and delivery_fee = 0 and discount = 0 and payment_status = 'unpaid' and payment_method = 'tab'
          and customer_name = 'Mesa 1' and customer_phone = '' and customer_id is null and created_by = test.uid('tb.att@t.local')
     from public.orders where id = test.get('tb_r1')::uuid));
select test.ok('histórico: pendente → confirmado pelo atendente',
  (select array_agg(to_status order by id) = array['pending', 'confirmed']
          and bool_and(changed_by = test.uid('tb.att@t.local'))
     from public.order_status_history where order_id = test.get('tb_r1')::uuid));
select test.ok('nenhum cliente fictício criado', test.tb_fp() = test.get('tb_fp0')
  and not exists (select 1 from public.customers where tenant_id = test.get('tb_T')::uuid));
call test.login('tb.kit@t.local');
select test.ok('cozinha recebe a rodada com o nome da mesa',
  (select k->>'table_label' = 'Mesa 1' and k->>'fulfillment' = 'dine_in'
     from jsonb_array_elements(public.kitchen_queue(test.get('tb_T')::uuid)) k where k->>'id' = test.get('tb_r1')));
select test.fails('cozinha não lança rodada', format($$select test.tb_round('tb_s1', %L::jsonb)$$, jsonb_build_object('product_id', test.get('tb_rf'))), '42501');
select test.fails('cozinha não vê o quadro', format($$select public.table_board(%L)$$, test.get('tb_T')), '42501');
call test.login('tb.other@t.local');
select test.fails('outra loja não lança na comanda', format($$select test.tb_round('tb_s1', %L::jsonb)$$, jsonb_build_object('product_id', test.get('tb_rf'))), 'P0002');
select test.fails('outra loja não lê a comanda', format($$select public.table_session_detail(%L)$$, test.get('tb_s1')), 'P0002');
call test.anon();
select test.fails('visitante não lança rodada', format($$select test.tb_round('tb_s1', %L::jsonb)$$, jsonb_build_object('product_id', test.get('tb_rf'))), 'P0002');

-- 4. Pausa da loja vale só para a vitrine: o salão segue lançando.
call test.login('tb.att@t.local');
select public.set_store_pause(test.get('tb_T')::uuid, 30);
insert into test.ctx select 'tb_r2', test.tb_round('tb_s1', jsonb_build_object('product_id', test.get('tb_rf'), 'quantity', 3))->>'order_id';
select test.ok('loja pausada: rodada da mesa aceita', test.get('tb_r2') is not null);
call test.anon();
select test.fails('loja pausada: vitrine segue recusando', format($$select public.place_order('salao-mesas-tb', 'Cliente', '41970003001', 'pickup', 'pix', %L::jsonb)$$,
  jsonb_build_array(jsonb_build_object('product_id', test.get('tb_rf'), 'quantity', 1))), '22023');
call test.login('tb.att@t.local');
select public.set_store_pause(test.get('tb_T')::uuid, 0);
-- item esgotado hoje segue bloqueado também na mesa
call test.su();
update public.products set sold_out_until = now() + interval '1 hour' where id = test.get('tb_pr')::uuid;
call test.login('tb.att@t.local');
select test.fails('item esgotado hoje recusado na mesa', format($$select test.tb_round('tb_s1', %L::jsonb)$$, jsonb_build_object('product_id', test.get('tb_pr'))), '22023');
call test.su();
update public.products set sold_out_until = null where id = test.get('tb_pr')::uuid;
call test.login('tb.att@t.local');
select test.ok('quadro: 2 rodadas, total 125, 2 em andamento',
  (select (s->>'rounds')::int = 2 and (s->>'total')::numeric = 125 and (s->>'pending')::int = 2 and (s->>'ready')::int = 0
     from (select test.tb_table(test.tb_board(), 'Mesa 1')->'session' s) x));
select test.ok('comanda detalhada: rodadas em ordem com itens, sem dados pessoais',
  (select jsonb_array_length(d->'rounds') = 2 and (d->>'total')::numeric = 125 and d->'table'->>'label' = 'Mesa 1'
          and d->'rounds'->0->'items'->0->>'name' = 'Prato Mesa' and (d->'rounds'->0->'items'->0->>'quantity')::int = 2
          and d->>'customer_name' is null and d->>'customer_phone' is null -- 0042: chaves existem, vazias sem cliente informado
     from (select public.table_session_detail(test.get('tb_s1')::uuid) d) x));

-- 5. Transferir e fechar: só quem gerencia.
select test.fails('atendente não transfere', format($$select public.transfer_table(%L, %L)$$, test.get('tb_s1'), test.get('tb_m2')), '42501');
select test.fails('atendente não fecha a conta', format($$select public.close_table(%L, 'pix')$$, test.get('tb_s1')), '42501');
insert into test.ctx select 'tb_s2', public.open_table(test.get('tb_T')::uuid, test.get('tb_mv')::uuid)->>'session_id';
call test.login('tb.man@t.local');
select test.fails('não transfere para mesa ocupada', format($$select public.transfer_table(%L, %L)$$, test.get('tb_s1'), test.get('tb_mv')), '23505');
select test.fails('não transfere para mesa de outra loja', format($$select public.transfer_table(%L, %L)$$, test.get('tb_s1'), test.get('tb_mu')), 'P0002');
select public.transfer_table(test.get('tb_s1')::uuid, test.get('tb_m2')::uuid);
call test.su();
select test.ok('transferida: comanda e rodadas agora na Mesa 2',
  (select table_id = test.get('tb_m2')::uuid from public.table_sessions where id = test.get('tb_s1')::uuid)
  and (select bool_and(customer_name = 'Mesa 2') from public.orders where table_session_id = test.get('tb_s1')::uuid));
call test.login('tb.man@t.local');
select test.ok('quadro: Mesa 1 livre de novo', test.tb_table(test.tb_board(), 'Mesa 1')->'session' = 'null'::jsonb);
select test.fails('forma de pagamento não aceita', format($$select public.close_table(%L, 'cheque')$$, test.get('tb_s1')), '22023');
select test.fails('não fecha com rodada em preparo', format($$select public.close_table(%L, 'pix')$$, test.get('tb_s1')), '22023');
-- cozinha termina a 1ª rodada; a 2ª é cancelada pelo gerente (fora da conta)
call test.login('tb.kit@t.local');
select public.update_order_status(test.get('tb_r1')::uuid, 'preparing');
select public.update_order_status(test.get('tb_r1')::uuid, 'ready');
call test.login('tb.man@t.local');
select public.update_order_status(test.get('tb_r2')::uuid, 'cancelled', 'Cliente desistiu');
select test.ok('quadro: 1 rodada pronta, total 104 (cancelada fora)',
  (select (s->>'ready')::int = 1 and (s->>'total')::numeric = 104 and (s->>'rounds')::int = 1
     from (select test.tb_table(test.tb_board(), 'Mesa 2')->'session' s) x));
select test.ok('fecha a conta: total 104 em 1 rodada',
  (select r->>'status' = 'closed' and (r->>'total')::numeric = 104 and (r->>'rounds')::int = 1
     from (select public.close_table(test.get('tb_s1')::uuid, 'pix') r) x));
call test.su();
select test.ok('rodada pronta virou entregue e paga no pix; cancelada segue sem pagamento',
  (select status = 'delivered' and payment_status = 'paid' and payment_method = 'pix' from public.orders where id = test.get('tb_r1')::uuid)
  and (select status = 'cancelled' and payment_status = 'unpaid' from public.orders where id = test.get('tb_r2')::uuid));
select test.ok('financeiro: 1 receita confirmada de 104 pela regra existente',
  (select count(*) = 1 and sum(amount) = 104 and bool_and(status = 'confirmed' and payment_method = 'pix')
     from public.financial_transactions where tenant_id = test.get('tb_T')::uuid and type = 'income'));
select test.ok('comanda fechada com total, forma e quem fechou',
  (select status = 'closed' and total = 104 and payment_method = 'pix' and closed_by = test.uid('tb.man@t.local') and closed_at is not null
     from public.table_sessions where id = test.get('tb_s1')::uuid));
call test.login('tb.man@t.local');
select test.fails('comanda fechada não recebe rodada', format($$select test.tb_round('tb_s1', %L::jsonb)$$, jsonb_build_object('product_id', test.get('tb_rf'))), '22023');
select test.fails('comanda fechada não fecha de novo', format($$select public.close_table(%L, 'pix')$$, test.get('tb_s1')), '22023');
select test.ok('mesa liberada abre comanda nova',
  (select r->>'session_id' <> test.get('tb_s1') and not (r->>'already_open')::boolean
     from (select public.open_table(test.get('tb_T')::uuid, test.get('tb_m2')::uuid) r) x));
-- comanda aberta por engano, sem rodadas: fecha como cancelada, sem financeiro
select test.ok('comanda vazia fecha como cancelada',
  (select r->>'status' = 'cancelled' from (select public.close_table(test.get('tb_s2')::uuid) r) x));
call test.su();
select test.ok('comanda vazia não gerou receita',
  (select count(*) = 1 from public.financial_transactions where tenant_id = test.get('tb_T')::uuid));
select test.fails('uma só comanda aberta por mesa (índice)',
  format($$insert into public.table_sessions(tenant_id, table_id) values (%L, %L)$$, test.get('tb_T'), test.get('tb_m2')), '23505');

-- 6. Comandas só mudam pelas funções; nada fora destas lojas mudou.
call test.login('tb.man@t.local');
select test.fails('sem escrita direta em comandas',
  format($$insert into public.table_sessions(tenant_id, table_id) values (%L, %L)$$, test.get('tb_T'), test.get('tb_mv')), '42501');
select test.fails('sem apagar mesas', format($$delete from public.dining_tables where id = %L$$, test.get('tb_mx')), '42501');
call test.su();
select test.ok('outras lojas, papéis, clientes e produtos intactos', test.tb_fp() = test.get('tb_fp0'));
select test.ok('funções novas fora do alcance do visitante; internas fechadas',
  not has_function_privilege('anon', 'public.table_board(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.open_table(uuid, uuid, int)', 'execute')
  and not has_function_privilege('anon', 'public.add_table_round(uuid, jsonb, text)', 'execute')
  and not has_function_privilege('anon', 'public.close_table(uuid, text)', 'execute')
  and not has_function_privilege('anon', 'public.transfer_table(uuid, uuid)', 'execute')
  and not has_function_privilege('anon', 'public.table_session_detail(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'private.insert_table_order(public.table_sessions, text, jsonb, text)', 'execute')
  and not has_function_privilege('authenticated', 'private.lock_table_session(uuid, text)', 'execute'));
select test.ok('RLS segue ligada em pedidos, itens e papéis',
  (select bool_and(relrowsecurity) from pg_class where oid in ('public.orders'::regclass, 'public.order_items'::regclass, 'public.role_permissions'::regclass)));

select count(*) from test.results;
