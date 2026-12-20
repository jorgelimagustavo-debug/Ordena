-- =============================================================================
-- ORDENA Comandas, fase 1 (migration 0042): comandas numeradas, mesas com cliente e responsável,
-- setores, status manual, pedir a conta, histórico e o papel de acesso Garçom.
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
    raise exception 'ABORTADO: 99_comandas.sql só roda no banco local descartável (dados reais detectados)';
  end if;
end $$;

-- 0. Aditiva ------------------------------------------------------------------------------------
select test.ok('mesas que já existiam continuam mesas (kind = table), livres e sem número de comanda',
  not exists (select 1 from public.dining_tables where kind <> 'table' or tab_number is not null or manual_status <> 'available'));
select test.ok('colunas novas da comanda são nulas e sem padrão',
  (select bool_and(is_nullable = 'YES' and column_default is null) from information_schema.columns
    where table_schema = 'public' and table_name = 'table_sessions'
      and column_name in ('customer_name', 'customer_phone', 'customer_id', 'responsible_id', 'notes', 'payment_requested_at', 'payment_requested_by')));
select test.ok('RLS ligada nas tabelas novas',
  (select bool_and(relrowsecurity) from pg_class where oid in ('public.dining_sectors'::regclass, 'public.table_session_events'::regclass)));
select test.ok('nenhuma permissão nova e nenhum recurso novo de plano',
  (select count(*) = 3 from public.permissions where key like 'tables.%')
  and not exists (select 1 from public.feature_catalog where key ilike '%comanda%' or key ilike '%waiter%' or key ilike '%sector%'));
select test.ok('modelo do Garçom: só ver e lançar nas mesas (sem financeiro, clientes, pedidos ou relatórios)',
  (select array_agg(permission_key order by permission_key) from public.role_templates where base_role = 'waiter') = array['tables.create', 'tables.view']);
select test.ok('modelos dos outros papéis não mudaram nas mesas (gerente 3, atendente 2)',
  (select count(*) from public.role_templates where base_role = 'manager' and permission_key like 'tables.%') = 3
  and (select count(*) from public.role_templates where base_role = 'attendant' and permission_key like 'tables.%') = 2);

create function test.cm_board() returns jsonb language sql stable security definer as
  $$ select public.table_board(test.get('cm_T')::uuid) $$;
create function test.cm_item(p_board jsonb, p_label text) returns jsonb language sql immutable as
  $$ select t from jsonb_array_elements(p_board) t where t->>'label' = p_label $$;
create function test.cm_round(p_session text, p_qty int default 1) returns jsonb language sql security definer as
  $$ select public.add_table_round(test.get(p_session)::uuid, jsonb_build_array(jsonb_build_object('product_id', test.get('cm_pr'), 'quantity', p_qty))) $$;
create function test.cm_events(p_session text) returns text[] language sql stable security definer as
  $$ select array_agg(e->>'kind' order by ord) from jsonb_array_elements(public.table_session_detail(test.get(p_session)::uuid)->'events') with ordinality x(e, ord) $$;
create function test.cm_fp() returns text language sql stable security definer as $$
  select md5(coalesce((select string_agg(to_jsonb(o)::text, '' order by o.id) from public.orders o where o.tenant_id not in (test.get('cm_T')::uuid, test.get('cm_U')::uuid)), '')
          || coalesce((select string_agg(to_jsonb(s)::text, '' order by s.id) from public.table_sessions s where s.tenant_id not in (test.get('cm_T')::uuid, test.get('cm_U')::uuid)), '')
          || coalesce((select string_agg(to_jsonb(d)::text, '' order by d.id) from public.dining_tables d where d.tenant_id not in (test.get('cm_T')::uuid, test.get('cm_U')::uuid)), '')
          || coalesce((select string_agg(to_jsonb(c)::text, '' order by c.id) from public.customers c where c.tenant_id not in (test.get('cm_T')::uuid, test.get('cm_U')::uuid)), '')
          || coalesce((select string_agg(rp.role_id::text || rp.permission_key, '' order by rp.role_id, rp.permission_key) from public.role_permissions rp
                        where rp.tenant_id not in (test.get('cm_T')::uuid, test.get('cm_U')::uuid)), '')) $$;
