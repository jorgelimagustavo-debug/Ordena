-- =============================================================================
-- 0054: exclusão LGPD completa (reservas e comandas), documentos legais versionados e aceite.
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
    raise exception 'ABORTADO: 99_legal_acceptance.sql só roda no banco local descartável (dados reais detectados)';
  end if;
end $$;

-- 0. Estrutura ---------------------------------------------------------------------------------
select test.ok('RLS ligada nas tabelas novas',
  (select bool_and(relrowsecurity) from pg_class where oid in ('public.legal_documents'::regclass, 'public.legal_acceptances'::regclass)));
select test.ok('ninguém grava direto em documentos ou aceites',
  not has_table_privilege('authenticated', 'public.legal_documents', 'INSERT')
  and not has_table_privilege('authenticated', 'public.legal_documents', 'UPDATE')
  and not has_table_privilege('authenticated', 'public.legal_acceptances', 'INSERT')
  and not has_table_privilege('authenticated', 'public.legal_acceptances', 'UPDATE')
  and not has_table_privilege('authenticated', 'public.legal_acceptances', 'DELETE')
  and not has_table_privilege('anon', 'public.legal_acceptances', 'SELECT'));
select test.ok('anon não executa as funções de aceite nem de publicação',
  not has_function_privilege('anon', 'public.accept_legal_documents(uuid[], text)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.publish_legal_document(uuid, text, timestamptz, text)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.pending_legal_documents()', 'EXECUTE'));
select test.ok('a migration só cria rascunhos: nenhum documento vigente',
  (select count(*) = 7 from public.legal_documents where version = '0.1-rascunho' and status = 'draft')
  and not exists (select 1 from public.legal_documents where status <> 'draft'));

-- Cenário
insert into auth.users(email) values ('lg.owner@t.local'), ('lg.att@t.local'), ('lg.other@t.local'), ('lg.admin@t.local');
insert into public.platform_admins(user_id, role) values (test.uid('lg.admin@t.local'), 'platform_admin');
call test.login('lg.owner@t.local');
insert into test.ctx values ('lg_T', public.create_tenant('Cantina Legal', 'cantina-legal-lg', '41999997001', 'pro', 'restaurante')::text);
select public.add_member(test.get('lg_T')::uuid, 'lg.att@t.local', (select id from public.roles where tenant_id = test.get('lg_T')::uuid and key = 'attendant'), 'Atendente Ana');
call test.login('lg.other@t.local');
insert into test.ctx values ('lg_U', public.create_tenant('Outra Cantina', 'outra-cantina-lg', '41999997002', 'pro', 'restaurante')::text);
call test.su();

insert into test.ctx select 'lg_d_'||kind, id::text from public.legal_documents where version = '0.1-rascunho';

-- 1. Rascunho é invisível ----------------------------------------------------------------------
call test.anon();
select test.ok('visitante não vê rascunhos', (select count(*) from public.legal_documents) = 0);
call test.login('lg.owner@t.local');
select test.ok('lojista não vê rascunhos e não tem nada pendente',
  (select count(*) from public.legal_documents) = 0 and (select count(*) from public.pending_legal_documents()) = 0);
select test.fails('lojista não aceita rascunho',
  format('select public.accept_legal_documents(array[%L]::uuid[], %L)',
         test.get('lg_d_terms'), 'update'), 'P0002');
select test.fails('lojista não publica documento',
  format('select public.publish_legal_document(%L, %L, now())',
         test.get('lg_d_terms'), repeat('a', 64)), '42501');
select test.fails('lojista não cria rascunho', $q$select public.create_legal_draft('terms', '9.9', 'X Termos', 'everyone')$q$, '42501');

-- 2. Publicação pelo admin da plataforma -------------------------------------------------------
call test.login('lg.admin@t.local');
select test.fails('publicar exige data de vigência',
  format('select public.publish_legal_document(%L, %L, null)', test.get('lg_d_terms'), repeat('a', 64)), '22023');
