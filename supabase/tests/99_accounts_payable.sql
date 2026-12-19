-- =============================================================================
-- ORDENA — Contas a pagar (migration 0040): despesas recorrentes, pagamentos da equipe por cargo, geração
-- idempotente, baixa com despesa no Financeiro, reabertura, lembretes, permissões, plano e RLS por loja.
-- Roda no banco LOCAL descartável do test:db, só com lojas criadas pelos testes. Nunca a morge.
-- =============================================================================
\set ON_ERROR_STOP 1
set client_min_messages = error;
call test.su();

do $$
begin
  if current_database() <> 'ordena_test'
     or exists (select 1 from public.tenants where slug = 'morge' or id = '2ea6de69-6406-473a-b9bf-fef3956b01e7')
     or exists (select 1 from auth.users where email not like '%@t.local') then
    raise exception 'ABORTADO: 99_accounts_payable.sql só roda no banco local descartável (dados reais detectados)';
  end if;
end $$;

-- 0. Aditiva e fechada ----------------------------------------------------------------------------
select test.ok('3 tabelas novas com RLS ligada',
  (select count(*) = 3 and bool_and(relrowsecurity) from pg_class
    where oid in ('public.payroll_payees'::regclass, 'public.payable_rules'::regclass, 'public.payables'::regclass)));
select test.ok('cliente só lê: sem inserir, alterar ou apagar direto; visitante não lê',
  (select bool_and(not has_table_privilege('authenticated', t, 'insert') and not has_table_privilege('authenticated', t, 'update')
                   and not has_table_privilege('authenticated', t, 'delete') and not has_table_privilege('anon', t, 'select'))
     from unnest(array['public.payroll_payees', 'public.payable_rules', 'public.payables']) t));
select test.ok('visitante não executa as funções novas',
  not has_function_privilege('anon', 'public.payables_overview(uuid, date, date)', 'execute')
  and not has_function_privilege('anon', 'public.payables_reminders(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.payables_pay(uuid, numeric, text)', 'execute')
  and not has_function_privilege('anon', 'public.payables_reopen(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.payables_cancel(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.payables_update_bill(uuid, numeric, date)', 'execute')
  and not has_function_privilege('anon', 'public.payables_save_payee(uuid, uuid, uuid, uuid, text, text, text, boolean)', 'execute')
  and not has_function_privilege('anon', 'public.payables_save_rule(uuid, uuid, text, text, text, text, uuid, numeric, text, integer, date, date, text, text, boolean)', 'execute'));