grant execute on all functions in schema test to anon, authenticated;

-- Cenário: loja PRO (dono, gerente, atendente, garçom, cozinha) e loja BASIC de outra pessoa.
insert into auth.users(email) values ('cm.owner@t.local'), ('cm.man@t.local'), ('cm.att@t.local'), ('cm.wai@t.local'),
  ('cm.wai2@t.local'), ('cm.kit@t.local'), ('cm.other@t.local');
call test.login('cm.owner@t.local');
insert into test.ctx values ('cm_T', public.create_tenant('Bar Comandas', 'bar-comandas-cm', '41999995001', 'pro', 'restaurante')::text);
insert into test.ctx values ('cm_m_man', public.add_member(test.get('cm_T')::uuid, 'cm.man@t.local',
  (select id from public.roles where tenant_id = test.get('cm_T')::uuid and key = 'manager'), 'Gerente Gil')::text);
insert into test.ctx values ('cm_m_att', public.add_member(test.get('cm_T')::uuid, 'cm.att@t.local',
  (select id from public.roles where tenant_id = test.get('cm_T')::uuid and key = 'attendant'), 'Atendente Ana')::text);
insert into test.ctx values ('cm_m_wai', public.add_member(test.get('cm_T')::uuid, 'cm.wai@t.local',
  (select id from public.roles where tenant_id = test.get('cm_T')::uuid and key = 'waiter'), 'Garçom Gui')::text);
insert into test.ctx values ('cm_m_wai2', public.add_member(test.get('cm_T')::uuid, 'cm.wai2@t.local',
  (select id from public.roles where tenant_id = test.get('cm_T')::uuid and key = 'waiter'), 'Garçonete Bia')::text);
insert into test.ctx values ('cm_m_kit', public.add_member(test.get('cm_T')::uuid, 'cm.kit@t.local',
  (select id from public.roles where tenant_id = test.get('cm_T')::uuid and key = 'kitchen'), 'Cozinha Cida')::text);
call test.login('cm.other@t.local');
insert into test.ctx values ('cm_U', public.create_tenant('Outro Bar', 'outro-bar-cm', '41999995002', 'basic', 'restaurante')::text);
call test.su();
update public.tenant_settings set min_order_value = 0, payment_methods = array['pix', 'cash', 'card']
 where tenant_id in (test.get('cm_T')::uuid, test.get('cm_U')::uuid);
insert into public.products(tenant_id, name, price) values (test.get('cm_T')::uuid, 'Chopp Comanda', 12);
insert into test.ctx select 'cm_pr', id::text from public.products where tenant_id = test.get('cm_T')::uuid;
insert into public.customers(tenant_id, name, phone) values (test.get('cm_T')::uuid, 'Cliente Cadastrada', '5541988887777');
insert into test.ctx select 'cm_cust', id::text from public.customers where tenant_id = test.get('cm_T')::uuid;
insert into public.dining_tables(tenant_id, label, sort_order) values (test.get('cm_T')::uuid, 'Mesa 1', 1), (test.get('cm_T')::uuid, 'Mesa 2', 2),
  (test.get('cm_T')::uuid, 'Mesa 3', 3);
insert into test.ctx select 'cm_'||replace(lower(label), ' ', ''), id::text from public.dining_tables where tenant_id = test.get('cm_T')::uuid;
insert into public.dining_tables(tenant_id, label) values (test.get('cm_U')::uuid, 'Mesa 1');
insert into test.ctx select 'cm_m_U', id::text from public.tenant_users where tenant_id = test.get('cm_U')::uuid;
insert into test.ctx values ('cm_fp0', test.cm_fp());

-- 1. Papel Garçom na loja nova --------------------------------------------------------------------
select test.ok('loja nova nasce com o papel Garçom (sistema) e só ver/lançar nas mesas',
  (select count(*) = 1 and bool_and(is_system and name = 'Garçom') from public.roles where tenant_id = test.get('cm_T')::uuid and base_role = 'waiter')
  and (select array_agg(rp.permission_key order by rp.permission_key) from public.role_permissions rp join public.roles r on r.id = rp.role_id
        where r.tenant_id = test.get('cm_T')::uuid and r.key = 'waiter') = array['tables.create', 'tables.view']);
