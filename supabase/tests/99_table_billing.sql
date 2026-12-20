-- =============================================================================
-- Conta e Pagamento das comandas (migration 0044): pagamentos parciais e com várias formas, divisão
-- (igual, por itens, valor livre), desconto com motivo, taxa de serviço desligada por padrão, estorno,
-- fechamento só quitado (ou com motivo), UMA receita por pagamento e nenhuma por rodada.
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
    raise exception 'ABORTADO: 99_table_billing.sql só roda no banco local descartável (dados reais detectados)';
  end if;
end $$;

-- 0. Aditiva ------------------------------------------------------------------------------------
select test.ok('RLS ligada nas tabelas novas',
  (select bool_and(relrowsecurity) from pg_class where oid in ('public.table_payments'::regclass, 'public.table_payment_items'::regclass,
                                                                'public.table_billing_settings'::regclass)));
select test.ok('nenhuma permissão nova e nenhum recurso novo de plano',
  (select count(*) = 3 from public.permissions where key like 'tables.%')
  and not exists (select 1 from public.permissions where key ilike '%payment%' or key ilike '%billing%')
  and not exists (select 1 from public.feature_catalog where key ilike '%billing%' or key ilike '%table_pay%'));
select test.ok('Garçom continua só com ver e lançar nas mesas',
  (select array_agg(permission_key order by permission_key) from public.role_templates where base_role = 'waiter') = array['tables.create', 'tables.view']);
select test.ok('ninguém grava direto em pagamentos, itens pagos ou configuração (só pelas funções)',
  not has_table_privilege('authenticated', 'public.table_payments', 'INSERT')
  and not has_table_privilege('authenticated', 'public.table_payments', 'UPDATE')
  and not has_table_privilege('authenticated', 'public.table_payments', 'DELETE')
  and not has_table_privilege('authenticated', 'public.table_payment_items', 'INSERT')
  and not has_table_privilege('authenticated', 'public.table_billing_settings', 'INSERT')
  and not has_table_privilege('anon', 'public.table_payments', 'SELECT'));
select test.ok('visitante não executa as funções novas',
  not has_function_privilege('anon', 'public.table_bill(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.add_table_payment(uuid, numeric, text, numeric, text, int, jsonb)', 'execute')
  and not has_function_privilege('anon', 'public.settle_table(uuid, text)', 'execute')
  and not has_function_privilege('anon', 'public.refund_table_payment(uuid, text)', 'execute'));

create function test.pg_fp() returns text language sql stable security definer as $$
  select md5(coalesce((select string_agg(to_jsonb(o)::text, '' order by o.id) from public.orders o where o.tenant_id not in (test.get('pg_T')::uuid, test.get('pg_U')::uuid)), '')
          || coalesce((select string_agg(to_jsonb(f)::text, '' order by f.id) from public.financial_transactions f where f.tenant_id not in (test.get('pg_T')::uuid, test.get('pg_U')::uuid)), '')
          || coalesce((select string_agg(to_jsonb(s)::text, '' order by s.id) from public.table_sessions s where s.tenant_id not in (test.get('pg_T')::uuid, test.get('pg_U')::uuid)), '')
          || coalesce((select string_agg(rp.role_id::text || rp.permission_key, '' order by rp.role_id, rp.permission_key) from public.role_permissions rp
                        where rp.tenant_id not in (test.get('pg_T')::uuid, test.get('pg_U')::uuid)), '')) $$;
create function test.pg_round(p_session text, p_product text, p_qty int default 1) returns text language sql security definer as
  $$ select public.add_table_round(test.get(p_session)::uuid, jsonb_build_array(jsonb_build_object('product_id', test.get(p_product), 'quantity', p_qty)))->>'order_id' $$;
create function test.pg_bill(p_session text) returns jsonb language sql security definer as
  $$ select public.table_bill(test.get(p_session)::uuid) $$;
create function test.pg_pay(p_session text, p_amount numeric, p_method text, p_kind text default 'amount', p_parts int default null,
                            p_tendered numeric default null, p_items jsonb default null) returns jsonb language sql security definer as
  $$ select public.add_table_payment(test.get(p_session)::uuid, p_amount, p_method, p_tendered, p_kind, p_parts, p_items) $$;
create function test.pg_events(p_session text) returns text[] language sql stable security definer as
  $$ select array_agg(kind order by id) from public.table_session_events where session_id = test.get(p_session)::uuid $$;