select test.fails('hash precisa ter 64 caracteres hexadecimais',
  format('select public.publish_legal_document(%L, %L, now())', test.get('lg_d_terms'), 'abc'), '23514');
select public.publish_legal_document(test.get('lg_d_terms')::uuid, repeat('a', 64), now(), 'Primeira versão');
select public.publish_legal_document(test.get('lg_d_privacy')::uuid, repeat('b', 64), now());
select test.ok('publicação registrada na auditoria, sem dado pessoal',
  (select count(*) = 2 from public.audit_logs where action = 'legal_document_published' and before is null and after is null));
call test.anon();
select test.ok('visitante vê só os publicados', (select count(*) from public.legal_documents) = 2);

-- 3. Aceite ------------------------------------------------------------------------------------
call test.login('lg.owner@t.local');
select test.ok('lojista vê os 2 documentos pendentes', (select count(*) from public.pending_legal_documents()) = 2);
select test.ok('aceite grava 2 linhas',
  public.accept_legal_documents((select array_agg(id) from public.pending_legal_documents()), 'first_login') = 2);
select test.ok('nada mais pendente e aceitar de novo não duplica',
  (select count(*) from public.pending_legal_documents()) = 0
  and public.accept_legal_documents((select array_agg(id) from public.legal_documents where status = 'published'), 'update') = 0);
select test.fails('contexto inválido é recusado',
  format('select public.accept_legal_documents(array[%L]::uuid[], %L)', (select id from public.legal_documents where kind = 'terms' and status = 'published'), 'qualquer'), '22023');
select test.fails('item nulo na lista é recusado', $q$select public.accept_legal_documents(array[null]::uuid[])$q$, '22023');
select test.fails('lista vazia é recusada', $q$select public.accept_legal_documents(array[]::uuid[])$q$, '22023');
select test.ok('lojista lê só os próprios aceites', (select count(*) from public.legal_acceptances) = 2
  and (select bool_and(user_id = test.uid('lg.owner@t.local')) from public.legal_acceptances));
call test.login('lg.att@t.local');
select test.ok('outra pessoa não vê os aceites do lojista e tem os 2 pendentes',
  (select count(*) from public.legal_acceptances) = 0 and (select count(*) from public.pending_legal_documents()) = 2);

-- 4. Nova versão volta a ficar pendente --------------------------------------------------------
call test.login('lg.admin@t.local');
insert into test.ctx values ('lg_v2', public.create_legal_draft('terms', '0.2', 'Termos de Uso', 'everyone', true)::text);
select public.publish_legal_document(test.get('lg_v2')::uuid, repeat('c', 64), now() + interval '30 days', 'Mudança de prazo');
select test.ok('versão anterior vira substituída; só uma vigente por tipo',
  (select status from public.legal_documents where kind = 'terms' and version = '0.1-rascunho') = 'superseded'
  and (select count(*) from public.legal_documents where kind = 'terms' and status = 'published') = 1);
select test.fails('publicado não é republicado', format('select public.publish_legal_document(%L, %L, now())', test.get('lg_v2'), repeat('d', 64)), '22023');
call test.login('lg.owner@t.local');
select test.ok('lojista tem só a nova versão dos Termos pendente, com o resumo da mudança',
  (select count(*) from public.pending_legal_documents()) = 1
  and (select summary_of_changes from public.pending_legal_documents()) = 'Mudança de prazo');
call test.anon();
select test.ok('histórico público mostra a versão substituída', (select count(*) from public.legal_documents where status = 'superseded') = 1);

-- 5. Exclusão LGPD completa --------------------------------------------------------------------
call test.su();
insert into public.customers(tenant_id, name, phone, email) values (test.get('lg_T')::uuid, 'Maria Titular', '5541988880001', 'maria@t.local');
insert into test.ctx select 'lg_C', id::text from public.customers where tenant_id = test.get('lg_T')::uuid and phone = '5541988880001';
insert into public.customers(tenant_id, name, phone) values (test.get('lg_U')::uuid, 'Maria Titular', '5541988880001');
insert into public.dining_tables(tenant_id, label, sort_order, capacity, is_active) values
  (test.get('lg_T')::uuid, 'Mesa 1', 1, 4, true), (test.get('lg_U')::uuid, 'Mesa U', 1, 4, true);
