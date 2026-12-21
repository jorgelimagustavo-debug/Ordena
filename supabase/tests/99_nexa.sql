-- =============================================================================
-- ORDENA NEXA — Onda 1 (migration 0047): base comercial, preço versionado, estados, pagamento confirmado como único
-- caminho de acesso, cancelamento no fim do período, carência/inadimplência/suspensão, franquias, WhatsApp sem token,
-- fila com idempotência, permissões (sem Garçom, Cozinha e Entregador), gestão NEXA MASTER e isolamento do plano principal.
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
    raise exception 'ABORTADO: 99_nexa.sql só roda no banco local descartável (dados reais detectados)';
  end if;
end $$;

-- 0. Aditiva, fechada e separada do plano principal -------------------------------------------------------
select test.ok('10 tabelas nexa_* da Onda 1 com RLS ligada (e todas as nexa_* com RLS)',
  (select count(*) = 10 and bool_and(relrowsecurity) from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r'
      and c.relname in ('nexa_master_admins', 'nexa_offer_versions', 'nexa_settings', 'nexa_subscriptions', 'nexa_checkouts',
                        'nexa_tenant_settings', 'nexa_usage_months', 'nexa_whatsapp_accounts', 'nexa_audit_log', 'nexa_event_queue'))
  and (select bool_and(relrowsecurity) from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind = 'r' and c.relname like 'nexa\_%'));
select test.ok('cliente não grava direto em nenhuma tabela nexa_*; visitante não lê',
  (select bool_and(not has_table_privilege('authenticated', c.oid, 'insert') and not has_table_privilege('authenticated', c.oid, 'update')
                   and not has_table_privilege('authenticated', c.oid, 'delete') and not has_table_privilege('anon', c.oid, 'select'))
     from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and c.relname like 'nexa\_%'));
select test.ok('fila de eventos e referência do token fora do alcance do cliente',
  not has_table_privilege('authenticated', 'public.nexa_event_queue', 'select')
  and not has_column_privilege('authenticated', 'public.nexa_whatsapp_accounts', 'token_secret_id', 'select')
  and has_column_privilege('authenticated', 'public.nexa_whatsapp_accounts', 'status', 'select'));
select test.ok('nenhuma chave estrangeira das tabelas NEXA para a assinatura ou cobranças do plano principal',
  not exists (select 1 from pg_constraint where contype = 'f' and conrelid::regclass::text like 'nexa\_%'
                and confrelid in ('public.subscriptions'::regclass, 'public.billing_checkouts'::regclass, 'public.plans'::regclass,
                                  'public.plan_versions'::regclass)));
select test.ok('excluir uma conta de usuário nunca é bloqueado pelo NEXA (autoria vira nula; equipe do MASTER sai junto)',
  not exists (select 1 from pg_constraint where contype = 'f' and confrelid = 'auth.users'::regclass
                and conrelid::regclass::text like 'nexa\_%' and confdeltype not in ('n', 'c')));
select test.ok('funções de serviço e internas fora do alcance do cliente',
  not has_function_privilege('authenticated', 'public.service_nexa_apply_checkout(uuid, text, text, numeric, jsonb)', 'execute')
  and not has_function_privilege('authenticated', 'public.service_nexa_process_subscriptions()', 'execute')
  and not has_function_privilege('authenticated', 'public.service_nexa_claim_events(text, integer)', 'execute')
  and not has_function_privilege('authenticated', 'public.service_nexa_finish_event(bigint, boolean, text)', 'execute')
  and not has_function_privilege('authenticated', 'public.service_nexa_record_usage(uuid, text, integer)', 'execute')
  and not has_function_privilege('authenticated', 'public.service_nexa_enqueue(uuid, text, text, jsonb)', 'execute')
  and not has_function_privilege('authenticated', 'private.nexa_apply_payment(uuid, text, numeric, jsonb)', 'execute')
  and not has_function_privilege('authenticated', 'private.nexa_enqueue(uuid, text, text, jsonb)', 'execute')
  and not has_function_privilege('anon', 'public.nexa_overview(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.nexa_request_checkout(uuid, numeric)', 'execute')
  and not has_function_privilege('anon', 'public.nexa_admin_overview()', 'execute'));
select test.ok('3 permissões do módulo nexa, sem recurso de plano e sem concessão automática a nenhum papel',
  (select count(*) = 3 and bool_and(module = 'nexa' and feature_key is null) from public.permissions where key like 'nexa.%')
  and not exists (select 1 from public.role_templates where permission_key like 'nexa.%')
  and not exists (select 1 from public.role_permissions where permission_key like 'nexa.%')
  and not exists (select 1 from public.feature_catalog where key ilike '%nexa%'));
select test.ok('versão 1: R$ 99,90/mês publicada, franquias a definir; novas contratações fechadas',
  (select count(*) = 1 and bool_and(version = 1 and price_monthly = 99.90 and conversation_quota is null and ai_reply_quota is null)
     from public.nexa_offer_versions where status = 'published')
  and (select not accepting_new and grace_days = 5 from public.nexa_settings));