create function test.pg_income(p_session text, p_status text default 'confirmed') returns numeric language sql stable security definer as
  $$ select coalesce(sum(f.amount), 0) from public.financial_transactions f join public.table_payments p on p.id = f.table_payment_id
      where p.session_id = test.get(p_session)::uuid and f.type = 'income' and f.status = p_status $$;
create function test.pg_round_income(p_session text) returns bigint language sql stable security definer as
  $$ select count(*) from public.financial_transactions f join public.orders o on o.id = f.order_id where o.table_session_id = test.get(p_session)::uuid $$;
create function test.pg_ready(p_session text) returns void language plpgsql security definer as $$
declare r record;
begin
  for r in select id from public.orders where table_session_id = test.get(p_session)::uuid and status in ('pending', 'confirmed') loop
    perform public.update_order_status(r.id, 'preparing'); perform public.update_order_status(r.id, 'ready');
  end loop;
end $$;
grant execute on all functions in schema test to anon, authenticated;

-- Cenário: loja PRO (dono, gerente, atendente, garçom, cozinha) e loja BASIC de outra pessoa.
insert into auth.users(email) values ('pg.owner@t.local'), ('pg.man@t.local'), ('pg.att@t.local'), ('pg.wai@t.local'),
  ('pg.kit@t.local'), ('pg.other@t.local');
call test.login('pg.owner@t.local');
insert into test.ctx values ('pg_T', public.create_tenant('Bar da Conta', 'bar-da-conta-pg', '41999997001', 'pro', 'restaurante')::text);
select public.add_member(test.get('pg_T')::uuid, 'pg.man@t.local', (select id from public.roles where tenant_id = test.get('pg_T')::uuid and key = 'manager'), 'Gerente Paulo');
select public.add_member(test.get('pg_T')::uuid, 'pg.att@t.local', (select id from public.roles where tenant_id = test.get('pg_T')::uuid and key = 'attendant'), 'Atendente Rosa');
select public.add_member(test.get('pg_T')::uuid, 'pg.wai@t.local', (select id from public.roles where tenant_id = test.get('pg_T')::uuid and key = 'waiter'), 'Garçom Davi');
select public.add_member(test.get('pg_T')::uuid, 'pg.kit@t.local', (select id from public.roles where tenant_id = test.get('pg_T')::uuid and key = 'kitchen'), 'Cozinha Ivo');
call test.login('pg.other@t.local');
insert into test.ctx values ('pg_U', public.create_tenant('Outro Bar da Conta', 'outro-bar-conta-pg', '41999997002', 'basic', 'restaurante')::text);
call test.su();
insert into test.ctx values ('pg_fp0', test.pg_fp());
update public.tenant_settings set min_order_value = 0, payment_methods = array['pix', 'cash', 'credit_card', 'debit_card']
 where tenant_id in (test.get('pg_T')::uuid, test.get('pg_U')::uuid);
insert into public.products(tenant_id, name, price) values (test.get('pg_T')::uuid, 'Chopp Conta', 12), (test.get('pg_T')::uuid, 'Porção Conta', 30),
  (test.get('pg_U')::uuid, 'Suco Outro', 8);
insert into test.ctx select 'pg_chopp', id::text from public.products where tenant_id = test.get('pg_T')::uuid and name = 'Chopp Conta';
insert into test.ctx select 'pg_porcao', id::text from public.products where tenant_id = test.get('pg_T')::uuid and name = 'Porção Conta';
insert into test.ctx select 'pg_suco', id::text from public.products where tenant_id = test.get('pg_U')::uuid;
insert into public.customers(tenant_id, name, phone) values (test.get('pg_T')::uuid, 'Cliente Conta', '5541966665555');

-- 1. Garçom abre e lança; vê a conta (pré-conta) sem lista de pagamentos -----------------------------
call test.login('pg.wai@t.local');
insert into test.ctx select 'pg_s1', public.open_tab(test.get('pg_T')::uuid, 7, 'Cliente Conta', '41966665555', 3)->>'session_id';
insert into test.ctx values ('pg_r1', test.pg_round('pg_s1', 'pg_chopp', 2)), ('pg_r2', test.pg_round('pg_s1', 'pg_porcao', 1));
select test.ok('taxa de serviço DESLIGADA por padrão: conta = consumo (54)',
  test.pg_bill('pg_s1') @> '{"subtotal": 54, "service_pct": 0, "service_fee": 0, "discount": 0, "total": 54, "paid": 0, "balance": 54}');