insert into public.table_reservations(tenant_id, table_id, customer_name, customer_phone, customer_email, customer_id, guests, starts_at, ends_at, notes)
select test.get('lg_T')::uuid, id, 'Maria Titular', '5541988880001', 'maria@t.local', test.get('lg_C')::uuid, 2, now() + interval '1 day', now() + interval '1 day 2 hours', 'alergia a camarão'
  from public.dining_tables where tenant_id = test.get('lg_T')::uuid;
insert into public.table_reservations(tenant_id, table_id, customer_name, customer_phone, guests, starts_at, ends_at)
select test.get('lg_T')::uuid, id, 'Maria (só telefone)', '5541988880001', 2, now() + interval '3 days', now() + interval '3 days 2 hours'
  from public.dining_tables where tenant_id = test.get('lg_T')::uuid;
insert into public.table_reservations(tenant_id, table_id, customer_name, customer_phone, guests, starts_at, ends_at)
select test.get('lg_U')::uuid, id, 'Maria Titular', '5541988880001', 2, now() + interval '1 day', now() + interval '1 day 2 hours'
  from public.dining_tables where tenant_id = test.get('lg_U')::uuid;
insert into public.table_sessions(tenant_id, table_id, status, customer_name, customer_phone, customer_id, notes, closed_at)
select test.get('lg_T')::uuid, id, 'closed', 'Maria Titular', '5541988880001', test.get('lg_C')::uuid, 'mesa da janela', now()
  from public.dining_tables where tenant_id = test.get('lg_T')::uuid;

call test.login('lg.att@t.local');
select test.fails('atendente sem customers.delete não exclui', format('select public.erase_customer(%L)', test.get('lg_C')), '42501');
call test.login('lg.owner@t.local');
insert into test.ctx values ('lg_erase', public.erase_customer(test.get('lg_C')::uuid)::text);
call test.su();
select test.ok('retorno informa reservas e comandas anonimizadas',
  (test.get('lg_erase')::jsonb->>'reservations_anonymized')::int = 2 and (test.get('lg_erase')::jsonb->>'sessions_anonymized')::int = 1
  and test.get('lg_erase')::jsonb ? 'orders_anonymized');
select test.ok('reservas da loja sem nome, telefone, e-mail nem observação; data e pessoas mantidas',
  not exists (select 1 from public.table_reservations where tenant_id = test.get('lg_T')::uuid
               and (customer_name <> 'Cliente removido (LGPD)' or customer_phone is not null or customer_email is not null or notes is not null))
  and (select count(*) = 2 from public.table_reservations where tenant_id = test.get('lg_T')::uuid and guests = 2));
select test.ok('comanda sem nome, telefone nem observação',
  not exists (select 1 from public.table_sessions where tenant_id = test.get('lg_T')::uuid
               and (customer_name is not null or customer_phone is not null or notes is not null)));
select test.ok('outra loja com o mesmo telefone fica intacta',
  exists (select 1 from public.table_reservations where tenant_id = test.get('lg_U')::uuid and customer_name = 'Maria Titular' and customer_phone = '5541988880001')
  and exists (select 1 from public.customers where tenant_id = test.get('lg_U')::uuid and name = 'Maria Titular'));
select test.ok('cadastro apagado e auditoria sem dado pessoal',
  not exists (select 1 from public.customers where id = test.get('lg_C')::uuid)
  and exists (select 1 from public.audit_logs where action = 'lgpd_erasure' and entity_id = test.get('lg_C') and reason like '%2 reserva(s) e 1 comanda(s)%'
               and reason not like '%Maria%' and reason not like '%5541988880001%'));

select count(*) from test.results;