call test.login('cm.wai@t.local');
select test.fails('garçom não lê o financeiro', format($$select public.payables_overview(%L)$$, test.get('cm_T')), '42501');
select test.ok('garçom não lista clientes (RLS)', (select count(*) from public.customers) = 0);

-- 2. Comanda numerada ------------------------------------------------------------------------------
select test.ok('garçom abre a comanda automática: nº 1, "Comanda 01"',
  (select r->>'label' = 'Comanda 01' and (r->>'tab_number')::int = 1
     from (select public.open_tab(test.get('cm_T')::uuid, null, '  João   Silva ', null, 2) r) x));
insert into test.ctx select 'cm_t1s', id::text from public.table_sessions where tenant_id = test.get('cm_T')::uuid and customer_name = 'João Silva';
select test.ok('próxima automática: nº 2', (public.open_tab(test.get('cm_T')::uuid)->>'tab_number')::int = 2);
insert into test.ctx select 'cm_t2s', s.id::text from public.table_sessions s join public.dining_tables d on d.id = s.table_id
  where d.tenant_id = test.get('cm_T')::uuid and d.tab_number = 2;
select test.fails('comanda 1 já aberta: recusada, sem duplicar', format($$select public.open_tab(%L, 1)$$, test.get('cm_T')), '23505');
select test.ok('número escolhido: comanda 15', (public.open_tab(test.get('cm_T')::uuid, 15, 'Mesa do fundo')->>'label') = 'Comanda 15');
insert into test.ctx select 'cm_t15s', s.id::text from public.table_sessions s join public.dining_tables d on d.id = s.table_id
  where d.tenant_id = test.get('cm_T')::uuid and d.tab_number = 15;
select test.fails('número fora do limite', format($$select public.open_tab(%L, 10000)$$, test.get('cm_T')), '22023');
select test.fails('número zero', format($$select public.open_tab(%L, 0)$$, test.get('cm_T')), '22023');
select test.fails('pessoas fora do limite', format($$select public.open_tab(%L, null, null, null, 100)$$, test.get('cm_T')), '22023');
select test.fails('telefone inválido', format($$select public.open_tab(%L, 30, 'Ana', '1234')$$, test.get('cm_T')), '22023');
select test.ok('telefone inválido não deixou a comanda 30 criada', not exists (select 1 from public.dining_tables where tab_number = 30));
select test.ok('responsável padrão: quem abriu',
  (select responsible_id = test.get('cm_m_wai')::uuid and opened_by = test.uid('cm.wai@t.local') from public.table_sessions where id = test.get('cm_t1s')::uuid));
select test.fails('garçom não escolhe outro responsável', format($$select public.open_tab(%L, 20, null, null, null, %L)$$, test.get('cm_T'), test.get('cm_m_wai2')), '42501');
select test.fails('responsável de fora da equipe', format($$select public.open_tab(%L, 21, null, null, null, gen_random_uuid())$$, test.get('cm_T')), '22023');
select test.ok('quadro mostra as 3 comandas abertas com cliente e responsável',
  (select (c->'session'->>'customer_name') = 'João Silva' and (c->'session'->>'responsible_name') = 'Garçom Gui' and c->>'kind' = 'tab'
     from (select test.cm_item(test.cm_board(), 'Comanda 01') c) x)
  and (select count(*) = 3 from jsonb_array_elements(test.cm_board()) b where b->>'kind' = 'tab'));
select test.ok('quadro: mesas primeiro, depois as comandas', test.cm_board()->0->>'kind' = 'table');

-- 3. Cliente do CRM: liga pelo telefone, nunca cria cadastro -----------------------------------------
call test.login('cm.att@t.local');
select public.open_tab(test.get('cm_T')::uuid, 40, 'Cliente Cadastrada', '(41) 98888-7777');
select public.open_tab(test.get('cm_T')::uuid, 41, 'Pessoa Nova', '41 97777-0000');
call test.su();
select test.ok('telefone de cliente já cadastrado liga ao cadastro; telefone novo não cria cliente',
  (select customer_id = test.get('cm_cust')::uuid and customer_phone = '5541988887777' from public.table_sessions s join public.dining_tables d on d.id = s.table_id where d.tab_number = 40 and d.tenant_id = test.get('cm_T')::uuid)
  and (select customer_id is null and customer_phone = '5541977770000' from public.table_sessions s join public.dining_tables d on d.id = s.table_id where d.tab_number = 41 and d.tenant_id = test.get('cm_T')::uuid)
  and (select count(*) = 1 from public.customers where tenant_id = test.get('cm_T')::uuid));