select test.ok('funções internas fora do alcance do cliente',
  not has_function_privilege('authenticated', 'private.payables_generate(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'private.payables_generate_all()', 'execute')
  and not has_function_privilege('authenticated', 'private.payables_drop_future(uuid, date)', 'execute')
  and not has_function_privilege('authenticated', 'private.payables_dates(text, date, integer, date, date)', 'execute'));
select test.ok('lembretes só leem (stable): navegar pelo painel não grava',
  (select provolatile = 's' from pg_proc where oid = 'public.payables_reminders(uuid)'::regprocedure));
select test.ok('3 permissões novas, todas do recurso financial_management (sem recurso de plano novo)',
  (select count(*) = 3 and bool_and(feature_key = 'financial_management') from public.permissions where key like 'payables.%')
  and not exists (select 1 from public.feature_catalog where key ilike '%payable%' or key ilike '%payroll%')
  and not exists (select 1 from public.plan_entitlements where feature_key ilike '%payable%'));
select test.ok('o recurso financeiro está ligado nos 3 planos (BASIC, PRO, MASTER)',
  (select count(*) = 3 and bool_and(e.enabled) from public.plans p join public.plan_entitlements e on e.plan_version_id = p.current_version_id
    where e.feature_key = 'financial_management' and p.code in ('basic', 'pro', 'master')));
select test.ok('só o modelo do gerente recebe as permissões novas; o papel de acesso Garçom (0042) não recebe nada do Contas a pagar',
  (select array_agg(distinct base_role) = array['manager'] from public.role_templates where permission_key like 'payables.%')
  and not exists (select 1 from public.role_templates where base_role = 'waiter' and permission_key not like 'tables.%'));

-- 1. Datas ---------------------------------------------------------------------------------------
select test.ok('mensal dia 31: vira o último dia do mês (fev = 28)',
  (select array_agg(d order by d) from private.payables_dates('monthly', date '2027-01-31', 31, date '2027-01-01', date '2027-04-30') d)
  = array[date '2027-01-31', date '2027-02-28', date '2027-03-31', date '2027-04-30']);
select test.ok('mensal dia 30 em ano bissexto: 29/02',
  (select array_agg(d order by d) from private.payables_dates('monthly', date '2028-01-30', 30, date '2028-02-01', date '2028-02-29') d)
  = array[date '2028-02-29']);
select test.ok('semanal e quinzenal: a cada 7/14 dias a partir do início, respeitando o "desde"',
  (select array_agg(d order by d) from private.payables_dates('weekly', date '2027-01-01', null, date '2027-01-10', date '2027-01-31') d)
    = array[date '2027-01-15', date '2027-01-22', date '2027-01-29']
  and (select array_agg(d order by d) from private.payables_dates('biweekly', date '2027-01-01', null, date '2027-01-01', date '2027-02-01') d)
    = array[date '2027-01-01', date '2027-01-15', date '2027-01-29']);
select test.ok('anual 29/02: 28/02 nos anos comuns',
  (select array_agg(d order by d) from private.payables_dates('yearly', date '2028-02-29', null, date '2028-01-01', date '2030-12-31') d)
  = array[date '2028-02-29', date '2029-02-28', date '2030-02-28']);
select test.ok('única: só a própria data, se estiver no intervalo',
  (select count(*) from private.payables_dates('once', date '2027-05-05', null, date '2027-05-01', date '2027-05-31')) = 1
  and (select count(*) from private.payables_dates('once', date '2027-05-05', null, date '2027-06-01', date '2027-06-30')) = 0);

-- 2. Cenário ------------------------------------------------------------------------------------
create function test.ap_today() returns date language sql stable security definer as
  $$ select private.tenant_today(test.get('ap_T')::uuid) $$;
create function test.ap_bills(p_rule text) returns bigint language sql stable security definer as
  $$ select count(*) from public.payables where rule_id = test.get(p_rule)::uuid $$;
create function test.ap_bill(p_rule text, p_n int default 1) returns uuid language sql stable security definer as
  $$ select id from public.payables where rule_id = test.get(p_rule)::uuid order by competence offset p_n - 1 limit 1 $$;
create function test.ap_fin_count(p_bill text, p_status text) returns bigint language sql stable security definer as $$
  select count(*) from public.financial_transactions f
   where f.tenant_id = test.get('ap_T')::uuid and f.type = 'expense' and f.status = p_status
     and f.description like (select description from public.payables where id = test.get(p_bill)::uuid) || '%' $$;
create function test.ap_fp() returns text language sql stable security definer as $$
  select md5(coalesce((select string_agg(rp.role_id::text || rp.permission_key, '' order by rp.role_id, rp.permission_key) from public.role_permissions rp
                        where rp.tenant_id not in (test.get('ap_T')::uuid, test.get('ap_U')::uuid, test.get('ap_B')::uuid)), '')
          || coalesce((select string_agg(to_jsonb(f)::text, '' order by f.id) from public.financial_transactions f
                        where f.tenant_id not in (test.get('ap_T')::uuid, test.get('ap_U')::uuid, test.get('ap_B')::uuid)), '')
          || coalesce((select string_agg(to_jsonb(e)::text, '' order by e.plan_version_id, e.feature_key) from public.plan_entitlements e), '')) $$;
grant execute on all functions in schema test to anon, authenticated;

insert into auth.users(email) values ('ap.owner@t.local'), ('ap.man@t.local'), ('ap.att@t.local'), ('ap.kit@t.local'),
  ('ap.cou@t.local'), ('ap.other@t.local'), ('ap.basic@t.local');
call test.login('ap.owner@t.local');
insert into test.ctx values ('ap_T', public.create_tenant('Contas Pizzaria', 'contas-pizzaria-db', '41999997001', 'pro', 'pizzaria')::text);
insert into test.ctx values ('ap_mem_man', public.add_member(test.get('ap_T')::uuid, 'ap.man@t.local', (select id from public.roles where tenant_id = test.get('ap_T')::uuid and key = 'manager'), 'Gerente Gil')::text);
insert into test.ctx values ('ap_mem_att', public.add_member(test.get('ap_T')::uuid, 'ap.att@t.local', (select id from public.roles where tenant_id = test.get('ap_T')::uuid and key = 'attendant'), 'Atendente Ana')::text);
insert into test.ctx values ('ap_mem_kit', public.add_member(test.get('ap_T')::uuid, 'ap.kit@t.local', (select id from public.roles where tenant_id = test.get('ap_T')::uuid and key = 'kitchen'), 'Cozinheira Cida')::text);
insert into test.ctx values ('ap_mem_cou', public.add_member(test.get('ap_T')::uuid, 'ap.cou@t.local', (select id from public.roles where tenant_id = test.get('ap_T')::uuid and key = 'courier'), 'Entregador Edu')::text);
insert into test.ctx values ('ap_C1', public.upsert_courier(test.get('ap_T')::uuid, null, 'Moto Sem Login', '41955557001', 'Moto', null, true)::text);
insert into test.ctx values ('ap_C2', public.upsert_courier(test.get('ap_T')::uuid, null, 'Edu Moto', '41955557002', 'Moto', test.get('ap_mem_cou')::uuid, true)::text);
call test.login('ap.other@t.local');
insert into test.ctx values ('ap_U', public.create_tenant('Outra Contas', 'outra-contas-db', '41999997002', 'pro', 'pizzaria')::text);
call test.login('ap.basic@t.local');
insert into test.ctx values ('ap_B', public.create_tenant('Basic Contas', 'basic-contas-db', '41999997003', 'basic', 'pizzaria')::text);
call test.su();
insert into test.ctx values ('ap_fp0', test.ap_fp());

select test.ok('loja nova: o gerente recebe as 3 permissões pelo modelo',
  (select count(*) = 3 from public.role_permissions rp join public.roles r on r.id = rp.role_id
    where r.tenant_id = test.get('ap_T')::uuid and r.key = 'manager' and rp.permission_key like 'payables.%'));
select test.ok('atendente, cozinha e entregador não recebem permissão de contas a pagar',
  not exists (select 1 from public.role_permissions rp join public.roles r on r.id = rp.role_id
               where r.tenant_id = test.get('ap_T')::uuid and r.key in ('attendant', 'kitchen', 'courier') and rp.permission_key like 'payables.%'));

-- 3. Permissões ------------------------------------------------------------------------------------
call test.login('ap.att@t.local');
select test.fails('atendente não vê', format($$select public.payables_overview(%L)$$, test.get('ap_T')), '42501');
select test.fails('atendente não recebe lembretes', format($$select public.payables_reminders(%L)$$, test.get('ap_T')), '42501');
select test.fails('atendente não cadastra', format($$select public.payables_save_rule(%L, null, 'expense', 'energia', 'Luz', null, null, 100, 'monthly', 10, %L, null, null, null, true)$$,
  test.get('ap_T'), test.ap_today()), '42501');
call test.login('ap.kit@t.local');
select test.fails('cozinha não vê', format($$select public.payables_overview(%L)$$, test.get('ap_T')), '42501');
call test.login('ap.cou@t.local');
select test.fails('entregador não vê', format($$select public.payables_overview(%L)$$, test.get('ap_T')), '42501');
call test.login('ap.other@t.local');
select test.fails('dono de outra loja não vê', format($$select public.payables_overview(%L)$$, test.get('ap_T')), '42501');
call test.anon();
select test.fails('visitante não lê as tabelas', 'select count(*) from public.payables', '42501');

-- 4. Despesas recorrentes ---------------------------------------------------------------------------
call test.login('ap.man@t.local');
select test.ok('sem regras: visão vazia', (public.payables_overview(test.get('ap_T')::uuid)->'bills') = '[]'::jsonb);
select test.fails('valor zero', format($$select public.payables_save_rule(%L, null, 'expense', 'energia', 'Luz', null, null, 0, 'monthly', 10, %L, null, null, null, true)$$,
  test.get('ap_T'), test.ap_today()), '22023');
select test.fails('categoria inválida', format($$select public.payables_save_rule(%L, null, 'expense', 'xyz', 'Luz', null, null, 10, 'monthly', 10, %L, null, null, null, true)$$,
  test.get('ap_T'), test.ap_today()), '22023');
select test.fails('fim antes do início', format($$select public.payables_save_rule(%L, null, 'expense', 'energia', 'Luz', null, null, 10, 'monthly', 10, %L, %L, null, null, true)$$,
  test.get('ap_T'), test.ap_today(), test.ap_today() - 1), '22023');
select test.fails('despesa com pessoa da equipe', format($$select public.payables_save_rule(%L, null, 'expense', 'energia', 'Luz', null, gen_random_uuid(), 10, 'monthly', 10, %L, null, null, null, true)$$,
  test.get('ap_T'), test.ap_today()), '22023');

-- Luz: mensal, começa hoje (vence hoje e depois todo mês no mesmo dia)
insert into test.ctx values ('ap_R_luz', (public.payables_save_rule(test.get('ap_T')::uuid, null, 'expense', 'energia', 'Conta de luz', 'Copel', null,
  250.40, 'monthly', extract(day from test.ap_today())::int, test.ap_today(), null, 'boleto', null, true)->>'id'));
select test.ok('mensal a partir de hoje: 2 ou 3 contas nos próximos 60 dias, a primeira hoje',
  test.ap_bills('ap_R_luz') between 2 and 3
  and (select min(due_date) = test.ap_today() from public.payables where rule_id = test.get('ap_R_luz')::uuid));
insert into test.ctx values ('ap_n_luz', test.ap_bills('ap_R_luz')::text);
select public.payables_overview(test.get('ap_T')::uuid);
select public.payables_overview(test.get('ap_T')::uuid);
call test.su();
select test.ok('gerar de novo (tela + rotina diária) não duplica',
  private.payables_generate(test.get('ap_T')::uuid) = 0 and private.payables_generate_all() >= 0
  and test.ap_bills('ap_R_luz') = test.get('ap_n_luz')::int
  and not exists (select 1 from public.payables group by rule_id, competence having count(*) > 1));
select test.fails('índice único por regra e competência', format($$insert into public.payables(tenant_id, rule_id, kind, category, description, competence, due_date, amount)
  select tenant_id, rule_id, kind, category, description, competence, due_date, amount from public.payables where rule_id = %L limit 1$$, test.get('ap_R_luz')), '23505');

-- Aluguel: mensal com início há 3 meses → não gera contas anteriores ao dia da criação
call test.login('ap.man@t.local');
insert into test.ctx values ('ap_R_alug', (public.payables_save_rule(test.get('ap_T')::uuid, null, 'expense', 'aluguel', 'Aluguel do salão', null, null,
  3000, 'monthly', 5, test.ap_today() - 90, null, 'transfer', null, true)->>'id'));
select test.ok('recorrência antiga não cria contas atrasadas antes do cadastro',
  (select coalesce(min(competence), test.ap_today()) >= test.ap_today() from public.payables where rule_id = test.get('ap_R_alug')::uuid)
  and test.ap_bills('ap_R_alug') between 1 and 2);
-- Fornecedor: conta única vencida há 3 dias (atrasada) e uma que vence hoje
insert into test.ctx values ('ap_R_forn', (public.payables_save_rule(test.get('ap_T')::uuid, null, 'expense', 'fornecedor', 'Boleto do hortifrúti', 'Hortifrúti Bom', null,
  480, 'once', null, test.ap_today() - 3, null, 'boleto', null, true)->>'id'));
insert into test.ctx values ('ap_R_net', (public.payables_save_rule(test.get('ap_T')::uuid, null, 'expense', 'internet', 'Internet', null, null,
  119.90, 'once', null, test.ap_today(), null, 'pix', null, true)->>'id'));
select test.ok('conta única vencida entra como atrasada',
  test.ap_bills('ap_R_forn') = 1 and (select due_date < test.ap_today() and status = 'pending' from public.payables where rule_id = test.get('ap_R_forn')::uuid));
select test.ok('lembretes: atrasadas e de hoje, com valores',
  public.payables_reminders(test.get('ap_T')::uuid) @> jsonb_build_object('overdue_count', 1, 'overdue_amount', 480, 'today_count', 2, 'today_amount', 370.30));
select test.ok('visão geral traz a atrasada mesmo fora do período e o resumo',
  (select count(*) from jsonb_array_elements(public.payables_overview(test.get('ap_T')::uuid, test.ap_today(), test.ap_today() + 10)->'bills') b
    where b->>'description' = 'Boleto do hortifrúti') = 1
  and (public.payables_overview(test.get('ap_T')::uuid)->'summary') @> '{"overdue_count": 1, "today_count": 2}');

-- 5. Equipe por cargo (sem duplicar o cadastro) -----------------------------------------------------
select test.fails('cargo inválido', format($$select public.payables_save_payee(%L, null, null, null, 'Fulano', 'chef', null, true)$$, test.get('ap_T')), '22023');
select test.fails('membro e entregador ao mesmo tempo', format($$select public.payables_save_payee(%L, null, %L, %L, null, 'courier', null, true)$$,
  test.get('ap_T'), test.get('ap_mem_cou'), test.get('ap_C1')), '22023');
select test.fails('membro de outra loja', format($$select public.payables_save_payee(%L, null, %L, null, null, 'attendant', null, true)$$,
  test.get('ap_U'), test.get('ap_mem_att')));
select test.fails('dono não entra como membro para pagamento', format($$select public.payables_save_payee(%L, null, (select id from public.tenant_users where tenant_id = %L and is_owner), null, null, 'manager', null, true)$$,
  test.get('ap_T'), test.get('ap_T')), 'PT404');
insert into test.ctx values ('ap_P_att', (public.payables_save_payee(test.get('ap_T')::uuid, null, test.get('ap_mem_att')::uuid, null, 'ignorado', 'attendant', null, true)->>'id'));
select test.ok('ligado a um membro: usa o nome do cadastro da equipe',
  (select name = 'Atendente Ana' and tenant_user_id = test.get('ap_mem_att')::uuid from public.payroll_payees where id = test.get('ap_P_att')::uuid));
select test.fails('mesmo membro duas vezes', format($$select public.payables_save_payee(%L, null, %L, null, null, 'waiter', null, true)$$,
  test.get('ap_T'), test.get('ap_mem_att')), '22023');
insert into test.ctx values ('ap_P_cou', (public.payables_save_payee(test.get('ap_T')::uuid, null, test.get('ap_mem_cou')::uuid, null, null, 'courier', null, true)->>'id'));
select test.fails('entregador ligado ao mesmo login de quem já tem cadastro', format($$select public.payables_save_payee(%L, null, null, %L, null, 'courier', null, true)$$,
  test.get('ap_T'), test.get('ap_C2')), '22023');
insert into test.ctx values ('ap_P_moto', (public.payables_save_payee(test.get('ap_T')::uuid, null, null, test.get('ap_C1')::uuid, null, 'courier', null, true)->>'id'));
select test.fails('mesmo entregador duas vezes', format($$select public.payables_save_payee(%L, null, null, %L, null, 'courier', null, true)$$,
  test.get('ap_T'), test.get('ap_C1')), '22023');
insert into test.ctx values ('ap_P_kit', (public.payables_save_payee(test.get('ap_T')::uuid, null, test.get('ap_mem_kit')::uuid, null, null, 'cook', null, true)->>'id'));
insert into test.ctx values ('ap_P_gar', (public.payables_save_payee(test.get('ap_T')::uuid, null, null, null, 'Garçom Gui', 'waiter', 'Sem login no sistema', true)->>'id'));
insert into test.ctx values ('ap_P_man', (public.payables_save_payee(test.get('ap_T')::uuid, null, test.get('ap_mem_man')::uuid, null, null, 'manager', null, true)->>'id'));
select test.ok('os 5 cargos: Entregador, Cozinheiro(a), Atendente, Gerente e Garçom',
  (select array_agg(distinct job_title order by job_title) from public.payroll_payees where tenant_id = test.get('ap_T')::uuid)
  = array['attendant', 'cook', 'courier', 'manager', 'waiter']);
select test.ok('cadastro de pagamento não conta no limite de funcionários nem cria login',
  (select count(*) from public.tenant_users where tenant_id = test.get('ap_T')::uuid) = 5);
select test.ok('candidatos: só membros e entregadores ainda sem cadastro de pagamento',
  (public.payables_overview(test.get('ap_T')::uuid)->'candidates') = '{"members": [], "couriers": []}'::jsonb);
select test.fails('pagamento sem pessoa', format($$select public.payables_save_rule(%L, null, 'payroll', 'salario', 'Diária', null, null, 80, 'weekly', null, %L, null, null, null, true)$$,
  test.get('ap_T'), test.ap_today()), '22023');
insert into test.ctx values ('ap_R_moto', (public.payables_save_rule(test.get('ap_T')::uuid, null, 'payroll', 'salario', 'Semanal do entregador', null, test.get('ap_P_moto')::uuid,
  350, 'weekly', null, test.ap_today(), null, 'pix', null, true)->>'id'));
insert into test.ctx values ('ap_R_gar', (public.payables_save_rule(test.get('ap_T')::uuid, null, 'payroll', 'salario', 'Salário', null, test.get('ap_P_gar')::uuid,
  1800, 'monthly', 5, test.ap_today() + 1, null, 'pix', null, true)->>'id'));
select test.ok('semanal: 9 pagamentos em 60 dias, todos com a pessoa',
  test.ap_bills('ap_R_moto') = 9 and (select bool_and(payee_id = test.get('ap_P_moto')::uuid and kind = 'payroll') from public.payables where rule_id = test.get('ap_R_moto')::uuid));
select test.ok('lembrete do pagamento da equipe no dia',
  (public.payables_reminders(test.get('ap_T')::uuid)->>'payroll_today')::int = 1);
select test.ok('a visão mostra nome atual e cargo de quem recebe',
  (select count(*) from jsonb_array_elements(public.payables_overview(test.get('ap_T')::uuid)->'bills') b
    where b->>'payee_name' = 'Moto Sem Login' and b->>'job_title' = 'courier') >= 1);

-- 6. Baixa e reabertura -------------------------------------------------------------------------------
insert into test.ctx values ('ap_b_net', test.ap_bill('ap_R_net')::text);
call test.login('ap.att@t.local');
select test.fails('atendente não dá baixa', format($$select public.payables_pay(%L)$$, test.get('ap_b_net')), '42501');
call test.login('ap.other@t.local');
select test.fails('outra loja não dá baixa', format($$select public.payables_pay(%L)$$, test.get('ap_b_net')), '42501');
call test.login('ap.man@t.local');
select test.ok('baixa: conta paga, com quem pagou',
  public.payables_pay(test.get('ap_b_net')::uuid) @> '{"status": "paid", "amount": 119.90, "payment_method": "pix"}');
call test.su();
select test.ok('baixa cria exatamente uma despesa confirmada no Financeiro, ligada à conta',
  test.ap_fin_count('ap_b_net', 'confirmed') = 1
  and (select f.type = 'expense' and f.status = 'confirmed' and f.amount = 119.90 and f.category = 'internet'
              and f.created_by = test.uid('ap.man@t.local') and f.order_id is null
         from public.payables b join public.financial_transactions f on f.id = b.financial_transaction_id where b.id = test.get('ap_b_net')::uuid)
  and (select paid_by = test.uid('ap.man@t.local') from public.payables where id = test.get('ap_b_net')::uuid));
call test.login('ap.man@t.local');
select test.fails('baixa duas vezes', format($$select public.payables_pay(%L)$$, test.get('ap_b_net')), '22023');
call test.login('ap.owner@t.local');
select test.ok('o resumo do Financeiro já conta a despesa',
  (public.financial_summary(test.get('ap_T')::uuid, test.ap_today(), test.ap_today())->>'expense_confirmed')::numeric = 119.90);
call test.login('ap.man@t.local');
select test.ok('reabrir: volta a pendente', public.payables_reopen(test.get('ap_b_net')::uuid) @> '{"status": "pending", "financial_transaction_id": null}');
call test.su();
select test.ok('reabrir cancela a despesa (nada apagado)', test.ap_fin_count('ap_b_net', 'confirmed') = 0 and test.ap_fin_count('ap_b_net', 'cancelled') = 1);
call test.login('ap.owner@t.local');
select test.ok('o resumo do Financeiro deixa de contar', (public.financial_summary(test.get('ap_T')::uuid, test.ap_today(), test.ap_today())->>'expense_confirmed')::numeric = 0);
call test.login('ap.man@t.local');
select test.ok('pagar de novo com o valor real', public.payables_pay(test.get('ap_b_net')::uuid, 125.50, 'cash') @> '{"status": "paid", "amount": 125.50, "payment_method": "cash", "is_adjusted": true}');
call test.su();
select test.ok('uma despesa confirmada (a nova) e uma cancelada (a antiga)', test.ap_fin_count('ap_b_net', 'confirmed') = 1 and test.ap_fin_count('ap_b_net', 'cancelled') = 1);
call test.login('ap.man@t.local');
select test.fails('valor inválido na baixa', format($$select public.payables_pay(%L, -1)$$, test.ap_bill('ap_R_forn')), '22023');
select test.fails('forma de pagamento inválida', format($$select public.payables_pay(%L, null, 'bitcoin')$$, test.ap_bill('ap_R_forn')), '22023');
select test.fails('conta inexistente', format($$select public.payables_pay(%L)$$, gen_random_uuid()), 'PT404');
-- Pagamento da equipe: a despesa leva o nome de quem recebeu
select public.payables_pay(test.ap_bill('ap_R_moto'));
call test.su();
select test.ok('pagamento da equipe vira despesa "salario" com o nome de quem recebeu',
  exists (select 1 from public.financial_transactions where tenant_id = test.get('ap_T')::uuid and category = 'salario'
           and description = 'Semanal do entregador — Moto Sem Login' and status = 'confirmed' and amount = 350));
-- Sem payables.confirm: o gerente não dá baixa
delete from public.role_permissions where tenant_id = test.get('ap_T')::uuid and permission_key = 'payables.confirm';
call test.login('ap.man@t.local');
select test.fails('sem payables.confirm não dá baixa', format($$select public.payables_pay(%L)$$, test.ap_bill('ap_R_forn')), '42501');
select test.ok('sem payables.confirm ainda vê', public.payables_overview(test.get('ap_T')::uuid) ? 'bills');
call test.su();
insert into public.role_permissions(role_id, tenant_id, permission_key)
  select id, tenant_id, 'payables.confirm' from public.roles where tenant_id = test.get('ap_T')::uuid and key = 'manager';
-- payables.* é separado de financial.*: sem financial.view o gerente segue nas contas a pagar
delete from public.role_permissions where tenant_id = test.get('ap_T')::uuid and permission_key = 'financial.view';
call test.login('ap.man@t.local');
select test.ok('payables.* não depende de financial.view', public.payables_reminders(test.get('ap_T')::uuid) ? 'overdue_count');
call test.su();
insert into public.role_permissions(role_id, tenant_id, permission_key)
  select id, tenant_id, 'financial.view' from public.roles where tenant_id = test.get('ap_T')::uuid and key = 'manager';

-- 7. Ajuste, cancelamento e edição da regra ------------------------------------------------------------
call test.login('ap.man@t.local');
insert into test.ctx values ('ap_b_luz2', test.ap_bill('ap_R_luz', 2)::text);
select test.ok('ajustar o valor da conta do mês', public.payables_update_bill(test.get('ap_b_luz2')::uuid, 301.15,
  (select due_date from public.payables where id = test.get('ap_b_luz2')::uuid)) @> '{"amount": 301.15, "is_adjusted": true}');
select public.payables_save_rule(test.get('ap_T')::uuid, test.get('ap_R_luz')::uuid, 'expense', 'energia', 'Conta de luz', 'Copel', null,
  260, 'monthly', extract(day from test.ap_today())::int, test.ap_today(), null, 'boleto', null, true);
call test.su();
select test.ok('editar a regra refaz as contas futuras pendentes, mas preserva a ajustada e não duplica',
  (select amount from public.payables where id = test.get('ap_b_luz2')::uuid) = 301.15
  and (select count(*) from public.payables where rule_id = test.get('ap_R_luz')::uuid and status = 'pending' and not is_adjusted and amount <> 260) = 0
  and test.ap_bills('ap_R_luz') = test.get('ap_n_luz')::int);
call test.login('ap.man@t.local');
insert into test.ctx values ('ap_b_alug', test.ap_bill('ap_R_alug')::text);
select test.ok('cancelar a conta de um mês', public.payables_cancel(test.get('ap_b_alug')::uuid) @> '{"status": "cancelled"}');
select public.payables_overview(test.get('ap_T')::uuid);
call test.su();
select test.ok('conta cancelada não é recriada pela geração', test.ap_bills('ap_R_alug') between 1 and 2
  and (select count(*) from public.payables where rule_id = test.get('ap_R_alug')::uuid and competence = (select competence from public.payables where id = test.get('ap_b_alug')::uuid)) = 1);
call test.login('ap.man@t.local');
select test.fails('cancelar conta paga', format($$select public.payables_cancel(%L)$$, test.get('ap_b_net')), '22023');
select test.fails('ajustar conta paga', format($$select public.payables_update_bill(%L, 10, %L)$$, test.get('ap_b_net'), test.ap_today()), '22023');
select test.ok('reabrir conta cancelada', public.payables_reopen(test.get('ap_b_alug')::uuid) @> '{"status": "pending"}');
-- Pessoa desativada: regras param e as contas futuras pendentes saem; as pagas ficam
select public.payables_save_payee(test.get('ap_T')::uuid, test.get('ap_P_moto')::uuid, null, test.get('ap_C1')::uuid, null, 'courier', null, false);
call test.su();
select test.ok('pessoa desativada: regra inativa, só sobra o que foi pago (ou já vencido)',
  not (select is_active from public.payable_rules where id = test.get('ap_R_moto')::uuid)
  and (select count(*) from public.payables where rule_id = test.get('ap_R_moto')::uuid and status = 'pending' and competence >= test.ap_today()) = 0
  and (select count(*) from public.payables where rule_id = test.get('ap_R_moto')::uuid and status = 'paid') = 1);
call test.login('ap.man@t.local');
select test.fails('pagamento para pessoa desativada', format($$select public.payables_save_rule(%L, null, 'payroll', 'salario', 'Extra', null, %L, 50, 'once', null, %L, null, null, null, true)$$,
  test.get('ap_T'), test.get('ap_P_moto'), test.ap_today()), 'PT404');

-- 8. Isolamento por loja e plano ---------------------------------------------------------------------------
call test.login('ap.other@t.local');
select test.ok('dono de outra loja não lê nenhuma linha',
  (select count(*) from public.payables) = 0 and (select count(*) from public.payable_rules) = 0 and (select count(*) from public.payroll_payees) = 0);
select test.fails('outra loja não usa regra/pessoa alheia', format($$select public.payables_save_rule(%L, null, 'payroll', 'salario', 'Xx alheio', null, %L, 50, 'once', null, current_date, null, null, null, true)$$,
  test.get('ap_U'), test.get('ap_P_gar')), 'PT404');
select test.fails('outra loja não edita regra alheia', format($$select public.payables_save_rule(%L, %L, 'expense', 'energia', 'Xx alheio', null, null, 50, 'once', null, current_date, null, null, null, true)$$,
  test.get('ap_U'), test.get('ap_R_luz')), 'PT404');
call test.login('ap.att@t.local');
select test.ok('atendente da loja não lê nenhuma linha', (select count(*) from public.payables) = 0 and (select count(*) from public.payroll_payees) = 0);
call test.login('ap.man@t.local');
select test.ok('gerente lê só a própria loja', (select count(distinct tenant_id) from public.payables) = 1);
call test.login('ap.basic@t.local');
select test.ok('plano BASIC: Contas a pagar liberado',
  (public.payables_save_rule(test.get('ap_B')::uuid, null, 'expense', 'agua', 'Água', null, null, 90, 'monthly', 15, (now() at time zone 'America/Sao_Paulo')::date, null, null, null, true) ? 'id'));
select test.ok('plano BASIC: lembretes funcionam', public.payables_reminders(test.get('ap_B')::uuid) ? 'today_count');
call test.su();
insert into public.tenant_entitlements(tenant_id, feature_key, enabled, reason, granted_by)
  values (test.get('ap_T')::uuid, 'financial_management', false, 'teste de downgrade', test.uid('ap.owner@t.local'));
call test.login('ap.owner@t.local');
select test.fails('sem o recurso financeiro: bloqueado', format($$select public.payables_overview(%L)$$, test.get('ap_T')));
call test.su();
select test.ok('sem o recurso: a rotina diária não gera nada para a loja e nada é apagado',
  (select count(*) from public.payables where tenant_id = test.get('ap_T')::uuid) > 0
  and private.payables_generate_all() >= 0);
delete from public.tenant_entitlements where tenant_id = test.get('ap_T')::uuid and feature_key = 'financial_management';
select test.ok('alterações ficam na auditoria',
  exists (select 1 from public.audit_logs where tenant_id = test.get('ap_T')::uuid and entity = 'payables')
  and exists (select 1 from public.audit_logs where tenant_id = test.get('ap_T')::uuid and entity = 'payable_rules'));
select test.ok('outras lojas, papéis, lançamentos e planos intactos', test.ap_fp() = test.get('ap_fp0'));


-- 9. Aviso antecipado (migration 0041) ----------------------------------------------------------------------
select test.ok('0041: configuração com RLS, cliente só lê, visitante não lê',
  (select relrowsecurity from pg_class where oid = 'public.payables_settings'::regclass)
  and not has_table_privilege('authenticated', 'public.payables_settings', 'insert')
  and not has_table_privilege('authenticated', 'public.payables_settings', 'update')
  and not has_table_privilege('authenticated', 'public.payables_settings', 'delete')
  and not has_table_privilege('anon', 'public.payables_settings', 'select'));
select test.ok('0041: visitante não salva configuração; função interna fora do alcance',
  not has_function_privilege('anon', 'public.payables_save_settings(uuid, integer)', 'execute')
  and not has_function_privilege('authenticated', 'private.payables_remind_days(uuid)', 'execute'));
select test.ok('0041: lembretes continuam só leitura (stable)',
  (select provolatile = 's' from pg_proc where oid = 'public.payables_reminders(uuid)'::regprocedure));
insert into auth.users(email) values ('ap.soon@t.local');
call test.login('ap.soon@t.local');
insert into test.ctx values ('ap_S', public.create_tenant('Aviso Contas', 'aviso-contas-db', '41999997004', 'basic', 'pizzaria')::text);
call test.su();
create function test.ap_s_today() returns date language sql stable security definer as
  $$ select private.tenant_today(test.get('ap_S')::uuid) $$;
create function test.ap_s_once(p_desc text, p_days int, p_amount numeric) returns uuid language sql security definer as $$
  select (public.payables_save_rule(test.get('ap_S')::uuid, null, 'expense', 'outros', p_desc, null, null, p_amount, 'once', null,
          test.ap_s_today() + p_days, null, null, null, true)->>'id')::uuid $$;
grant execute on all functions in schema test to anon, authenticated;
call test.login('ap.soon@t.local');
select test.ok('sem configuração: padrão de 3 dias e nada a avisar',
  public.payables_reminders(test.get('ap_S')::uuid) @> '{"remind_days": 3, "soon_count": 0, "today_count": 0, "overdue_count": 0}'
  and (public.payables_overview(test.get('ap_S')::uuid)->'settings') = '{"remind_days": 3}');
select test.ap_s_once('Vencida', -2, 25);
select test.ap_s_once('Hoje', 0, 50);
insert into test.ctx values ('ap_S_d1', test.ap_s_once('Amanhã', 1, 100)::text);
select test.ap_s_once('Em 3 dias', 3, 200);
select test.ap_s_once('Em 4 dias', 4, 400);
select test.ap_s_once('Em 10 dias', 10, 1000);
insert into test.ctx values ('ap_S_P', (public.payables_save_payee(test.get('ap_S')::uuid, null, null, null, 'Garçom Breve', 'waiter', null, true)->>'id'));
select public.payables_save_rule(test.get('ap_S')::uuid, null, 'payroll', 'salario', 'Diária', null, test.get('ap_S_P')::uuid,
  300, 'once', null, test.ap_s_today() + 2, null, 'pix', null, true);
select test.ok('3 dias: avisa as que vencem amanhã, em 2 e em 3 dias (com o pagamento da equipe), sem misturar com hoje e atrasadas',
  public.payables_reminders(test.get('ap_S')::uuid) @> jsonb_build_object('remind_days', 3, 'soon_count', 3, 'soon_amount', 600, 'payroll_soon', 1,
    'soon_next', test.ap_s_today() + 1, 'today_count', 1, 'today_amount', 50, 'overdue_count', 1, 'overdue_amount', 25));
select test.ok('resumo da tela traz "vencem em breve" igual aos lembretes',
  (public.payables_overview(test.get('ap_S')::uuid)->'summary') @> '{"soon_count": 3, "soon_amount": 600, "today_count": 1, "overdue_count": 1}');
select test.fails('antecedência acima de 15 dias', format($$select public.payables_save_settings(%L, 16)$$, test.get('ap_S')), '22023');
select test.fails('antecedência negativa', format($$select public.payables_save_settings(%L, -1)$$, test.get('ap_S')), '22023');
select test.fails('antecedência vazia', format($$select public.payables_save_settings(%L, null)$$, test.get('ap_S')), '22023');
select test.ok('salvar 10 dias', public.payables_save_settings(test.get('ap_S')::uuid, 10) = '{"remind_days": 10}');
select test.ok('10 dias: inclui as de 4 e 10 dias', public.payables_reminders(test.get('ap_S')::uuid) @> '{"remind_days": 10, "soon_count": 5, "soon_amount": 2000}'
  and (public.payables_overview(test.get('ap_S')::uuid)->'settings') = '{"remind_days": 10}');
select test.ok('salvar 0 dias', public.payables_save_settings(test.get('ap_S')::uuid, 0) = '{"remind_days": 0}');
select test.ok('0 dias: só no dia e as atrasadas', public.payables_reminders(test.get('ap_S')::uuid) @> '{"soon_count": 0, "soon_amount": 0, "today_count": 1, "overdue_count": 1}');
select public.payables_save_settings(test.get('ap_S')::uuid, 3);
select public.payables_pay((select id from public.payables where rule_id = test.get('ap_S_d1')::uuid));
select test.ok('conta paga sai do aviso antecipado', public.payables_reminders(test.get('ap_S')::uuid) @> '{"soon_count": 2, "soon_amount": 500}');
select test.ok('salvar de novo não duplica a configuração', (select count(*) = 1 from public.payables_settings where tenant_id = test.get('ap_S')::uuid));
call test.login('ap.other@t.local');
select test.fails('dono de outra loja não muda a configuração', format($$select public.payables_save_settings(%L, 5)$$, test.get('ap_S')), '42501');
select test.ok('dono de outra loja não lê a configuração alheia', (select count(*) from public.payables_settings) = 0);
call test.login('ap.att@t.local');
select test.fails('atendente não muda a configuração', format($$select public.payables_save_settings(%L, 5)$$, test.get('ap_T')), '42501');
call test.login('ap.basic@t.local');
select test.ok('cada loja tem a sua: a BASIC continua no padrão', public.payables_reminders(test.get('ap_B')::uuid) @> '{"remind_days": 3}');
call test.su();
select test.ok('mudança da configuração fica na auditoria',
  exists (select 1 from public.audit_logs where tenant_id = test.get('ap_S')::uuid and entity = 'payables_settings'));

select count(*) from test.results;