select test.ok('garçom vê a pré-conta com itens, sem a lista de pagamentos e sem poder fechar',
  (select jsonb_array_length(b->'items') = 2 and b->'payments' = 'null'::jsonb and b->>'can_manage' = 'false' and b->>'label' = 'Comanda 07'
     from test.pg_bill('pg_s1') b));
select test.ok('a pré-conta não traz telefone do cliente', test.pg_bill('pg_s1')::text not like '%966665555%');
select test.ok('a forma "na conta da mesa" (tab) não aparece como forma de pagamento',
  not (test.pg_bill('pg_s1')->'payment_methods' ? 'tab') and test.pg_bill('pg_s1')->'payment_methods' ? 'pix');
select test.fails('garçom não registra pagamento', $$select test.pg_pay('pg_s1', 10, 'pix')$$, '42501');
select test.fails('garçom não fecha a conta', format($$select public.settle_table(%L)$$, test.get('pg_s1')), '42501');
select test.fails('garçom não fecha pelo fechamento rápido', format($$select public.close_table(%L, 'pix')$$, test.get('pg_s1')), '42501');
select test.fails('garçom não dá desconto', format($$select public.set_table_discount(%L, 5, null, 'amigo')$$, test.get('pg_s1')), '42501');
select test.fails('garçom não mexe na taxa', format($$select public.set_table_service_fee(%L, 0)$$, test.get('pg_s1')), '42501');
select test.fails('garçom não configura a taxa da loja', format($$select public.save_table_billing_settings(%L, true, 10)$$, test.get('pg_T')), '42501');
select test.fails('garçom não lê o financeiro', format($$select public.financial_summary(%L, current_date, current_date)$$, test.get('pg_T')), '42501');
call test.login('pg.att@t.local');
select test.fails('atendente também não registra pagamento (fechar conta é do gerente/proprietário)', $$select test.pg_pay('pg_s1', 10, 'pix')$$, '42501');
call test.login('pg.kit@t.local');
select test.fails('cozinha não vê a conta', $$select test.pg_bill('pg_s1')$$, '42501');
select test.pg_ready('pg_s1');

-- 2. Configuração e taxa de serviço -----------------------------------------------------------------
call test.login('pg.man@t.local');
select test.fails('taxa: acima de 30% recusada', format($$select public.save_table_billing_settings(%L, true, 50)$$, test.get('pg_T')), '22023');
select test.fails('taxa: zero recusada (desligue em vez disso)', format($$select public.save_table_billing_settings(%L, true, 0)$$, test.get('pg_T')), '22023');
select test.ok('gerente liga a taxa de 10% na loja', public.save_table_billing_settings(test.get('pg_T')::uuid, true, 10) @> '{"service_fee_enabled": true, "service_fee_pct": 10}');
select test.ok('com a taxa: 54 + 10% = 59,40', test.pg_bill('pg_s1') @> '{"subtotal": 54, "service_pct": 10, "service_fee": 5.40, "total": 59.40, "balance": 59.40}');

-- 3. Desconto com motivo e quem aplicou ------------------------------------------------------------
select test.fails('desconto sem motivo', format($$select public.set_table_discount(%L, 5)$$, test.get('pg_s1')), '22023');
select test.fails('desconto maior que o consumo', format($$select public.set_table_discount(%L, 60, null, 'erro')$$, test.get('pg_s1')), '22023');
select test.fails('desconto em valor e % ao mesmo tempo', format($$select public.set_table_discount(%L, 5, 10, 'erro')$$, test.get('pg_s1')), '22023');
select test.ok('10% de desconto (5,40), taxa sobre o valor com desconto (4,86): total 53,46',
  public.set_table_discount(test.get('pg_s1')::uuid, null, 10, 'Cliente fiel') @> '{"discount": 5.40, "total": 53.46, "balance": 53.46}');
call test.su();
select test.ok('desconto guarda quem aplicou, quando e o motivo',
  (select discount_by = test.uid('pg.man@t.local') and discount_at is not null and discount_reason = 'Cliente fiel'
     from public.table_sessions where id = test.get('pg_s1')::uuid));
