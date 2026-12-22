-- =============================================================================
-- Pente-fino, fase 2 — S6 (migration 0052): convite de funcionário por e-mail (staff-invite).
--   * só a chave de serviço chama as funções; navegador (anon/authenticated) não;
--   * a permissão de quem convida é conferida de novo no banco (employees.manage + plano);
--   * 10 convites por hora e 30 por dia, POR estabelecimento (uma loja no limite não afeta outra);
--   * duas reservas simultâneas não passam do limite juntas (concorrência REAL, duas conexões dblink);
--   * a conta só é apagada quando foi criada por este convite, nunca entrou e não tem vínculo com loja nenhuma.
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
    raise exception 'ABORTADO: 99_staff_invite_limits.sql só roda no banco local descartável (dados reais detectados)';
  end if;
end $$;

create extension if not exists dblink schema test;

-- helpers (sempre como chave de serviço, como a Edge Function)
create function test.si_reserve(p_tenant text, p_actor text) returns jsonb language plpgsql as $$
declare r jsonb; t uuid := test.get(p_tenant)::uuid; a uuid := test.uid(p_actor);
begin
  set local role service_role;
  r := public.service_reserve_staff_invite(t, a);
  reset role;
  return r;
end $$;
create function test.si_fill(p_tenant text, p_actor text, p_n int) returns int language plpgsql as $$
declare i int; ok int := 0;
begin
  for i in 1..p_n loop
    if (test.si_reserve(p_tenant, p_actor)->>'allowed')::boolean then ok := ok + 1; end if;
  end loop;
  return ok;
end $$;
create function test.si_finish(p_res text, p_user text, p_outcome text) returns boolean language plpgsql as $$
declare r boolean; v uuid := test.get(p_res)::uuid; u uuid := test.uid(p_user);
begin
  set local role service_role;
  r := public.service_finish_staff_invite(v, u, p_outcome);
  reset role;
  return r;
end $$;
create function test.si_count(p_tenant text) returns bigint language sql volatile security definer as
  $$ select count(*) from private.staff_invites where tenant_id = test.get(p_tenant)::uuid $$;
create function test.si_status(p_res text) returns text language sql volatile security definer as
  $$ select status from private.staff_invites where id = test.get(p_res)::uuid $$;
-- "volta no tempo": empurra as reservas da loja para trás (simula a janela passando)
create function test.si_age(p_tenant text, p_interval interval) returns void language sql security definer as
  $$ update private.staff_invites set created_at = created_at - p_interval where tenant_id = test.get(p_tenant)::uuid $$;
grant execute on all functions in schema test to anon, authenticated;

-- Cenário: duas lojas PRO (têm gestão de equipe), donos diferentes; atendente sem employees.manage;
-- gerente com employees.manage; uma loja C com o recurso desligado.
insert into auth.users(email) values ('si.owner.a@t.local'), ('si.owner.b@t.local'), ('si.att@t.local'),
  ('si.mgr@t.local'), ('si.owner.c@t.local');
call test.login('si.owner.a@t.local');
insert into test.ctx values ('si_A', public.create_tenant('Convites A', 'convites-a', '41999997001', 'pro', 'restaurante')::text);
select public.add_member(test.get('si_A')::uuid, 'si.att@t.local',
  (select id from public.roles where tenant_id = test.get('si_A')::uuid and key = 'attendant'), 'Atendente');
select public.add_member(test.get('si_A')::uuid, 'si.mgr@t.local',
  (select id from public.roles where tenant_id = test.get('si_A')::uuid and key = 'manager'), 'Gerente');
call test.login('si.owner.b@t.local');
insert into test.ctx values ('si_B', public.create_tenant('Convites B', 'convites-b', '41999997002', 'pro', 'restaurante')::text);
call test.login('si.owner.c@t.local');
insert into test.ctx values ('si_C', public.create_tenant('Convites C', 'convites-c', '41999997003', 'pro', 'restaurante')::text);
call test.su();
-- loja C: gestão de equipe desligada só para ela (exceção do MASTER), como uma loja sem o recurso
insert into public.tenant_entitlements(tenant_id, feature_key, enabled, reason, granted_by)
  values (test.get('si_C')::uuid, 'employee_management', false, 'teste S6: sem gestão de equipe', test.uid('si.owner.c@t.local'));