create function test.nx_main_fp() returns text language sql stable security definer as $$
  select md5(coalesce((select string_agg(to_jsonb(s)::text, '' order by s.id) from public.subscriptions s), '')
          || coalesce((select string_agg(to_jsonb(c)::text, '' order by c.id) from public.billing_checkouts c), '')
          || coalesce((select string_agg(to_jsonb(v)::text, '' order by v.id) from public.plan_versions v), '')
          || coalesce((select string_agg(to_jsonb(e)::text, '' order by e.plan_version_id, e.feature_key) from public.plan_entitlements e), '')
          || coalesce((select string_agg(to_jsonb(p)::text, '' order by p.id) from public.plans p), '')) $$;
-- Mesma assinatura, sem as lojas que o próprio teste altera de propósito no plano principal (T na seção 12, S criada na 14)
create function test.nx_main_fp_others() returns text language sql stable security definer as $$
  select md5(coalesce((select string_agg(to_jsonb(s)::text, '' order by s.id) from public.subscriptions s
                        where s.tenant_id::text not in (coalesce(test.get('nx_T'), ''), coalesce(test.get('nx_S'), ''))), '')
          || coalesce((select string_agg(to_jsonb(c)::text, '' order by c.id) from public.billing_checkouts c
                        where c.tenant_id::text not in (coalesce(test.get('nx_T'), ''), coalesce(test.get('nx_S'), ''))), '')
          || coalesce((select string_agg(to_jsonb(v)::text, '' order by v.id) from public.plan_versions v), '')
          || coalesce((select string_agg(to_jsonb(e)::text, '' order by e.plan_version_id, e.feature_key) from public.plan_entitlements e), '')
          || coalesce((select string_agg(to_jsonb(p)::text, '' order by p.id) from public.plans p), '')) $$;
create function test.nx_sub(p_tenant text) returns public.nexa_subscriptions language sql stable security definer as
  $$ select * from public.nexa_subscriptions where tenant_id = test.get(p_tenant)::uuid and is_current $$;
create function test.nx_access(p_tenant text) returns boolean language sql stable security definer as
  $$ select private.nexa_has_access(test.get(p_tenant)::uuid) $$;
create function test.nx_state(p_tenant text) returns text language sql stable security definer as
  $$ select private.nexa_state(s) from public.nexa_subscriptions s where s.tenant_id = test.get(p_tenant)::uuid and s.is_current $$;
create function test.nx_events(p_kind text) returns bigint language sql stable security definer as
  $$ select count(*) from public.nexa_event_queue where kind = p_kind $$;
create function test.nx_ck(p_id text) returns public.nexa_checkouts language sql stable security definer as
  $$ select * from public.nexa_checkouts where id = test.get(p_id)::uuid $$;
create function test.nx_data_fp(p_tenant text) returns text language sql stable security definer as $$
  select md5(coalesce((select to_jsonb(s)::text from public.nexa_tenant_settings s where s.tenant_id = test.get(p_tenant)::uuid), '')
          || coalesce((select to_jsonb(a)::text from public.nexa_whatsapp_accounts a where a.tenant_id = test.get(p_tenant)::uuid), '')
          || coalesce((select string_agg(to_jsonb(s)::text, '' order by s.id) from public.nexa_subscriptions s where s.tenant_id = test.get(p_tenant)::uuid), '')) $$;
grant execute on all functions in schema test to anon, authenticated;

insert into auth.users(email) values ('nx.owner@t.local'), ('nx.man@t.local'), ('nx.att@t.local'), ('nx.wai@t.local'),
  ('nx.kit@t.local'), ('nx.cou@t.local'), ('nx.other@t.local'), ('nx.admin@t.local'), ('nx.viewer@t.local'), ('nx.powner@t.local');
insert into public.platform_admins(user_id, role) values (test.uid('nx.powner@t.local'), 'platform_owner');
call test.login('nx.owner@t.local');
insert into test.ctx values ('nx_T', public.create_tenant('Nexa Pizzaria', 'nexa-pizzaria-db', '41999998001', 'pro', 'pizzaria')::text);
insert into test.ctx values ('nx_mem_man', public.add_member(test.get('nx_T')::uuid, 'nx.man@t.local', (select id from public.roles where tenant_id = test.get('nx_T')::uuid and key = 'manager'), 'Gerente')::text);
insert into test.ctx values ('nx_mem_att', public.add_member(test.get('nx_T')::uuid, 'nx.att@t.local', (select id from public.roles where tenant_id = test.get('nx_T')::uuid and key = 'attendant'), 'Atendente')::text);
insert into test.ctx values ('nx_mem_wai', public.add_member(test.get('nx_T')::uuid, 'nx.wai@t.local', (select id from public.roles where tenant_id = test.get('nx_T')::uuid and key = 'waiter'), 'Garçom')::text);
insert into test.ctx values ('nx_mem_kit', public.add_member(test.get('nx_T')::uuid, 'nx.kit@t.local', (select id from public.roles where tenant_id = test.get('nx_T')::uuid and key = 'kitchen'), 'Cozinha')::text);
insert into test.ctx values ('nx_mem_cou', public.add_member(test.get('nx_T')::uuid, 'nx.cou@t.local', (select id from public.roles where tenant_id = test.get('nx_T')::uuid and key = 'courier'), 'Entregador')::text);
call test.login('nx.other@t.local');
insert into test.ctx values ('nx_U', public.create_tenant('Outra Nexa', 'outra-nexa-db', '41999998002', 'basic', 'pizzaria')::text);
call test.su();
insert into test.ctx values ('nx_main0', test.nx_main_fp());
insert into test.ctx values ('nx_main_others0', test.nx_main_fp_others());