call test.login('pg.man@t.local');

-- 4. Pagamentos: divisão igual, por itens, estorno, dinheiro com troco ---------------------------------
select test.fails('divisão igual sem o número de partes', $$select test.pg_pay('pg_s1', 17.82, 'pix', 'equal')$$, '22023');
select test.fails('forma de pagamento não aceita pela loja', $$select test.pg_pay('pg_s1', 10, 'meal_voucher')$$, '22023');
select test.fails('forma "tab" não é pagamento', $$select test.pg_pay('pg_s1', 10, 'tab')$$, '22023');
select test.fails('valor maior que o saldo', $$select test.pg_pay('pg_s1', 100, 'pix')$$, '22023');
select test.fails('valor zero', $$select test.pg_pay('pg_s1', 0, 'pix')$$, '22023');
select test.fails('troco só no dinheiro', $$select test.pg_pay('pg_s1', 10, 'pix', 'amount', null, 20)$$, '22023');
select test.ok('1ª parte da divisão igual por 3: 17,82 no Pix, saldo 35,64',
  test.pg_pay('pg_s1', 17.82, 'pix', 'equal', 3) @> '{"amount": 17.82, "balance": 35.64}');
select test.ok('o pagamento vira UMA receita confirmada no Financeiro, ligada a ele (Pix 17,82)',
  test.pg_income('pg_s1') = 17.82
  and (select count(*) = 1 and bool_and(f.payment_method = 'pix' and f.category = 'vendas' and f.order_id is null and f.description like 'Comanda 07%')
         from public.financial_transactions f join public.table_payments p on p.id = f.table_payment_id where p.session_id = test.get('pg_s1')::uuid));
insert into test.ctx select 'pg_item_porcao', i->>'id' from jsonb_array_elements(test.pg_bill('pg_s1')->'items') i where i->>'name' = 'Porção Conta';
insert into test.ctx select 'pg_item_chopp', i->>'id' from jsonb_array_elements(test.pg_bill('pg_s1')->'items') i where i->>'name' = 'Chopp Conta';
select test.ok('divisão por itens: a porção (30) com a proporção de desconto e taxa = 29,70, valor calculado no servidor',
  (test.pg_pay('pg_s1', 1, 'credit_card', 'items', null, null, jsonb_build_array(jsonb_build_object('id', test.get('pg_item_porcao'))))->>'amount')::numeric = 29.70);
insert into test.ctx select 'pg_pay_card', id::text from public.table_payments where session_id = test.get('pg_s1')::uuid and method = 'credit_card';
select test.ok('o item pago aparece com a quantidade paga', (select (i->>'paid_quantity')::int = 1 from jsonb_array_elements(test.pg_bill('pg_s1')->'items') i where i->>'name' = 'Porção Conta'));
select test.fails('o mesmo item não é pago duas vezes',
  format($$select test.pg_pay('pg_s1', 1, 'pix', 'items', null, null, %L::jsonb)$$, jsonb_build_array(jsonb_build_object('id', test.get('pg_item_porcao')))), '22023');
select test.fails('item repetido no mesmo pagamento',
  format($$select test.pg_pay('pg_s1', 1, 'pix', 'items', null, null, %L::jsonb)$$,
         jsonb_build_array(jsonb_build_object('id', test.get('pg_item_chopp'), 'quantity', 1), jsonb_build_object('id', test.get('pg_item_chopp'), 'quantity', 1))), '22023');
select test.fails('quantidade maior que a pedida',
  format($$select test.pg_pay('pg_s1', 1, 'pix', 'items', null, null, %L::jsonb)$$, jsonb_build_array(jsonb_build_object('id', test.get('pg_item_chopp'), 'quantity', 3))), '22023');
select test.fails('item de outra conta', format($$select test.pg_pay('pg_s1', 1, 'pix', 'items', null, null, %L::jsonb)$$,
  jsonb_build_array(jsonb_build_object('id', gen_random_uuid()))), 'P0002');
