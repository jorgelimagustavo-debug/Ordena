-- =============================================================================
-- ORDENA — Descoberta de lojas na home pública (migration 0029).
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
    raise exception 'ABORTADO: 95_public_store_directory.sql só roda no banco local descartável (dados reais detectados)';
  end if;
end $$;

-- Lojas que DEVEM aparecer: as mesmas condições do cardápio público, sem as de teste.
create function test.dir_expected() returns setof text language sql stable security definer as $$
  select t.slug from public.tenants t join public.tenant_settings s on s.tenant_id = t.id
   where t.status = 'active' and not t.is_test and t.slug not like 'qa-%' and coalesce(s.storefront_published, true)
     and private.has_feature(t.id, 'digital_menu')
     and not exists (select 1 from public.directory_hidden h where h.tenant_id = t.id) $$;
create function test.dir_fingerprint() returns text language sql stable security definer as $$
  select md5(coalesce((select string_agg(to_jsonb(x)::text, '' order by x.tenant_id) from public.tenant_settings x), '')
          || coalesce((select string_agg(to_jsonb(y)::text, '' order by y.id) from public.tenants y), '')) $$;
grant execute on all functions in schema test to anon, authenticated;
insert into test.ctx select 'dir_fp', test.dir_fingerprint();

-- Cenário: uma loja publicada e real, uma de teste e uma em preparação.
insert into auth.users(email) values ('dir.owner@t.local'), ('dir.prep@t.local');
call test.login('dir.owner@t.local');
insert into test.ctx values ('dir_P', public.create_tenant('Sorveteria Vitrine', 'sorveteria-vitrine-dir', '41999991001', 'basic', 'sorveteria')::text);
-- Loja de teste pelo caminho oficial (simulador da plataforma).
call test.login('platform@t.local');
insert into test.ctx values ('dir_T', public.sim_create_tenant('Loja Teste Vitrine', 'basic')::text);
call test.login('dir.prep@t.local');
insert into test.ctx values ('dir_W', public.create_tenant('Loja Preparando', 'loja-preparando-dir', '41999991003', 'basic', 'cafeteria')::text);
call test.su();
update public.tenant_settings set storefront_published = true, city = 'Curitiba', state = 'PR', neighborhood = 'Centro',
  estimated_minutes = 35, accepts_delivery = true, accepts_pickup = true, description = repeat('x', 400)
 where tenant_id in (test.get('dir_P')::uuid, test.get('dir_T')::uuid);
insert into test.ctx select 'dir_T_slug', slug from public.tenants where id = test.get('dir_T')::uuid;

-- 1. Visitante anônimo consegue listar; conjunto exatamente igual às regras.
call test.anon();
select test.ok('anônimo lista lojas', (select count(*) from public.list_public_stores()) > 0);
select test.ok('lista = lojas ativas, publicadas, com cardápio digital e não de teste',
  (select array_agg(slug order by slug) from public.list_public_stores()) = (select array_agg(e order by e) from test.dir_expected() e));
select test.ok('loja publicada nova aparece', exists (select 1 from public.list_public_stores() where slug = 'sorveteria-vitrine-dir'));
select test.ok('loja de teste não aparece (mesmo publicada)', not exists (select 1 from public.list_public_stores() where slug = test.get('dir_T_slug')));
select test.ok('loja em preparação não aparece', not exists (select 1 from public.list_public_stores() where slug = 'loja-preparando-dir'));
select test.ok('campos de vitrine corretos (cidade, tempo, entrega/retirada, segmento)',
  (select city = 'Curitiba' and state = 'PR' and neighborhood = 'Centro' and estimated_minutes = 35 and accepts_delivery and accepts_pickup and segment = 'sorveteria'
     from public.list_public_stores() where slug = 'sorveteria-vitrine-dir'));
select test.ok('descrição limitada a 280 caracteres',
  (select length(description) = 280 from public.list_public_stores() where slug = 'sorveteria-vitrine-dir'));
-- RLS sem mudança: o anônimo continua sem ler as tabelas diretamente.
select test.fails('anônimo continua sem acesso direto a tenants', 'select count(*) from public.tenants', '42501');
select test.fails('anônimo continua sem acesso direto a tenant_settings', 'select count(*) from public.tenant_settings', '42501');

-- 2. Só campos públicos: a assinatura não expõe contato, documento, dono, plano ou pedidos.
call test.su();
select test.ok('"aberto agora" é a mesma regra do cardápio (private.is_open)',
  (select bool_and(l.is_open = private.is_open(t.id)) from public.list_public_stores() l join public.tenants t on t.slug = l.slug));
select test.ok('retorno só com os 13 campos de vitrine',
  pg_get_function_result('public.list_public_stores()'::regprocedure) =
  'TABLE(slug text, name text, segment text, description text, logo_path text, cover_path text, neighborhood text, city text, state text, is_open boolean, estimated_minutes integer, accepts_delivery boolean, accepts_pickup boolean)');