-- 1. Permissões ---------------------------------------------------------------------------------------------
call test.login('nx.owner@t.local');
select test.ok('dono vê: sem contratação, sem acesso, pode contratar',
  (select r->>'state' = 'not_contracted' and (r->>'has_access')::boolean = false and (r->>'can_contract')::boolean
          and (r->'offer'->>'price_monthly')::numeric = 99.90 and (r->>'accepting_new')::boolean = false
     from (select public.nexa_overview(test.get('nx_T')::uuid) r) x));
call test.login('nx.man@t.local');
select test.fails('gerente sem permissão liberada não vê', format($$select public.nexa_overview(%L)$$, test.get('nx_T')), '42501');
call test.su();
insert into public.role_permissions(role_id, tenant_id, permission_key)
select r.id, r.tenant_id, k from public.roles r, unnest(array['nexa.view']) k
 where r.tenant_id = test.get('nx_T')::uuid and r.key = 'manager';
-- Mesmo com a permissão marcada, Garçom, Cozinha e Entregador não acessam
insert into public.role_permissions(role_id, tenant_id, permission_key)
select r.id, r.tenant_id, k from public.roles r, unnest(array['nexa.view', 'nexa.manage', 'nexa.contract']) k
 where r.tenant_id = test.get('nx_T')::uuid and r.key in ('waiter', 'kitchen', 'courier');
call test.login('nx.man@t.local');
select test.ok('gerente com nexa.view vê, mas não contrata nem configura',
  (select (r->>'can_contract')::boolean = false and (r->>'can_manage')::boolean = false and r->'pending_checkout' = 'null'::jsonb
     from (select public.nexa_overview(test.get('nx_T')::uuid) r) x));
select test.fails('gerente sem nexa.contract não contrata', format($$select public.nexa_request_checkout(%L)$$, test.get('nx_T')), '42501');
select test.fails('gerente sem nexa.manage não configura', format($$select public.nexa_save_settings(%L, '{}'::jsonb)$$, test.get('nx_T')), '42501');
call test.login('nx.wai@t.local');
select test.fails('Garçom não acessa (mesmo com a permissão marcada)', format($$select public.nexa_overview(%L)$$, test.get('nx_T')), '42501');
select test.fails('Garçom não contrata', format($$select public.nexa_request_checkout(%L)$$, test.get('nx_T')), '42501');
select test.ok('Garçom não lê as tabelas', (select count(*) = 0 from public.nexa_subscriptions));
call test.login('nx.kit@t.local');
select test.fails('Cozinha não acessa', format($$select public.nexa_overview(%L)$$, test.get('nx_T')), '42501');
call test.login('nx.cou@t.local');
select test.fails('Entregador não acessa', format($$select public.nexa_overview(%L)$$, test.get('nx_T')), '42501');
call test.login('nx.att@t.local');
select test.fails('Atendente sem permissão não acessa', format($$select public.nexa_overview(%L)$$, test.get('nx_T')), '42501');
call test.login('nx.other@t.local');
select test.fails('dono de outra loja não acessa', format($$select public.nexa_overview(%L)$$, test.get('nx_T')), '42501');
select test.fails('dono de loja não é gestão NEXA', 'select public.nexa_admin_overview()', '42501');
call test.anon();
select test.fails('visitante não executa', format($$select public.nexa_overview(%L)$$, test.get('nx_T')), '42501');

-- 2. GESTÃO NEXA: vendas fechadas até definir franquias ------------------------------------------------------
call test.login('nx.owner@t.local');
select test.fails('contratação fechada pelo MASTER', format($$select public.nexa_request_checkout(%L)$$, test.get('nx_T')), 'PT409');
call test.login('nx.admin@t.local');
select test.fails('sem papel no NEXA MASTER, ninguém administra', 'select public.nexa_admin_overview()', '42501');
call test.login('nx.powner@t.local');
select test.ok('dono da plataforma é admin NEXA implícito', (public.nexa_admin_whoami()->>'is_admin')::boolean);
select public.nexa_admin_set_member(test.uid('nx.admin@t.local'), 'nexa_admin');
select public.nexa_admin_set_member(test.uid('nx.viewer@t.local'), 'nexa_viewer');
call test.login('nx.admin@t.local');
select test.fails('admin NEXA não define a equipe do MASTER', format($$select public.nexa_admin_set_member(%L, 'nexa_admin')$$, test.uid('nx.other@t.local')), '42501');
select test.fails('abrir vendas sem franquias definidas', 'select public.nexa_admin_update_settings(true, 5, 10, ''block'', 7, 72)', 'PT409');
select test.fails('preço inválido', 'select public.nexa_admin_publish_offer(0, 300, 1000)', '22023');
select test.fails('preço com 3 casas', 'select public.nexa_admin_publish_offer(99.999, 300, 1000)', '22023');
select test.ok('publica v2 com franquias (mesmo preço)', (public.nexa_admin_publish_offer(99.90, 300, 1000, 'Franquias iniciais')->>'version')::int = 2);
select test.fails('publicar igual à versão vigente', 'select public.nexa_admin_publish_offer(99.90, 300, 1000)', 'PT409');
select test.fails('regra fora dos limites', 'select public.nexa_admin_update_settings(true, 99, 10, ''block'', 7, 72)', '22023');
select public.nexa_admin_update_settings(true, 5, 10, 'block', 7, 72);
call test.login('nx.viewer@t.local');
select test.ok('acompanhante vê a gestão sem editar',
  (select (r->>'can_edit')::boolean = false and jsonb_array_length(r->'versions') = 2 from (select public.nexa_admin_overview() r) x));