insert into test.ctx select 'cm_t40s', s.id::text from public.table_sessions s join public.dining_tables d on d.id = s.table_id
  where d.tenant_id = test.get('cm_T')::uuid and d.tab_number = 40;
call test.login('cm.att@t.local');
select test.ok('atendente (vê clientes) enxerga o telefone na comanda',
  public.table_session_detail(test.get('cm_t40s')::uuid) @> '{"customer_phone": "5541988887777", "customer_linked": true}');
call test.login('cm.wai@t.local');
select test.ok('garçom (sem clientes) não recebe o telefone, só o nome',
  public.table_session_detail(test.get('cm_t40s')::uuid) @> '{"customer_phone": null, "customer_name": "Cliente Cadastrada"}');
select test.ok('quadro nunca leva telefone', test.cm_board()::text not like '%41988887777%' and test.cm_board()::text not like '%phone%');

-- 4. Mesa com cliente, responsável e status ------------------------------------------------------------
call test.login('cm.man@t.local');
select test.ok('gerente reserva a Mesa 2', public.set_table_status(test.get('cm_mesa2')::uuid, 'reserved') @> '{"manual_status": "reserved"}');
select test.ok('quadro mostra a Mesa 2 reservada', test.cm_item(test.cm_board(), 'Mesa 2')->>'manual_status' = 'reserved');
select test.ok('gerente abre a Mesa 2 para outro responsável (garçonete), com cliente e observação',
  (public.open_service(test.get('cm_T')::uuid, test.get('cm_mesa2')::uuid, 4, 'Família Souza', null, test.get('cm_m_wai2')::uuid, 'Aniversário')->>'label') = 'Mesa 2');
insert into test.ctx select 'cm_m2s', id::text from public.table_sessions where table_id = test.get('cm_mesa2')::uuid and status = 'open';
select test.ok('abrir a mesa reservada a deixa livre de reserva e com o responsável escolhido',
  (select manual_status = 'available' from public.dining_tables where id = test.get('cm_mesa2')::uuid)
  and (select responsible_id = test.get('cm_m_wai2')::uuid and guests = 4 and notes = 'Aniversário' from public.table_sessions where id = test.get('cm_m2s')::uuid));
select test.fails('mesa já aberta: open_service recusa (sem duplicar)', format($$select public.open_service(%L, %L)$$, test.get('cm_T'), test.get('cm_mesa2')), '23505');
select test.ok('open_table antigo continua devolvendo a comanda aberta',
  public.open_table(test.get('cm_T')::uuid, test.get('cm_mesa2')::uuid) @> jsonb_build_object('session_id', test.get('cm_m2s'), 'already_open', true));
select test.fails('open_service não abre cartão de comanda', format($$select public.open_service(%L, (select id from public.dining_tables where tab_number = 15 and tenant_id = %L))$$,
  test.get('cm_T'), test.get('cm_T')), '22023');
call test.login('cm.wai@t.local');
select test.ok('garçom marca a Mesa 3 aguardando limpeza', public.set_table_status(test.get('cm_mesa3')::uuid, 'cleaning') @> '{"manual_status": "cleaning"}');
select test.fails('mesa ocupada não vira reservada', format($$select public.set_table_status(%L, 'reserved')$$, test.get('cm_mesa2')), '22023');
select test.fails('status inválido', format($$select public.set_table_status(%L, 'quebrada')$$, test.get('cm_mesa3')), '22023');
select test.fails('comanda numerada não tem status de mesa', format($$select public.set_table_status((select id from public.dining_tables where tab_number = 1 and tenant_id = %L), 'cleaning')$$,
  test.get('cm_T')), '22023');