select test.ok('pré-condição: lojas A e B têm gestão de equipe; C não',
  private.has_feature(test.get('si_A')::uuid, 'employee_management')
  and not private.has_feature(test.get('si_C')::uuid, 'employee_management'));

-- ============================================================================================
-- 1. Acesso: só a chave de serviço
-- ============================================================================================
call test.login('si.owner.a@t.local');
select test.fails('dono logado (navegador) não chama a reserva direto',
  $q$ select public.service_reserve_staff_invite(test.get('si_A')::uuid, test.uid('si.owner.a@t.local')) $q$, '42501');
select test.fails('dono logado não fecha reserva',
  $q$ select public.service_finish_staff_invite(gen_random_uuid(), null, 'failed') $q$, '42501');
select test.fails('dono logado não lê a tabela de convites',
  $q$ select count(*) from private.staff_invites $q$, '42501');
call test.anon();
select test.fails('visitante anônimo não chama a reserva',
  $q$ select public.service_reserve_staff_invite(gen_random_uuid(), gen_random_uuid()) $q$, '42501');
call test.su();
select test.ok('tabela fora da API (schema private) e com RLS ligado',
  (select relrowsecurity from pg_class where oid = 'private.staff_invites'::regclass)
  and not has_table_privilege('authenticated', 'private.staff_invites', 'select')
  and not has_table_privilege('anon', 'private.staff_invites', 'select'));
select test.ok('a tabela não guarda e-mail',
  not exists (select 1 from information_schema.columns where table_schema = 'private' and table_name = 'staff_invites' and column_name ilike '%mail%'));

-- ============================================================================================
-- 2. Permissão de quem convida, conferida no banco
-- ============================================================================================
select test.fails('atendente (sem employees.manage) não reserva convite',
  $q$ select test.si_reserve('si_A', 'si.att@t.local') $q$, '42501');
select test.fails('dono de OUTRA loja não reserva convite na loja A',
  $q$ select test.si_reserve('si_A', 'si.owner.b@t.local') $q$, '42501');
select test.fails('loja sem gestão de equipe não reserva convite',
  $q$ select test.si_reserve('si_C', 'si.owner.c@t.local') $q$);
select test.ok('nenhuma recusa acima gastou vaga', test.si_count('si_A') = 0 and test.si_count('si_C') = 0);
select test.fails('gerente padrão (só employees.view) não reserva convite',
  $q$ select test.si_reserve('si_A', 'si.mgr@t.local') $q$, '42501');
insert into public.role_permissions(tenant_id, role_id, permission_key)
  select tenant_id, id, 'employees.manage' from public.roles where tenant_id = test.get('si_A')::uuid and key = 'manager';
select test.ok('gerente que recebeu employees.manage reserva', (test.si_reserve('si_A', 'si.mgr@t.local')->>'allowed')::boolean);

-- ============================================================================================
-- 3. Limite por hora (10) e isolamento entre lojas
-- ============================================================================================
select test.ok('loja A: completa 10 convites na hora', test.si_fill('si_A', 'si.owner.a@t.local', 9) = 9 and test.si_count('si_A') = 10);
insert into test.ctx values ('si_r11', test.si_reserve('si_A', 'si.owner.a@t.local')::text);
select test.ok('11º convite na mesma hora é recusado (motivo hora, limite 10)',
  (test.get('si_r11')::jsonb->>'allowed')::boolean = false
  and test.get('si_r11')::jsonb->>'reason' = 'hour' and (test.get('si_r11')::jsonb->>'limit')::int = 10);
select test.ok('recusa informa quando abre a próxima vaga (entre 1 s e 1 h)',
  (test.get('si_r11')::jsonb->>'retry_after')::int between 1 and 3600);
select test.ok('a recusa não gastou vaga', test.si_count('si_A') = 10);
select test.ok('loja B NÃO é afetada pelo limite da loja A',
  test.si_fill('si_B', 'si.owner.b@t.local', 10) = 10 and test.si_count('si_B') = 10);