select test.fails('acompanhante não publica preço', 'select public.nexa_admin_publish_offer(109.90, 300, 1000)', '42501');
select test.fails('acompanhante não muda regras', 'select public.nexa_admin_update_settings(false, 5, 10, ''block'', 7, 72)', '42501');
call test.su();
select test.ok('uma única versão publicada; v1 arquivada; ações auditadas sem segredo',
  (select count(*) = 1 from public.nexa_offer_versions where status = 'published')
  and (select status = 'archived' and archived_at is not null from public.nexa_offer_versions where version = 1)
  and (select count(*) >= 4 from public.nexa_audit_log where action in ('offer_published', 'settings_updated', 'member_set')));

-- 3. Contratar NÃO libera: só cria cobrança pendente -----------------------------------------------------------
call test.login('nx.owner@t.local');
select test.fails('valor esperado diferente do preço vigente', format($$select public.nexa_request_checkout(%L, 79.90)$$, test.get('nx_T')), 'PT409');
insert into test.ctx values ('nx_ck1', (public.nexa_request_checkout(test.get('nx_T')::uuid, 99.90)->>'checkout_id'));
select test.ok('cobrança pendente de R$ 99,90 pelo Mercado Pago, tipo new',
  (select status = 'pending' and amount = 99.90 and provider = 'mercadopago' and kind = 'new' and not is_test from test.nx_ck('nx_ck1')));
select test.ok('clique em contratar não libera acesso: pending_payment, sem acesso',
  test.nx_state('nx_T') = 'pending_payment' and not test.nx_access('nx_T')
  and (public.nexa_overview(test.get('nx_T')::uuid)->>'has_access')::boolean = false);
select test.ok('clicar de novo reaproveita a mesma cobrança',
  (public.nexa_request_checkout(test.get('nx_T')::uuid, 99.90)->>'checkout_id') = test.get('nx_ck1'));
select test.fails('cliente não aprova a cobrança direto', format($$update public.nexa_checkouts set status = 'approved' where id = %L$$, test.get('nx_ck1')), '42501');
select test.fails('cliente não ativa a assinatura direto', format($$update public.nexa_subscriptions set status = 'active' where tenant_id = %L$$, test.get('nx_T')), '42501');
select test.fails('cliente não chama o serviço de pagamento', format($$select public.service_nexa_apply_checkout(%L, 'approved', 'X', 99.90, '{}')$$, test.get('nx_ck1')), '42501');
select test.fails('cliente não usa o simulador em loja real', format($$select public.nexa_sim_approve_checkout(%L)$$, test.get('nx_ck1')), '42501');
call test.su();
select test.fails('estado ativo sem pagamento confirmado é barrado pela tabela',
  format($$update public.nexa_subscriptions set status = 'active' where tenant_id = %L and is_current$$, test.get('nx_T')), '23514');

-- 4. Pagamento confirmado (webhook do NEXA) ---------------------------------------------------------------------
select test.fails('valor pago menor que o devido', format($$select public.service_nexa_apply_checkout(%L, 'approved', 'MP-NX-1', 50, '{}')$$, test.get('nx_ck1')), '22023');
select test.ok('pagamento aprovado ativa por 1 mês',
  (public.service_nexa_apply_checkout(test.get('nx_ck1')::uuid, 'approved', 'MP-NX-1', 99.90, '{"id":1}')->>'status') = 'activated');
select test.ok('acesso liberado só agora; período de ~1 mês; preço contratado 99,90',
  test.nx_access('nx_T') and test.nx_state('nx_T') = 'active'
  and (select current_period_end between now() + interval '27 days' and now() + interval '32 days' and contracted_price = 99.90
              and last_payment_at is not null and last_checkout_id = test.get('nx_ck1')::uuid from test.nx_sub('nx_T')));
select test.ok('mesmo pagamento de novo: idempotente',
  (public.service_nexa_apply_checkout(test.get('nx_ck1')::uuid, 'approved', 'MP-NX-1', 99.90, '{}')->>'status') = 'already_applied'
  and not (test.nx_ck('nx_ck1')).needs_review);