select test.ok('função somente leitura (stable)', (select provolatile = 's' from pg_proc where oid = 'public.list_public_stores()'::regprocedure));

-- 3. Loja suspensa some da lista (suspensão pelo caminho oficial da plataforma).
call test.login('platform@t.local');
select public.admin_set_tenant_status(test.get('dir_P')::uuid, 'suspended', 'Teste da descoberta');
call test.anon();
select test.ok('loja suspensa some da descoberta', not exists (select 1 from public.list_public_stores() where slug = 'sorveteria-vitrine-dir'));
call test.login('platform@t.local');
select public.admin_set_tenant_status(test.get('dir_P')::uuid, 'active', 'Reativação');
call test.su();
select test.ok('reativada volta à descoberta', exists (select 1 from public.list_public_stores() where slug = 'sorveteria-vitrine-dir'));

-- 4. Endereços reservados: nenhuma loja pode usar /lojas nem /para-lojistas.
call test.login('dir.owner@t.local');
select test.ok('"lojas" reservado', not public.check_slug_available('lojas'));
select test.ok('"para-lojistas" reservado', not public.check_slug_available('para-lojistas'));
select test.ok('"pedidos" reservado (Pedidos neste aparelho)', not public.check_slug_available('pedidos'));
select test.fails('não cria loja em /lojas', $$select public.create_tenant('X', 'lojas', '41999991004', 'basic', 'outro')$$);

-- 5. Listar não escreve nada.
call test.su();
-- (a suspensão/reativação acima mudou status_reason e updated_at; compara antes e depois só das chamadas de leitura)
insert into test.ctx select 'dir_fp3', test.dir_fingerprint();
call test.anon();
select count(*) from public.list_public_stores();
call test.su();
select test.ok('listar não alterou nenhuma loja nem configuração', test.dir_fingerprint() = test.get('dir_fp3'));

-- 6. Loja fora da listagem (0031): some da descoberta sem nenhuma alteração na loja, e volta ao sair da tabela.
call test.su();
insert into test.ctx select 'dir_fp4', test.dir_fingerprint();
insert into public.directory_hidden(tenant_id, reason) values (test.get('dir_P')::uuid, 'teste');
call test.anon();
select test.ok('loja oculta some da descoberta', not exists (select 1 from public.list_public_stores() where slug = 'sorveteria-vitrine-dir'));
select test.ok('loja oculta continua com o cardápio público em /slug', (public.get_storefront('sorveteria-vitrine-dir')->'tenant'->>'name') = 'Sorveteria Vitrine');
select test.fails('anônimo não lê a lista de ocultas', $$select count(*) from public.directory_hidden$$, '42501');
call test.login('dir.owner@t.local');
select test.fails('lojista não lê a lista de ocultas', $$select count(*) from public.directory_hidden$$, '42501');
select test.fails('lojista não se oculta nem se mostra sozinho', $$delete from public.directory_hidden$$, '42501');
call test.su();
select test.ok('ocultar não alterou a loja nem as configurações', test.dir_fingerprint() = test.get('dir_fp4'));
delete from public.directory_hidden where tenant_id = test.get('dir_P')::uuid;
call test.anon();
select test.ok('sair da tabela volta a listar', exists (select 1 from public.list_public_stores() where slug = 'sorveteria-vitrine-dir'));
call test.su();
select test.ok('directory_hidden com RLS ligada', (select relrowsecurity from pg_class where oid = 'public.directory_hidden'::regclass));

-- 7. Loja de QA criada pelo cadastro real (0032): mesmo publicada e sem marca de teste, não aparece.
insert into auth.users(email) values ('dir.qa@t.local');
call test.login('dir.qa@t.local');
insert into test.ctx values ('dir_Q', public.create_tenant('QA Cardápio (teste)', 'qa-cardapio-dir', '41999991005', 'basic', 'pizzaria')::text);
call test.su();
update public.tenant_settings set storefront_published = true where tenant_id = test.get('dir_Q')::uuid;
select test.ok('loja qa- do cadastro real não é de teste (cenário da bateria)', not (select is_test from public.tenants where id = test.get('dir_Q')::uuid));
call test.anon();
select test.ok('loja qa- não aparece na descoberta', not exists (select 1 from public.list_public_stores() where slug like 'qa-%'));
select test.ok('loja qa- continua com o próprio cardápio em /slug', (public.get_storefront('qa-cardapio-dir')->'tenant'->>'name') = 'QA Cardápio (teste)');
select test.ok('loja real continua aparecendo', exists (select 1 from public.list_public_stores() where slug = 'sorveteria-vitrine-dir'));
call test.su();

select count(*) from test.results;