call test.login('cm.kit@t.local');
select test.fails('cozinha não mexe no status das mesas', format($$select public.set_table_status(%L, 'available')$$, test.get('cm_mesa3')), '42501');
select test.fails('cozinha não abre comanda', format($$select public.open_tab(%L)$$, test.get('cm_T')), '42501');

-- 5. Rodadas, servir e pedir a conta ---------------------------------------------------------------------
call test.login('cm.wai@t.local');
select test.fails('pedir a conta sem pedidos', format($$select public.request_bill(%L)$$, test.get('cm_t1s')), '22023');
insert into test.ctx select 'cm_r1', test.cm_round('cm_t1s', 2)->>'order_id';
insert into test.ctx select 'cm_r2', test.cm_round('cm_t1s', 1)->>'order_id';
select test.ok('garçom lança rodadas na comanda (servidor calcula 24 + 12)',
  (public.table_session_detail(test.get('cm_t1s')::uuid)->>'total')::numeric = 36);
call test.login('cm.kit@t.local');
select test.ok('cozinha vê a rodada com o rótulo da comanda',
  exists (select 1 from jsonb_array_elements(public.kitchen_queue(test.get('cm_T')::uuid)) k where k->>'id' = test.get('cm_r1') and k->>'table_label' = 'Comanda 01'));
select public.update_order_status(test.get('cm_r1')::uuid, 'preparing');
select public.update_order_status(test.get('cm_r1')::uuid, 'ready');
call test.login('cm.wai@t.local');
select test.fails('não serve rodada que não está pronta', format($$select public.serve_table_round(%L)$$, test.get('cm_r2')), '22023');
select test.ok('garçom marca a rodada pronta como servida', public.serve_table_round(test.get('cm_r1')::uuid) @> '{"status": "delivered"}');
select test.fails('pedido comum (sem comanda) não é servido por aqui', format($$select public.serve_table_round(%L)$$, gen_random_uuid()), 'P0002');
select test.ok('garçom pede a conta', public.request_bill(test.get('cm_t1s')::uuid) @> '{"bill_requested": true}');
select test.ok('quadro mostra "aguardando pagamento"', test.cm_item(test.cm_board(), 'Comanda 01')->'session'->>'payment_requested_at' is not null);
call test.su();
insert into test.ctx select 'cm_req_at', payment_requested_at::text from public.table_sessions where id = test.get('cm_t1s')::uuid;
call test.login('cm.wai@t.local');
select public.request_bill(test.get('cm_t1s')::uuid);
select test.ok('pedir de novo não muda o horário',
  (select payment_requested_at = test.get('cm_req_at')::timestamptz from public.table_sessions where id = test.get('cm_t1s')::uuid));
select test.ok('desfazer o pedido de conta', public.request_bill(test.get('cm_t1s')::uuid, true) @> '{"bill_requested": false}');
select test.ok('pedido de conta desfeito some do quadro', test.cm_item(test.cm_board(), 'Comanda 01')->'session'->>'payment_requested_at' is null);
select public.request_bill(test.get('cm_t1s')::uuid);

-- 6. Garçom não fecha, não transfere e não troca o responsável ---------------------------------------
select test.fails('garçom não fecha a conta', format($$select public.close_table(%L, 'pix')$$, test.get('cm_t1s')), '42501');
select test.fails('garçom não transfere', format($$select public.transfer_table(%L, %L)$$, test.get('cm_t1s'), test.get('cm_mesa1')), '42501');
select test.fails('garçom não troca o responsável', format($$select public.set_session_responsible(%L, %L)$$, test.get('cm_t1s'), test.get('cm_m_wai2')), '42501');
select test.fails('garçom não apaga mesa', format($$select public.delete_dining_table(%L)$$, test.get('cm_mesa3')), '42501');
select test.fails('garçom não cadastra mesa (RLS)', format($$insert into public.dining_tables(tenant_id, label) values (%L, 'Mesa 99')$$, test.get('cm_T')), '42501');
select test.fails('garçom não cadastra setor (RLS)', format($$insert into public.dining_sectors(tenant_id, name) values (%L, 'Varanda')$$, test.get('cm_T')), '42501');
select public.update_session_info(test.get('cm_t1s')::uuid, 3, 'João S.', '');
select test.ok('garçom corrige os dados da comanda (pessoas e nome; telefone vazio apaga)',
  (select guests = 3 and customer_name = 'João S.' and customer_phone is null from public.table_sessions where id = test.get('cm_t1s')::uuid));