insert into test.ctx values ('nx_r1', public.service_nexa_apply_checkout(test.get('nx_ck1')::uuid, 'approved', 'MP-NX-1B', 99.90, '{}')::text);
select test.ok('outro pagamento para a mesma cobrança: marcado para revisão, sem estender o período',
  (test.get('nx_r1')::jsonb->>'needs_review')::boolean
  and (test.nx_ck('nx_ck1')).needs_review
  and (select current_period_end < now() + interval '32 days' from test.nx_sub('nx_T')));
update public.nexa_checkouts set needs_review = false where id = test.get('nx_ck1')::uuid;
select test.ok('um evento na fila por pagamento (chave de idempotência)', test.nx_events('subscription.payment_approved') = 1);
select test.ok('enfileirar de novo com a mesma chave devolve o mesmo evento',
  public.service_nexa_enqueue(test.get('nx_T')::uuid, 'test.ping', 'nexa:test:ping:1', '{}')
  = public.service_nexa_enqueue(test.get('nx_T')::uuid, 'test.ping', 'nexa:test:ping:1', '{"x":1}'));
select test.ok('um só evento para a chave', test.nx_events('test.ping') = 1);
select test.ok('assinatura, cobranças e planos do plano principal intactos', test.nx_main_fp() = test.get('nx_main0'));

-- 5. Configuração inicial e WhatsApp (sem token) -----------------------------------------------------------------
call test.login('nx.owner@t.local');
select test.fails('resposta automática sem WhatsApp conectado', format($$select public.nexa_save_settings(%L, '{"auto_reply_enabled": true}')$$, test.get('nx_T')), 'PT409');
select test.fails('tom inválido', format($$select public.nexa_save_settings(%L, '{"tone": "xyz"}')$$, test.get('nx_T')), '22023');
select test.fails('nome curto', format($$select public.nexa_save_settings(%L, '{"assistant_name": "A"}')$$, test.get('nx_T')), '22023');
select public.nexa_save_settings(test.get('nx_T')::uuid, '{"assistant_name": "Nina", "tone": "friendly", "greeting": "Olá! Posso ajudar com seu pedido?"}');
select test.fails('telefone inválido', format($$select public.nexa_request_whatsapp_setup(%L, '123')$$, test.get('nx_T')), '22023');
insert into test.ctx values ('nx_r2', public.nexa_request_whatsapp_setup(test.get('nx_T')::uuid, '+55 41 99999-8001')::text);
select test.ok('pedido de conexão assistida: direct_cloud_api, pendente',
  (test.get('nx_r2')::jsonb->>'status') = 'pending_setup'
  and (select r->'whatsapp'->>'connection_mode' = 'direct_cloud_api' and r->'whatsapp'->>'status' = 'pending_setup'
              and r->'settings'->>'assistant_name' = 'Nina'
         from (select public.nexa_overview(test.get('nx_T')::uuid) r) x));
call test.su();
select test.ok('telefone não vai para a auditoria nem para o evento da fila',
  not exists (select 1 from public.nexa_audit_log where details::text like '%5541999998001%')
  and not exists (select 1 from public.nexa_event_queue where payload::text like '%5541999998001%')
  and test.nx_events('whatsapp.setup_requested') = 1);

-- 6. Renovação antecipada e preço congelado no ciclo vigente -------------------------------------------------------
call test.login('nx.owner@t.local');
select test.fails('já ativo, fora da janela de renovação', format($$select public.nexa_request_checkout(%L)$$, test.get('nx_T')), 'PT409');
call test.su();
update public.nexa_subscriptions set current_period_end = now() + interval '2 days' where tenant_id = test.get('nx_T')::uuid and is_current;
insert into test.ctx values ('nx_end1', (test.nx_sub('nx_T')).current_period_end::text);
call test.login('nx.admin@t.local');
select public.nexa_admin_publish_offer(119.90, 300, 1000, 'Reajuste');
call test.su();
select test.ok('novo preço não muda o ciclo já pago', (test.nx_sub('nx_T')).contracted_price = 99.90);
call test.login('nx.owner@t.local');
insert into test.ctx values ('nx_ck2', (public.nexa_request_checkout(test.get('nx_T')::uuid, 119.90)->>'checkout_id'));
select test.ok('renovação do próximo ciclo pelo preço vigente (119,90)',
  (select kind = 'renewal' and amount = 119.90 from test.nx_ck('nx_ck2')));
call test.su();
select public.service_nexa_apply_checkout(test.get('nx_ck2')::uuid, 'approved', 'MP-NX-2', 119.90, '{}');
select test.ok('renovação antecipada continua de onde parou (+1 mês sobre o vencimento)',
  (select current_period_end = test.get('nx_end1')::timestamptz + interval '1 month' and contracted_price = 119.90 from test.nx_sub('nx_T')));