select test.fails('não fecha com saldo (5,94) sem motivo', format($$select public.settle_table(%L)$$, test.get('pg_s1')), '22023');
select test.fails('estorno sem motivo', format($$select public.refund_table_payment(%L, ' ')$$, test.get('pg_pay_card')), '22023');
select test.ok('estorno do cartão com motivo', public.refund_table_payment(test.get('pg_pay_card')::uuid, 'Cartão recusado') @> '{"status": "refunded"}');
select test.ok('estorno: o valor volta ao saldo (35,64) e o item fica livre de novo',
  test.pg_bill('pg_s1') @> '{"paid": 17.82, "balance": 35.64}'
  and (select (i->>'paid_quantity')::int = 0 from jsonb_array_elements(test.pg_bill('pg_s1')->'items') i where i->>'name' = 'Porção Conta'));
select test.ok('estorno: a receita do cartão fica cancelada no Financeiro (nada apagado)',
  test.pg_income('pg_s1', 'cancelled') = 29.70 and test.pg_income('pg_s1') = 17.82);
select test.fails('estorno repetido', format($$select public.refund_table_payment(%L, 'de novo')$$, test.get('pg_pay_card')), '22023');
select test.ok('valor livre no débito: 29,70', test.pg_pay('pg_s1', 29.70, 'debit_card') @> '{"balance": 5.94}');
select test.ok('dinheiro com troco: recebe 10, paga 5,94, troco 4,06',
  test.pg_pay('pg_s1', 5.94, 'cash', 'amount', null, 10) @> '{"amount": 5.94, "change": 4.06, "balance": 0}');
select test.fails('conta quitada não recebe mais pagamento', $$select test.pg_pay('pg_s1', 1, 'pix')$$, '22023');
select test.fails('desconto maior depois de pago: total ficaria menor que o pago',
  format($$select public.set_table_discount(%L, 20, null, 'mais desconto')$$, test.get('pg_s1')), '22023');
select test.fails('tirar a taxa depois de pago: total ficaria menor que o pago', format($$select public.set_table_service_fee(%L, 0)$$, test.get('pg_s1')), '22023');

-- 5. Fechamento: só quitada; rodadas pagas sem segunda receita ----------------------------------------
select test.ok('fecha a conta quitada: total 53,46, pago 53,46, várias formas',
  public.settle_table(test.get('pg_s1')::uuid) @> '{"status": "closed", "total": 53.46, "paid": 53.46, "payment_method": "multiple"}');
call test.su();
select test.ok('Financeiro: 3 receitas confirmadas (17,82 + 29,70 + 5,94) e 1 cancelada; NENHUMA receita por rodada',
  test.pg_income('pg_s1') = 53.46 and test.pg_round_income('pg_s1') = 0
  and (select count(*) = 3 from public.financial_transactions f join public.table_payments p on p.id = f.table_payment_id
        where p.session_id = test.get('pg_s1')::uuid and f.status = 'confirmed'));
select test.ok('rodadas ficam pagas e entregues; comanda guarda taxa, desconto e pago',
  (select bool_and(payment_status = 'paid' and status = 'delivered') from public.orders where table_session_id = test.get('pg_s1')::uuid)
  and (select status = 'closed' and total = 53.46 and paid_amount = 53.46 and service_fee_amount = 4.86 and discount_amount = 5.40
              and service_fee_pct = 10 and close_reason is null from public.table_sessions where id = test.get('pg_s1')::uuid));
select test.ok('linha do tempo: desconto, pagamentos, estorno e fechamento, em ordem',
  test.pg_events('pg_s1') = array['opened', 'round_added', 'round_added', 'discount_set', 'payment_added', 'payment_added',
                                  'payment_refunded', 'payment_added', 'payment_added', 'closed']);
select test.ok('eventos sem telefone do cliente', not exists (select 1 from public.table_session_events where session_id = test.get('pg_s1')::uuid
                                                              and data::text like '%966665555%'));
call test.login('pg.man@t.local');
select test.ok('conta fechada mostra saldo zero', test.pg_bill('pg_s1') @> '{"status": "closed", "total": 53.46, "paid": 53.46, "balance": 0}');
select test.fails('conta fechada não recebe pagamento', $$select test.pg_pay('pg_s1', 1, 'pix')$$, '22023');
select test.fails('conta fechada não estorna por aqui',
  format($$select public.refund_table_payment(%L, 'tarde')$$, (select id from public.table_payments where session_id = test.get('pg_s1')::uuid and method = 'pix')), '22023');
select test.fails('conta fechada não fecha de novo', format($$select public.settle_table(%L)$$, test.get('pg_s1')), '22023');
call test.login('pg.wai@t.local');
select test.ok('garçom não lê a tabela de pagamentos (RLS)', (select count(*) from public.table_payments) = 0);
select test.ok('garçom não lê as receitas', (select count(*) from public.financial_transactions) = 0);