select test.fails('dados: telefone inválido', format($$select public.update_session_info(%L, null, null, '99')$$, test.get('cm_t1s')), '22023');

-- 7. Gerente: responsável, transferência e fechamento; o número da comanda é reaproveitado ----------------
call test.login('cm.man@t.local');
select test.ok('gerente troca o responsável', public.set_session_responsible(test.get('cm_t1s')::uuid, test.get('cm_m_wai2')::uuid) @> jsonb_build_object('responsible_id', test.get('cm_m_wai2')));
select test.fails('responsável de outra loja', format($$select public.set_session_responsible(%L, %L)$$, test.get('cm_t1s'), test.get('cm_m_U')), '22023');
call test.login('cm.kit@t.local');
select public.update_order_status(test.get('cm_r2')::uuid, 'preparing');
select public.update_order_status(test.get('cm_r2')::uuid, 'ready');
call test.login('cm.man@t.local');
select test.ok('gerente fecha a comanda: total 36 em 2 rodadas', public.close_table(test.get('cm_t1s')::uuid, 'card') @> '{"status": "closed", "total": 36, "rounds": 2}');
call test.su();
-- fase 2 (0044): o fechamento registra UM pagamento do saldo e UMA receita ligada a ele; as rodadas não geram outra
select test.ok('financeiro: uma única receita (36) ligada ao pagamento da comanda, nenhuma por rodada (sem duplicar)',
  (select count(*) = 1 and sum(ft.amount) = 36 from public.financial_transactions ft join public.table_payments p on p.id = ft.table_payment_id
    where p.session_id = test.get('cm_t1s')::uuid and ft.type = 'income' and ft.status = 'confirmed')
  and not exists (select 1 from public.financial_transactions ft join public.orders o on o.id = ft.order_id
    where o.table_session_id = test.get('cm_t1s')::uuid)
  and (select bool_and(payment_status = 'paid') from public.orders where table_session_id = test.get('cm_t1s')::uuid and status <> 'cancelled'));
call test.login('cm.wai@t.local');
select test.ok('linha do tempo completa da comanda, em ordem',
  -- fase 4 (0046): "Marcar como servida" (entregue ao cliente) também entra na linha do tempo
  test.cm_events('cm_t1s') = array['opened', 'round_added', 'round_added', 'round_served', 'bill_requested', 'bill_request_cancelled', 'bill_requested',
                                    'info_updated', 'responsible_changed', 'payment_added', 'closed']);
select test.ok('evento traz quem fez (nome da equipe) e nunca telefone',
  (select e->>'by' = 'Garçom Gui' from jsonb_array_elements(public.table_session_detail(test.get('cm_t1s')::uuid)->'events') e where e->>'kind' = 'opened')
  and not exists (select 1 from public.table_session_events where data::text like '%41988887777%' or data::text like '%41977770000%'));
select test.fails('comanda fechada não recebe rodada', $$select test.cm_round('cm_t1s')$$, '22023');
select test.fails('comanda fechada não pede conta', format($$select public.request_bill(%L)$$, test.get('cm_t1s')), '22023');
select test.fails('comanda fechada não muda dados', format($$select public.update_session_info(%L, 2)$$, test.get('cm_t1s')), '22023');
select test.ok('cartão 1 liberado: a próxima automática reaproveita o nº 1, em nova sessão',
  (select (r->>'tab_number')::int = 1 and r->>'session_id' <> test.get('cm_t1s') from (select public.open_tab(test.get('cm_T')::uuid) r) x));
select test.ok('a sessão antiga continua no histórico do mesmo cartão',
  (select count(*) = 2 from public.table_sessions s join public.dining_tables d on d.id = s.table_id where d.tenant_id = test.get('cm_T')::uuid and d.tab_number = 1));