-- 7. Franquias -------------------------------------------------------------------------------------------------------
select test.ok('consumo dentro da franquia', (public.service_nexa_record_usage(test.get('nx_T')::uuid, 'conversation', 300)->>'used')::int = 300);
select test.fails('acima da franquia com política block', format($$select public.service_nexa_record_usage(%L, 'conversation', 1)$$, test.get('nx_T')), 'P0402');
call test.login('nx.admin@t.local');
select public.nexa_admin_update_settings(true, 5, 10, 'notify', 7, 72);
select public.nexa_admin_publish_offer(119.90, 500, 1000, 'Mais conversas');
call test.su();
insert into test.ctx values ('nx_r3', public.service_nexa_record_usage(test.get('nx_T')::uuid, 'conversation', 1)::text);
insert into test.ctx values ('nx_r4', public.service_nexa_record_usage(test.get('nx_T')::uuid, 'conversation', 1)::text);
select test.ok('política notify: aceita, avisa uma única vez no mês; franquia do mês fica congelada (300)',
  (test.get('nx_r3')::jsonb->>'over')::boolean and (test.get('nx_r4')::jsonb->>'quota')::int = 300
  and (test.get('nx_r4')::jsonb->>'used')::int = 302
  and test.nx_events('usage.quota_exceeded') = 1);
call test.login('nx.admin@t.local');
select public.nexa_admin_update_settings(true, 5, 10, 'block', 7, 72);
call test.su();
select test.fails('loja sem NEXA não consome', format($$select public.service_nexa_record_usage(%L, 'conversation', 1)$$, test.get('nx_U')), 'P0403');

-- 8. Cancelar no fim do período (sem apagar nada) -------------------------------------------------------------------
call test.login('nx.owner@t.local');
select test.ok('cancelar agenda para o fim do período', (public.nexa_cancel(test.get('nx_T')::uuid, 'Teste')->>'status') = 'cancel_scheduled');
select test.ok('acesso continua até o vencimento', test.nx_access('nx_T') and test.nx_state('nx_T') = 'cancel_scheduled');
select test.fails('não gera cobrança com cancelamento agendado', format($$select public.nexa_request_checkout(%L)$$, test.get('nx_T')), 'PT409');
select test.ok('desfazer cancelamento', (public.nexa_undo_cancel(test.get('nx_T')::uuid)->>'status') = 'active');
select test.ok('desfeito: ativo de novo', test.nx_state('nx_T') = 'active');
select public.nexa_cancel(test.get('nx_T')::uuid, null);
call test.su();
insert into test.ctx values ('nx_data0', test.nx_data_fp('nx_T'));
update public.nexa_subscriptions set current_period_start = now() - interval '1 month', current_period_end = now() - interval '1 minute'
 where tenant_id = test.get('nx_T')::uuid and is_current;
select test.ok('venceu: cancelado na hora (mesmo antes da rotina) e sem acesso', test.nx_state('nx_T') = 'canceled' and not test.nx_access('nx_T'));
select test.ok('rotina processa', public.service_nexa_process_subscriptions() >= 1);
select test.ok('rotina grava o cancelamento', (test.nx_sub('nx_T')).status = 'canceled');
select test.ok('cancelar o NEXA não mexe no plano principal', test.nx_main_fp() = test.get('nx_main0'));
select test.ok('configuração e WhatsApp da loja preservados',
  exists (select 1 from public.nexa_tenant_settings where tenant_id = test.get('nx_T')::uuid and assistant_name = 'Nina')
  and exists (select 1 from public.nexa_whatsapp_accounts where tenant_id = test.get('nx_T')::uuid));

-- 9. Reativação: nova assinatura, histórico preservado; mudança de preço com cobrança pendente --------------------------
call test.login('nx.owner@t.local');
insert into test.ctx values ('nx_ck3', (public.nexa_request_checkout(test.get('nx_T')::uuid)->>'checkout_id'));
call test.login('nx.admin@t.local');
select public.nexa_admin_publish_offer(129.90, 500, 1000, 'Novo reajuste');
call test.login('nx.owner@t.local');
select test.fails('preço mudou: o navegador com o valor antigo é avisado', format($$select public.nexa_request_checkout(%L, 119.90)$$, test.get('nx_T')), 'PT409');
insert into test.ctx values ('nx_ck4', (public.nexa_request_checkout(test.get('nx_T')::uuid, 129.90)->>'checkout_id'));
call test.su();
select test.ok('reativação: nova linha vigente, anterior no histórico; cobrança antiga cancelada',
  (select count(*) = 2 and count(*) filter (where is_current) = 1 from public.nexa_subscriptions where tenant_id = test.get('nx_T')::uuid)
  and (test.nx_ck('nx_ck3')).status = 'cancelled'
  and (select kind = 'reactivation' and amount = 129.90 from test.nx_ck('nx_ck4')));
insert into test.ctx values ('nx_r5', public.service_nexa_apply_checkout(test.get('nx_ck3')::uuid, 'approved', 'MP-NX-3', 119.90, '{}')::text);
select test.ok('pagamento atrasado da cobrança cancelada (sem outro pago depois) é aceito e ativa',
  (test.get('nx_r5')::jsonb->>'accepted_after') = 'cancelled' and test.nx_access('nx_T')
  and (test.nx_ck('nx_ck4')).status = 'cancelled');
insert into test.ctx values ('nx_r6', public.service_nexa_apply_checkout(test.get('nx_ck4')::uuid, 'approved', 'MP-NX-4', 129.90, '{}')::text);
select test.ok('o segundo pagamento da mesma reativação vai para revisão, sem estender',
  (test.get('nx_r6')::jsonb->>'status') = 'needs_review'
  and (test.nx_ck('nx_ck4')).needs_review
  and (select current_period_end < now() + interval '32 days' from test.nx_sub('nx_T')));