-- 6. Fechamento com saldo: só com motivo, registrado ---------------------------------------------------
insert into test.ctx select 'pg_s2', public.open_tab(test.get('pg_T')::uuid, 8)->>'session_id';
select test.pg_round('pg_s2', 'pg_chopp', 1);
call test.login('pg.kit@t.local');
select test.pg_ready('pg_s2');
call test.login('pg.man@t.local');
select test.ok('taxa da comanda zerada pelo gerente (cliente não quis)', public.set_table_service_fee(test.get('pg_s2')::uuid, 0) @> '{"service_pct": 0, "total": 12}');
select test.fails('fechar com saldo sem motivo', format($$select public.settle_table(%L)$$, test.get('pg_s2')), '22023');
select test.fails('motivo curto demais', format($$select public.settle_table(%L, 'x')$$, test.get('pg_s2')), '22023');
select test.ok('fechar com saldo e motivo', public.settle_table(test.get('pg_s2')::uuid, 'Cliente saiu sem pagar') @> '{"status": "closed", "balance": 12}');
call test.su();
select test.ok('fechamento com saldo fica registrado: motivo, evento e nenhuma receita inventada',
  (select close_reason = 'Cliente saiu sem pagar' and paid_amount = 0 and total = 12 from public.table_sessions where id = test.get('pg_s2')::uuid)
  and exists (select 1 from public.table_session_events where session_id = test.get('pg_s2')::uuid and kind = 'force_closed'
                and data @> '{"reason": "Cliente saiu sem pagar", "balance": 12}')
  and test.pg_income('pg_s2') = 0 and test.pg_round_income('pg_s2') = 0);

-- 7. Fechamento rápido (close_table, mesmas chaves): paga o saldo e fecha ------------------------------
call test.login('pg.man@t.local');
insert into test.ctx select 'pg_s3', public.open_tab(test.get('pg_T')::uuid, 9)->>'session_id';
select test.pg_round('pg_s3', 'pg_chopp', 1);
call test.login('pg.kit@t.local');
select test.pg_ready('pg_s3');
call test.login('pg.man@t.local');
select test.pg_pay('pg_s3', 5, 'pix');
select test.fails('fechamento rápido com forma não aceita', format($$select public.close_table(%L, 'boleto')$$, test.get('pg_s3')), '22023');
select test.ok('fechamento rápido: paga o saldo (8,20) no dinheiro e fecha; total 13,20 com a taxa',
  public.close_table(test.get('pg_s3')::uuid, 'cash') @> '{"status": "closed", "total": 13.20, "rounds": 1}');
call test.su();
select test.ok('fechamento rápido: 2 receitas (5 + 8,20), nenhuma por rodada',
  test.pg_income('pg_s3') = 13.20 and test.pg_round_income('pg_s3') = 0
  and (select split_kind = 'full' and amount = 8.20 from public.table_payments where session_id = test.get('pg_s3')::uuid and method = 'cash'));

-- 8. Rodada paga fora da comanda ("marcar como pago" no pedido) continua pela regra antiga, sem duplicar ---
call test.login('pg.man@t.local');
select public.save_table_billing_settings(test.get('pg_T')::uuid, false, 10);
insert into test.ctx select 'pg_s4', public.open_tab(test.get('pg_T')::uuid, 10)->>'session_id';
insert into test.ctx values ('pg_r4', test.pg_round('pg_s4', 'pg_chopp', 1)), ('pg_r5', test.pg_round('pg_s4', 'pg_chopp', 1));
call test.login('pg.kit@t.local');
select test.pg_ready('pg_s4');
call test.login('pg.owner@t.local');
select public.set_order_payment(test.get('pg_r4')::uuid, 'paid', 'pix');
select test.ok('rodada paga no pedido conta como pago na conta (saldo 12 de 24)', test.pg_bill('pg_s4') @> '{"total": 24, "paid": 12, "paid_rounds": 12, "balance": 12}');
select test.ok('taxa desligada de novo: volta a valer o padrão da loja', test.pg_bill('pg_s4') @> '{"service_pct": 0}');
select public.close_table(test.get('pg_s4')::uuid, 'debit_card');
call test.su();
select test.ok('sem duplicar: 1 receita da rodada paga antes (regra antiga) + 1 do pagamento do saldo = 24',
  test.pg_round_income('pg_s4') = 1 and test.pg_income('pg_s4') = 12
  and (select sum(f.amount) from public.financial_transactions f where f.tenant_id = test.get('pg_T')::uuid
         and (f.order_id in (test.get('pg_r4')::uuid, test.get('pg_r5')::uuid)
              or f.table_payment_id in (select id from public.table_payments where session_id = test.get('pg_s4')::uuid))) = 24);