call test.login('cm.man@t.local');
select test.ok('comanda vazia fechada vira cancelada', public.close_table(test.get('cm_t2s')::uuid) @> '{"status": "cancelled"}');
select test.ok('cancelada registra o evento', test.cm_events('cm_t2s') = array['opened', 'cancelled']);
select public.transfer_table(test.get('cm_t15s')::uuid, test.get('cm_mesa1')::uuid);
select test.ok('transferir a comanda 15 para a Mesa 1 registra a troca',
  test.cm_events('cm_t15s') = array['opened', 'transferred']
  and (select e->'data' = '{"from": "Comanda 15", "to": "Mesa 1"}' from jsonb_array_elements(public.table_session_detail(test.get('cm_t15s')::uuid)->'events') e where e->>'kind' = 'transferred'));

-- 8. Cadastro: setores, tipo imutável, apagar só sem histórico ----------------------------------------------
insert into public.dining_sectors(tenant_id, name) values (test.get('cm_T')::uuid, 'Varanda');
insert into test.ctx select 'cm_sec', id::text from public.dining_sectors where tenant_id = test.get('cm_T')::uuid;
select test.fails('setor repetido', format($$insert into public.dining_sectors(tenant_id, name) values (%L, ' varanda ')$$, test.get('cm_T')), '23505');
update public.dining_tables set sector_id = test.get('cm_sec')::uuid, capacity = 6, name = 'Perto da janela' where id = test.get('cm_mesa3')::uuid;
select test.ok('quadro mostra setor, capacidade e nome da mesa',
  test.cm_item(test.cm_board(), 'Mesa 3') @> '{"sector_name": "Varanda", "capacity": 6, "name": "Perto da janela", "manual_status": "cleaning"}');
call test.su();
insert into public.dining_sectors(tenant_id, name) values (test.get('cm_U')::uuid, 'Salão do outro');
insert into test.ctx select 'cm_secU', id::text from public.dining_sectors where tenant_id = test.get('cm_U')::uuid;
call test.login('cm.man@t.local');
select test.fails('setor de outra loja não entra na mesa', format($$update public.dining_tables set sector_id = %L where id = %L$$,
  test.get('cm_secU'), test.get('cm_mesa1')), '23503');
select test.fails('tipo da mesa não muda', format($$update public.dining_tables set kind = 'tab', tab_number = 77 where id = %L$$, test.get('cm_mesa3')), '22023');
select test.fails('número da comanda não muda', format($$update public.dining_tables set tab_number = 78 where tenant_id = %L and tab_number = 15$$, test.get('cm_T')), '22023');
delete from public.dining_sectors where id = test.get('cm_sec')::uuid;
select test.ok('apagar o setor solta as mesas (sem apagar a mesa)', (select sector_id is null from public.dining_tables where id = test.get('cm_mesa3')::uuid));
select public.delete_dining_table(test.get('cm_mesa3')::uuid);
select test.ok('apagar mesa sem histórico', not exists (select 1 from public.dining_tables where id = test.get('cm_mesa3')::uuid));
select test.fails('mesa com histórico não é apagada', format($$select public.delete_dining_table(%L)$$, test.get('cm_mesa2')), '22023');
select test.fails('sem DELETE direto em mesas', format($$delete from public.dining_tables where id = %L$$, test.get('cm_mesa1')), '42501');

-- 9. Histórico com filtros ------------------------------------------------------------------------------------------
call test.login('cm.wai@t.local');
select test.ok('histórico traz todas as sessões da loja (7)', jsonb_array_length(public.service_history(test.get('cm_T')::uuid)) = 7);
select test.ok('filtro: encerradas', (select count(*) = 1 and bool_and(h->>'label' = 'Comanda 01' and (h->>'total')::numeric = 36 and h->>'payment_method' = 'card')
  from jsonb_array_elements(public.service_history(test.get('cm_T')::uuid, null, null, null, 'closed')) h));
select test.ok('filtro: canceladas', jsonb_array_length(public.service_history(test.get('cm_T')::uuid, null, null, null, 'cancelled')) = 1);
select test.ok('filtro: só mesas (a comanda 15 foi para a Mesa 1)', (select count(*) = 2 and bool_and(h->>'kind' = 'table')
  from jsonb_array_elements(public.service_history(test.get('cm_T')::uuid, null, null, 'table')) h));