select test.ok('loja B tem o próprio limite de 10 por hora',
  (test.si_reserve('si_B', 'si.owner.b@t.local')->>'allowed')::boolean = false);
select test.ok('e a loja A continua bloqueada, independente de B',
  (test.si_reserve('si_A', 'si.owner.a@t.local')->>'allowed')::boolean = false);

-- ============================================================================================
-- 4. Limite por dia (30, janela de 24 h)
-- ============================================================================================
select test.si_age('si_A', interval '70 minutes');
select test.ok('passada 1 hora, a loja A volta a convidar (mais 10)', test.si_fill('si_A', 'si.owner.a@t.local', 10) = 10);
select test.si_age('si_A', interval '70 minutes');
select test.ok('mais 10 na hora seguinte (30 no dia)', test.si_fill('si_A', 'si.owner.a@t.local', 10) = 10 and test.si_count('si_A') = 30);
select test.si_age('si_A', interval '70 minutes');
insert into test.ctx values ('si_r31', test.si_reserve('si_A', 'si.owner.a@t.local')::text);
select test.ok('31º convite em 24 h é recusado (motivo dia, limite 30), mesmo com a hora livre',
  (test.get('si_r31')::jsonb->>'allowed')::boolean = false
  and test.get('si_r31')::jsonb->>'reason' = 'day' and (test.get('si_r31')::jsonb->>'limit')::int = 30);
select test.ok('a próxima vaga do dia abre quando o mais antigo completa 24 h (~20 h50 daqui)',
  (test.get('si_r31')::jsonb->>'retry_after')::int between 20 * 3600 and 21 * 3600);
select test.si_age('si_A', interval '21 hours');
select test.ok('passadas 24 h do primeiro lote, volta a convidar', (test.si_reserve('si_A', 'si.owner.a@t.local')->>'allowed')::boolean);

-- limpeza: reservas com mais de 7 dias somem na reserva seguinte da mesma loja (e só dela)
select test.si_age('si_A', interval '8 days');
select test.si_age('si_B', interval '8 days');
select test.ok('limpeza de reservas antigas: só da loja que reservou',
  (test.si_reserve('si_A', 'si.owner.a@t.local')->>'allowed')::boolean
  and test.si_count('si_A') = 1 and test.si_count('si_B') = 10);

-- ============================================================================================
-- 5. Concorrência real: duas reservas ao mesmo tempo com 1 vaga restante
-- ============================================================================================
select test.si_age('si_A', interval '8 days');  -- zera a janela de A (a reserva seguinte apaga as antigas)
select test.ok('loja A com 9 convites na hora', test.si_fill('si_A', 'si.owner.a@t.local', 9) = 9 and test.si_count('si_A') = 9);
create function test.si_connect(p_name text) returns void language plpgsql as $$
begin
  perform test.dblink_connect(p_name, format('dbname=%s host=%s port=%s user=postgres', current_database(),
    split_part(current_setting('unix_socket_directories'), ',', 1), current_setting('port')));
  perform test.dblink_exec(p_name, 'set client_min_messages = warning; set role service_role');
end $$;
select test.si_connect('si1');
select test.si_connect('si2');
select test.dblink_exec('si1', 'begin');
select test.ok('conexão 1 pega a última vaga e segura a transação',
  (select (r->>'allowed')::boolean from test.dblink('si1', format('select public.service_reserve_staff_invite(%L, %L)',
    test.get('si_A'), test.uid('si.owner.a@t.local'))) as t(r jsonb)));
select test.dblink_send_query('si2', format('select public.service_reserve_staff_invite(%L, %L)', test.get('si_A'), test.uid('si.owner.a@t.local')));
select pg_sleep(0.3);
select test.ok('conexão 2 fica esperando a trava da loja (não conta em paralelo)',
  test.dblink_is_busy('si2') = 1
  and exists (select 1 from pg_stat_activity where wait_event_type = 'Lock' and query like '%service_reserve_staff_invite%'));
