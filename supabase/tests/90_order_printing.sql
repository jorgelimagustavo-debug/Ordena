-- =============================================================================
-- ORDENA — Impressão de pedidos: preferências por loja (migration 0027).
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
    raise exception 'ABORTADO: 90_order_printing.sql só roda no banco local descartável (dados reais detectados)';
  end if;
end $$;

insert into auth.users(email) values ('pr.owner@t.local'), ('pr.attendant@t.local'), ('pr.other@t.local');
create function test.pr_row(p_t uuid) returns public.tenant_print_settings language sql stable security definer as
  $$ select * from public.tenant_print_settings where tenant_id = p_t $$;
grant execute on all functions in schema test to anon, authenticated;

-- fotografia das configurações de todas as lojas existentes: a migration e este teste não podem mexer nelas
insert into test.ctx select 'pr_settings', md5(coalesce(string_agg(row_to_json(s)::text, ',' order by s.tenant_id), '')) from public.tenant_settings s;

-- loja T no plano BASIC (recurso vale para todos os planos) e loja O de outro dono
call test.login('pr.owner@t.local');
insert into test.ctx values ('pr_T', public.create_tenant('Comanda Basic', 'comanda-basic-pr', '41999992001', 'basic', 'pizzaria')::text);
call test.login('pr.other@t.local');
insert into test.ctx values ('pr_O', public.create_tenant('Outra Comanda', 'outra-comanda-pr', '41999992002', 'pro', 'hamburgueria')::text);
call test.login('pr.owner@t.local');
select public.add_member(test.get('pr_T')::uuid, 'pr.attendant@t.local',
       (select id from public.roles where tenant_id = test.get('pr_T')::uuid and key = 'attendant'), 'Atendente');

select test.ok('privilégios mínimos: sem exclusão e nada para anon',
  not has_table_privilege('authenticated', 'public.tenant_print_settings', 'delete')
  and not has_table_privilege('authenticated', 'public.tenant_print_settings', 'truncate')
  and not has_table_privilege('anon', 'public.tenant_print_settings', 'select'));
select test.ok('loja nova não tem registro: tela usa o padrão', test.pr_row(test.get('pr_T')::uuid) is null);

-- dono (BASIC) grava as preferências
insert into public.tenant_print_settings(tenant_id, auto_print_on_confirm, paper, copies) values (test.get('pr_T')::uuid, false, '58mm', 2);
select test.ok('dono no plano basic grava as preferências',
  (test.pr_row(test.get('pr_T')::uuid)).paper = '58mm' and not (test.pr_row(test.get('pr_T')::uuid)).auto_print_on_confirm
  and (test.pr_row(test.get('pr_T')::uuid)).updated_by = test.uid('pr.owner@t.local'));
update public.tenant_print_settings set paper = 'a4', auto_print_on_confirm = true where tenant_id = test.get('pr_T')::uuid;
select test.ok('dono altera as preferências', (test.pr_row(test.get('pr_T')::uuid)).paper = 'a4');
update public.tenant_print_settings set updated_by = test.uid('pr.other@t.local') where tenant_id = test.get('pr_T')::uuid;
select test.ok('autor gravado pelo servidor (não pode ser forjado)', (test.pr_row(test.get('pr_T')::uuid)).updated_by = test.uid('pr.owner@t.local'));
select test.fails('papel fora da lista é recusado',
  $$ update public.tenant_print_settings set paper = '76mm' where tenant_id = test.get('pr_T')::uuid $$, '23514');
select test.fails('mais de 3 vias é recusado',
  $$ update public.tenant_print_settings set copies = 9 where tenant_id = test.get('pr_T')::uuid $$, '23514');

-- atendente: lê (para imprimir), não altera
call test.login('pr.attendant@t.local');
select test.ok('atendente lê as preferências da própria loja',
  (select paper from public.tenant_print_settings where tenant_id = test.get('pr_T')::uuid) = 'a4');
update public.tenant_print_settings set auto_print_on_confirm = false where tenant_id = test.get('pr_T')::uuid;
call test.su();
select test.ok('atendente (sem settings.edit) não altera', (test.pr_row(test.get('pr_T')::uuid)).auto_print_on_confirm);

-- outro tenant: não vê, não cria, não altera
call test.login('pr.other@t.local');
select test.ok('outra loja não vê as preferências', not exists (select 1 from public.tenant_print_settings where tenant_id = test.get('pr_T')::uuid));
select test.fails('outra loja não cria preferências para a loja T',
  $$ insert into public.tenant_print_settings(tenant_id) values (test.get('pr_T')::uuid) $$, '42501');
update public.tenant_print_settings set paper = '80mm' where tenant_id = test.get('pr_T')::uuid;
insert into public.tenant_print_settings(tenant_id, paper) values (test.get('pr_O')::uuid, '80mm');
call test.su();
select test.ok('outra loja não altera a loja T', (test.pr_row(test.get('pr_T')::uuid)).paper = 'a4');
select test.ok('cada loja com a sua preferência', (test.pr_row(test.get('pr_O')::uuid)).paper = '80mm' and (test.pr_row(test.get('pr_T')::uuid)).paper = 'a4');
call test.login('pr.owner@t.local');
select test.ok('dono da loja T não vê a loja O', not exists (select 1 from public.tenant_print_settings where tenant_id = test.get('pr_O')::uuid));

-- visitante (anon): nada
call test.anon();
select test.fails('visitante não lê preferências', $$ select * from public.tenant_print_settings $$, '42501');

-- loja cancelada: não grava mais
call test.login('platform@t.local');
update public.tenants set status = 'cancelled' where id = test.get('pr_O')::uuid;
call test.login('pr.other@t.local');
update public.tenant_print_settings set paper = '58mm' where tenant_id = test.get('pr_O')::uuid;
call test.su();
select test.ok('loja cancelada não altera preferências', (test.pr_row(test.get('pr_O')::uuid)).paper = '80mm');

-- exclusão da loja leva as preferências junto (limpeza de QA sem resíduos)
delete from public.tenants where id = test.get('pr_O')::uuid;
select test.ok('excluir a loja remove as preferências', test.pr_row(test.get('pr_O')::uuid) is null);

select test.ok('configurações das lojas pré-existentes intactas',
  (select md5(coalesce(string_agg(row_to_json(s)::text, ',' order by s.tenant_id), '')) from public.tenant_settings s
    where s.tenant_id not in (test.get('pr_T')::uuid)) = test.get('pr_settings'));

select count(*) from test.results;