-- 9. Delivery e balcão não mudam ------------------------------------------------------------------
call test.login('pg.owner@t.local');
insert into test.ctx values ('pg_balcao', public.create_manual_order(test.get('pg_T')::uuid, 'Balcão', '41970009999', 'pickup', 'cash',
  jsonb_build_array(jsonb_build_object('product_id', test.get('pg_chopp'), 'quantity', 1)))::text);
select public.set_order_payment(test.get('pg_balcao')::uuid, 'paid', 'cash');
call test.su();
select test.ok('balcão pago: 1 receita do pedido, como antes', (select count(*) = 1 and sum(amount) = 12 from public.financial_transactions
  where order_id = test.get('pg_balcao')::uuid and type = 'income' and status = 'confirmed' and table_payment_id is null));
call test.login('pg.owner@t.local');
select public.set_order_payment(test.get('pg_balcao')::uuid, 'refunded');
call test.su();
select test.ok('balcão estornado: receita cancelada, como antes', (select status = 'cancelled' from public.financial_transactions where order_id = test.get('pg_balcao')::uuid));

-- 10. Comanda vazia: cancela como antes -------------------------------------------------------------
call test.login('pg.man@t.local');
insert into test.ctx select 'pg_s5', public.open_tab(test.get('pg_T')::uuid, 11)->>'session_id';
select test.ok('comanda vazia fecha como cancelada, sem financeiro', public.settle_table(test.get('pg_s5')::uuid) @> '{"status": "cancelled", "total": 0}');
insert into test.ctx select 'pg_s6', public.open_tab(test.get('pg_T')::uuid, 12)->>'session_id';
select test.pg_round('pg_s6', 'pg_chopp', 1);
select test.fails('comanda com rodada ainda em preparo não fecha', format($$select public.settle_table(%L)$$, test.get('pg_s6')), '22023');
select test.fails('nem pelo fechamento rápido', format($$select public.close_table(%L, 'pix')$$, test.get('pg_s6')), '22023');
select test.ok('mas aceita pagamento parcial enquanto a cozinha prepara', test.pg_pay('pg_s6', 5, 'pix') @> '{"amount": 5}');

-- 11. Isolamento e plano BASIC ----------------------------------------------------------------------
call test.login('pg.other@t.local');
select test.fails('outra loja não lê a conta', $$select test.pg_bill('pg_s1')$$, 'P0002');
select test.fails('outra loja não paga a conta alheia', $$select test.pg_pay('pg_s2', 1, 'pix')$$, 'P0002');
select test.fails('outra loja não estorna pagamento alheio',
  format($$select public.refund_table_payment(%L, 'invasão')$$, test.get('pg_pay_card')), 'P0002');
select test.ok('outra loja não vê pagamentos alheios (RLS)', (select count(*) from public.table_payments) = 0);
select test.fails('outra loja não configura a taxa alheia', format($$select public.save_table_billing_settings(%L, true, 10)$$, test.get('pg_T')), '42501');
insert into test.ctx select 'pg_u1', public.open_tab(test.get('pg_U')::uuid)->>'session_id';
select public.add_table_round(test.get('pg_u1')::uuid, jsonb_build_array(jsonb_build_object('product_id', test.get('pg_suco'), 'quantity', 1)));
select test.ok('BASIC também tem conta e pagamento', test.pg_pay('pg_u1', 8, 'pix') @> '{"balance": 0}');
call test.anon();
select test.fails('visitante não lê conta (nem pelo atalho de teste)', $$select test.pg_bill('pg_s1')$$, 'P0002');

-- 12. Outras lojas intactas -------------------------------------------------------------------------
call test.su();
select test.ok('outras lojas intactas (pedidos, financeiro, comandas e permissões)', test.pg_fp() = test.get('pg_fp0'));

select count(*) from test.results;