select test.dblink_exec('si1', 'commit');
select test.ok('depois que a 1 confirma, a 2 é recusada (limite de 10 respeitado)',
  (select (r->>'allowed')::boolean = false from test.dblink_get_result('si2') as t(r jsonb)));
select test.ok('exatamente 10 reservas na hora', test.si_count('si_A') = 10);
select test.dblink_disconnect('si1');
select test.dblink_disconnect('si2');

-- ============================================================================================
-- 6. Fechar a reserva e decidir se a conta pode ser apagada
-- ============================================================================================
select test.si_age('si_B', interval '8 days');
insert into test.ctx values ('si_res1', test.si_reserve('si_B', 'si.owner.b@t.local')->>'reservation_id');
insert into auth.users(email) values ('si.new1@t.local');   -- conta criada pelo convite, depois da reserva
select test.ok('vínculo falhou: conta nova, nunca entrou, sem loja → pode apagar',
  test.si_finish('si_res1', 'si.new1@t.local', 'rolled_back') and test.si_status('si_res1') = 'rolled_back');
select test.fails('a mesma reserva não fecha duas vezes',
  $q$ select test.si_finish('si_res1', 'si.new1@t.local', 'linked') $q$, '22023');
select test.fails('resultado desconhecido é recusado',
  $q$ select test.si_finish('si_res1', 'si.new1@t.local', 'apagar') $q$, '22023');

insert into auth.users(email) values ('si.old@t.local');   -- já existia antes do convite (sem loja, nunca entrou)
insert into test.ctx values ('si_res2', test.si_reserve('si_B', 'si.owner.b@t.local')->>'reservation_id');
select test.ok('conta que já existia ANTES da reserva nunca é apagada (fica como "kept")',
  not test.si_finish('si_res2', 'si.old@t.local', 'rolled_back') and test.si_status('si_res2') = 'kept');

insert into test.ctx values ('si_res3', test.si_reserve('si_B', 'si.owner.b@t.local')->>'reservation_id');
insert into auth.users(email, last_sign_in_at) values ('si.new2@t.local', now());
select test.ok('conta nova que já entrou não é apagada', not test.si_finish('si_res3', 'si.new2@t.local', 'rolled_back'));

insert into test.ctx values ('si_res4', test.si_reserve('si_B', 'si.owner.b@t.local')->>'reservation_id');
insert into auth.users(email) values ('si.new3@t.local');
insert into public.tenant_users(tenant_id, user_id, role_id, display_name)
  values (test.get('si_C')::uuid, test.uid('si.new3@t.local'),
          (select id from public.roles where tenant_id = test.get('si_C')::uuid and key = 'attendant'), 'Outra loja');
select test.ok('conta nova já vinculada a OUTRA loja não é apagada', not test.si_finish('si_res4', 'si.new3@t.local', 'rolled_back'));

insert into test.ctx values ('si_res5', test.si_reserve('si_B', 'si.owner.b@t.local')->>'reservation_id');
select test.ok('sem conta (usuário inexistente) não apaga nada',
  not (select public.service_finish_staff_invite(test.get('si_res5')::uuid, gen_random_uuid(), 'rolled_back')));

insert into test.ctx values ('si_res6', test.si_reserve('si_B', 'si.owner.b@t.local')->>'reservation_id');
select test.ok('convite vinculado fica registrado como "linked" (sem apagar nada)',
  not test.si_finish('si_res6', 'si.new1@t.local', 'linked') and test.si_status('si_res6') = 'linked');
insert into test.ctx values ('si_res7', test.si_reserve('si_B', 'si.owner.b@t.local')->>'reservation_id');
select test.ok('convite recusado pelo Auth fica como "failed" e CONTINUA contando no limite',
  not test.si_finish('si_res7', null, 'failed') and test.si_status('si_res7') = 'failed' and test.si_count('si_B') = 7);

-- ============================================================================================
-- 7. Nada fora do escopo mudou
-- ============================================================================================
select test.ok('add_member (conta existente, sem e-mail) continua sem limite e funcionando',
  (select count(*) from public.tenant_users where tenant_id = test.get('si_A')::uuid) = 3);

call test.su();
select count(*) from test.results;