select test.ok('busca por cliente', (select count(*) = 1 and bool_and(h->>'customer_name' = 'Família Souza')
  from jsonb_array_elements(public.service_history(test.get('cm_T')::uuid, null, null, null, null, null, 'souza')) h));
select test.ok('busca pelo número da comanda', jsonb_array_length(public.service_history(test.get('cm_T')::uuid, null, null, null, null, null, '40')) = 1);
select test.ok('filtro: responsável', jsonb_array_length(public.service_history(test.get('cm_T')::uuid, null, null, null, null, test.get('cm_m_wai2')::uuid)) = 2);
select test.ok('filtro: período de hoje no fuso da loja inclui tudo; ontem não traz nada',
  jsonb_array_length(public.service_history(test.get('cm_T')::uuid, (now() at time zone 'America/Sao_Paulo')::date, (now() at time zone 'America/Sao_Paulo')::date)) = 7
  and public.service_history(test.get('cm_T')::uuid, (now() at time zone 'America/Sao_Paulo')::date - 1, (now() at time zone 'America/Sao_Paulo')::date - 1) = '[]');
select test.ok('histórico nunca leva telefone', public.service_history(test.get('cm_T')::uuid)::text not like '%41988887777%'
  and public.service_history(test.get('cm_T')::uuid)::text not like '%41977770000%');
select test.fails('período invertido', format($$select public.service_history(%L, current_date, current_date - 1)$$, test.get('cm_T')), '22023');
select test.fails('tipo inválido', format($$select public.service_history(%L, null, null, 'x')$$, test.get('cm_T')), '22023');
select test.ok('equipe para responsável: sem cozinha, com o próprio usuário primeiro',
  (select s->0->>'name' = 'Garçom Gui' and (s->0->>'me')::boolean
          and not exists (select 1 from jsonb_array_elements(s) x where x->>'base_role' in ('kitchen', 'courier')) and s::text not like '%@%'
     from (select public.service_staff(test.get('cm_T')::uuid) s) y));

-- 10. Isolamento entre lojas ----------------------------------------------------------------------------------------
call test.login('cm.other@t.local');
select test.ok('outra loja não vê comandas, eventos, setores nem mesas alheias',
  (select count(*) from public.table_sessions) = 0 and (select count(*) from public.table_session_events) = 0
  and not exists (select 1 from public.dining_sectors where tenant_id = test.get('cm_T')::uuid)
  and not exists (select 1 from public.dining_tables where tenant_id = test.get('cm_T')::uuid));
select test.fails('outra loja não abre comanda alheia', format($$select public.open_tab(%L)$$, test.get('cm_T')), '42501');
select test.fails('outra loja não lê o quadro alheio', format($$select public.table_board(%L)$$, test.get('cm_T')), '42501');
select test.fails('outra loja não lê o histórico alheio', format($$select public.service_history(%L)$$, test.get('cm_T')), '42501');
select test.fails('outra loja não lê a equipe alheia', format($$select public.service_staff(%L)$$, test.get('cm_T')), '42501');
select test.fails('outra loja não abre a comanda alheia', format($$select public.table_session_detail(%L)$$, test.get('cm_t40s')), 'P0002');
select test.fails('outra loja não pede conta alheia', format($$select public.request_bill(%L)$$, test.get('cm_t40s')), 'P0002');
select test.fails('outra loja não muda status de mesa alheia', format($$select public.set_table_status(%L, 'reserved')$$, test.get('cm_mesa1')), 'P0002');
select test.fails('outra loja não apaga mesa alheia', format($$select public.delete_dining_table(%L)$$, test.get('cm_mesa1')), 'P0002');
select test.ok('BASIC também tem comandas (order_management em todos os planos)', (public.open_tab(test.get('cm_U')::uuid)->>'label') = 'Comanda 01');
call test.anon();
select test.fails('visitante não abre comanda', format($$select public.open_tab(%L)$$, test.get('cm_T')), '42501');
select test.fails('visitante não lê o histórico', format($$select public.service_history(%L)$$, test.get('cm_T')), '42501');
call test.su();
select test.ok('outras lojas intactas (pedidos, comandas, mesas, clientes e permissões)', test.cm_fp() = test.get('cm_fp0'));

select count(*) from test.results;
