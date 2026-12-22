-- =============================================================================
-- ORDENA NEXA — Destaque Estratégico (migration 0050): card no menu e banner no Início, controlados pela GESTÃO NEXA.
-- Desligado por padrão; só para quem vê o NEXA na loja e não o tem vigente; não abre vendas nem cobra.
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
    raise exception 'ABORTADO: 99_nexa_wave3_highlight.sql só roda no banco local descartável (dados reais detectados)';
  end if;
end $$;

select test.ok('destaque desligado por padrão, selo EM DESENVOLVIMENTO',
  (select not highlight_sidebar and not highlight_dashboard and highlight_stage = 'development' from public.nexa_settings));
select test.ok('visitante não consulta nem controla o destaque',
  not has_function_privilege('anon', 'public.nexa_highlight(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.nexa_admin_set_highlight(boolean, boolean, text)', 'execute'));

insert into auth.users(email) values ('nh.owner@t.local'), ('nh.wai@t.local'), ('nh.other@t.local'), ('nh.powner@t.local'), ('nh.viewer@t.local');
insert into public.platform_admins(user_id, role) values (test.uid('nh.powner@t.local'), 'platform_owner');
insert into public.nexa_master_admins(user_id, role) values (test.uid('nh.viewer@t.local'), 'nexa_viewer');
call test.login('nh.owner@t.local');
insert into test.ctx values ('nh_T', public.create_tenant('Destaque Nexa', 'destaque-nexa-db', '41999997041', 'basic', 'pizzaria')::text);
insert into test.ctx values ('nh_w', public.add_member(test.get('nh_T')::uuid, 'nh.wai@t.local', (select id from public.roles where tenant_id = test.get('nh_T')::uuid and key = 'waiter'), 'Garçom Destaque')::text);
call test.su();
insert into test.ctx values ('nh_set0', (select (to_jsonb(s) - 'highlight_sidebar' - 'highlight_dashboard' - 'highlight_stage' - 'updated_at' - 'updated_by')::text from public.nexa_settings s));

call test.login('nh.owner@t.local');
select test.ok('desligado: dono não vê card nem banner', public.nexa_highlight(test.get('nh_T')::uuid) @> '{"sidebar": false, "dashboard": false}');

select test.fails('dono da loja não controla o destaque', 'select public.nexa_admin_set_highlight(true, true, ''development'')', '42501');
call test.login('nh.viewer@t.local');
select test.fails('leitor da GESTÃO NEXA não controla o destaque', 'select public.nexa_admin_set_highlight(true, true, ''development'')', '42501');
call test.login('nh.powner@t.local');
select test.fails('selo inválido', 'select public.nexa_admin_set_highlight(true, true, ''available'')', '22023');
select test.fails('valor nulo', 'select public.nexa_admin_set_highlight(null, true, ''development'')', '22023');
select test.ok('administrador liga card e banner', public.nexa_admin_set_highlight(true, true, 'development') @> '{"ok": true}');
select test.ok('a visão geral da GESTÃO NEXA traz o destaque',
  public.nexa_admin_overview()->'settings' @> '{"highlight_sidebar": true, "highlight_dashboard": true, "highlight_stage": "development"}');
call test.su();
select test.ok('alteração auditada', exists (select 1 from public.nexa_audit_log where action = 'highlight_updated' and actor_user_id = test.uid('nh.powner@t.local')));
select test.ok('destaque não mexe em contratação nem nas regras',
  (select (to_jsonb(s) - 'highlight_sidebar' - 'highlight_dashboard' - 'highlight_stage' - 'updated_at' - 'updated_by')::text from public.nexa_settings s) = test.get('nh_set0')
  and not (select accepting_new from public.nexa_settings));

call test.login('nh.owner@t.local');
select test.ok('dono sem NEXA vê card e banner com o selo, sem preço nem cobrança',
  public.nexa_highlight(test.get('nh_T')::uuid) @> '{"sidebar": true, "dashboard": true, "stage": "development", "state": "not_contracted", "accepting_new": false}'
  and not (public.nexa_highlight(test.get('nh_T')::uuid) ?| array['price_monthly', 'checkout_id', 'subscription_id']));
call test.login('nh.wai@t.local');
select test.ok('Garçom não vê o destaque', public.nexa_highlight(test.get('nh_T')::uuid) @> '{"sidebar": false, "dashboard": false}');
call test.login('nh.other@t.local');
select test.ok('usuário de outra loja não vê o destaque desta loja', public.nexa_highlight(test.get('nh_T')::uuid) @> '{"sidebar": false, "dashboard": false}');
select test.ok('loja nula não quebra', public.nexa_highlight(null) @> '{"sidebar": false}');

call test.login('nh.powner@t.local');
select public.nexa_admin_set_highlight(true, false, 'coming_soon');
call test.login('nh.owner@t.local');
select test.ok('selo EM BREVE e banner desligado separadamente', public.nexa_highlight(test.get('nh_T')::uuid) @> '{"sidebar": true, "dashboard": false, "stage": "coming_soon"}');

-- Loja com NEXA vigente (Onda 3, 99_nexa_wave3.sql): o destaque some para quem já assina
call test.login('n3.owner@t.local');
select test.ok('loja que já tem NEXA não recebe o destaque',
  public.nexa_highlight(test.get('n3_T')::uuid) @> '{"sidebar": false, "dashboard": false, "state": "active"}');

-- Restaura o estado global para os próximos arquivos
call test.login('nh.powner@t.local');
select public.nexa_admin_set_highlight(false, false, 'development');
call test.su();
select test.ok('estado restaurado', (select not highlight_sidebar and not highlight_dashboard and highlight_stage = 'development' from public.nexa_settings));

select count(*) from test.results;