update public.nexa_checkouts set needs_review = false where tenant_id = test.get('nx_T')::uuid;

-- 10. Carência, inadimplência e suspensão por falta de pagamento ------------------------------------------------------
update public.nexa_subscriptions set current_period_start = now() - interval '1 month', current_period_end = now() - interval '1 day'
 where tenant_id = test.get('nx_T')::uuid and is_current;
select test.ok('vencido há 1 dia: carência (payment_pending) com acesso', test.nx_state('nx_T') = 'payment_pending' and test.nx_access('nx_T'));
select public.service_nexa_process_subscriptions() is not null;
select test.ok('rotina grava a carência com data limite (vencimento + 5 dias)',
  (select status = 'payment_pending' and grace_until = current_period_end + interval '5 days' from test.nx_sub('nx_T')));
update public.nexa_subscriptions set grace_until = now() - interval '1 day' where tenant_id = test.get('nx_T')::uuid and is_current;
select test.ok('carência acabou: past_due, sem acesso', test.nx_state('nx_T') = 'past_due' and not test.nx_access('nx_T'));
update public.nexa_subscriptions set grace_until = now() - interval '11 days' where tenant_id = test.get('nx_T')::uuid and is_current;
select public.service_nexa_process_subscriptions() is not null;
select test.ok('10 dias após a carência: suspensa por falta de pagamento',
  (select status = 'suspended' and suspended_reason = 'non_payment' from test.nx_sub('nx_T')) and not test.nx_access('nx_T'));
call test.login('nx.owner@t.local');
insert into test.ctx values ('nx_ck5', (public.nexa_request_checkout(test.get('nx_T')::uuid)->>'checkout_id'));
call test.su();
select test.ok('suspensa por falta de pagamento pode regularizar (renovação)', (test.nx_ck('nx_ck5')).kind = 'renewal');
select public.service_nexa_apply_checkout(test.get('nx_ck5')::uuid, 'approved', 'MP-NX-5', 129.90, '{}');
select test.ok('regularizada: novo período a partir de agora', test.nx_access('nx_T')
  and (select current_period_end > now() + interval '27 days' and suspended_reason is null and grace_until is null from test.nx_sub('nx_T')));

-- 11. Suspensão manual (NEXA MASTER) e estorno -------------------------------------------------------------------------
call test.login('nx.viewer@t.local');
select test.fails('acompanhante não suspende', format($$select public.nexa_admin_set_suspension(%L, true, 'Motivo válido')$$, (test.nx_sub('nx_T')).id), '42501');
call test.login('nx.admin@t.local');
select test.fails('suspender exige motivo', format($$select public.nexa_admin_set_suspension(%L, true, 'x')$$, (test.nx_sub('nx_T')).id), '22023');
select test.ok('suspensão manual devolve suspended', (public.nexa_admin_set_suspension((test.nx_sub('nx_T')).id, true, 'Uso indevido do número')->>'status') = 'suspended');
call test.su();
select test.ok('sem acesso e motivo admin', not test.nx_access('nx_T') and (test.nx_sub('nx_T')).suspended_reason = 'admin');
call test.login('nx.owner@t.local');
select test.fails('loja suspensa pelo MASTER não gera cobrança', format($$select public.nexa_request_checkout(%L)$$, test.get('nx_T')), '42501');
call test.login('nx.admin@t.local');
select test.ok('retirar a suspensão devolve o acesso pago', (public.nexa_admin_set_suspension((test.nx_sub('nx_T')).id, false, 'Revisado com a loja')->>'status') = 'active');
call test.su();
select test.ok('acesso de volta', test.nx_access('nx_T'));
insert into test.ctx values ('nx_r7', public.service_nexa_apply_checkout(test.get('nx_ck5')::uuid, 'refunded', null, null, '{}')::text);
select test.ok('estorno do pagamento vigente suspende (sem apagar nada)',
  (test.get('nx_r7')::jsonb->>'status') = 'refunded'
  and (select status = 'suspended' and suspended_reason = 'payment_refunded' from test.nx_sub('nx_T')) and not test.nx_access('nx_T'));
select test.ok('cobrança rejeitada não muda nada', (public.service_nexa_apply_checkout(test.get('nx_ck1')::uuid, 'rejected', null, null, '{}')->>'status') = 'ignored');

-- 12. Cancelar/alterar o plano principal não mexe no NEXA --------------------------------------------------------------
insert into test.ctx values ('nx_data1', test.nx_data_fp('nx_T'));
update public.subscriptions set cancel_at_period_end = true where tenant_id = test.get('nx_T')::uuid and is_current;
select test.ok('assinatura do NEXA e dados da loja iguais após mexer no plano principal', test.nx_data_fp('nx_T') = test.get('nx_data1'));
update public.subscriptions set cancel_at_period_end = false where tenant_id = test.get('nx_T')::uuid and is_current;

-- 13. Isolamento entre lojas (RLS) ---------------------------------------------------------------------------------------
call test.login('nx.other@t.local');
select test.ok('dono de outra loja não lê nada do NEXA da loja T',
  (select count(*) = 0 from public.nexa_subscriptions) and (select count(*) = 0 from public.nexa_checkouts)
  and (select count(*) = 0 from public.nexa_whatsapp_accounts) and (select count(*) = 0 from public.nexa_tenant_settings)
  and (select count(*) = 0 from public.nexa_audit_log));
call test.login('nx.man@t.local');
select test.ok('gerente com nexa.view lê a assinatura da própria loja, mas não as cobranças',
  (select count(*) >= 1 from public.nexa_subscriptions) and (select count(*) = 0 from public.nexa_checkouts));

-- 14. Loja de teste: simulador; indicadores sem lojas de teste ------------------------------------------------------------
call test.login('nx.powner@t.local');
insert into test.ctx values ('nx_S', public.sim_create_tenant('Nexa Simulação', 'basic')::text);
insert into test.ctx values ('nx_ck6', (public.nexa_request_checkout(test.get('nx_S')::uuid)->>'checkout_id'));
select test.ok('loja de teste cobra pelo simulador', (select provider = 'simulator' and is_test from test.nx_ck('nx_ck6')));
select test.ok('simulador aprova só cobrança de teste', (public.nexa_sim_approve_checkout(test.get('nx_ck6')::uuid)->>'status') = 'activated');
select test.fails('simulador não aprova cobrança de loja real', format($$select public.nexa_sim_approve_checkout(%L)$$, test.get('nx_ck4')), '42501');
select test.ok('indicadores separam contratado, recebido e pendente e ignoram a loja de teste',
  (select (i->>'received_total')::numeric = (select sum(amount) from public.nexa_checkouts where status = 'approved' and not is_test)
          and (i->>'refunded_total')::numeric = 129.90
          and (i->>'contracted_mrr')::numeric = 0   -- loja T suspensa pelo estorno; a de teste não conta
          and (i->>'suspended_count')::int = 1
     from (select public.nexa_admin_overview()->'indicators' i) x)
  and (select jsonb_array_length(public.nexa_admin_overview()->'subscribers')) = 2);
call test.su();
select test.ok('acesso da loja de teste liberado só pela aprovação do simulador', test.nx_access('nx_S'));

-- 15. Fila: um worker por evento, reprocessamento com espera, dead após o limite -------------------------------------------
create temp table nx_claim1 as select id from public.service_nexa_claim_events('w1', 100);
select test.ok('worker 1 pega os eventos pendentes', (select count(*) >= 4 from nx_claim1));
select test.ok('worker 2 não pega o que já está em processamento', (select count(*) = 0 from public.service_nexa_claim_events('w2', 100)));
select test.ok('falha volta para a fila', public.service_nexa_finish_event((select min(id) from nx_claim1), false, 'erro temporário') = 'failed');
select test.ok('com espera crescente', (select available_at > now() and last_error = 'erro temporário' from public.nexa_event_queue where id = (select min(id) from nx_claim1)));
select test.ok('sucesso marca como feito', public.service_nexa_finish_event((select max(id) from nx_claim1), true) = 'done');
update public.nexa_event_queue set available_at = now() - interval '1 second', attempts = max_attempts - 1 where id = (select min(id) from nx_claim1);
select test.ok('última tentativa é pega de novo', (select count(*) = 1 from public.service_nexa_claim_events('w3', 100) e where e.id = (select min(id) from nx_claim1)));
select test.ok('falha na última tentativa: dead', public.service_nexa_finish_event((select min(id) from nx_claim1), false, 'erro') = 'dead');
update public.nexa_event_queue set locked_at = now() - interval '11 minutes' where status = 'processing';
select test.ok('processamento esquecido volta para a fila', (select count(*) >= 1 from public.service_nexa_claim_events('w4', 100)));

-- 16. Rotina: cobrança vencida expira; contratação abandonada é encerrada -----------------------------------------------------
call test.su();
update public.nexa_settings set accepting_new = true;
call test.login('nx.other@t.local');
insert into test.ctx values ('nx_ck7', (public.nexa_request_checkout(test.get('nx_U')::uuid)->>'checkout_id'));
call test.su();
update public.nexa_checkouts set expires_at = now() - interval '1 minute' where id = test.get('nx_ck7')::uuid;
update public.nexa_subscriptions set created_at = now() - interval '8 days' where tenant_id = test.get('nx_U')::uuid and is_current;
select public.service_nexa_process_subscriptions() is not null;
select test.ok('cobrança vencida expira e contratação abandonada é encerrada',
  (test.nx_ck('nx_ck7')).status = 'expired' and (test.nx_sub('nx_U')).status = 'canceled' and not test.nx_access('nx_U'));

-- 17. Integridade final ------------------------------------------------------------------------------------------------------
select test.ok('plano principal das demais lojas, planos, preços e recursos intactos do começo ao fim',
  test.nx_main_fp_others() = test.get('nx_main_others0'));
select test.ok('nenhuma permissão nexa.* fora da loja T (concedidas só pelo teste)',
  not exists (select 1 from public.role_permissions where permission_key like 'nexa.%' and tenant_id <> test.get('nx_T')::uuid));

select count(*) from test.results;
