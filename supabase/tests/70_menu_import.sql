-- =============================================================================
-- ORDENA — Importação de cardápio por planilha (migration 0025, etapa 7).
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
    raise exception 'ABORTADO: 70_menu_import.sql só roda no banco local descartável (dados reais detectados)';
  end if;
end $$;

insert into auth.users(email) values ('mi.owner@t.local'), ('mi.manager@t.local'), ('mi.attendant@t.local'), ('mi.other@t.local'), ('mi.full@t.local');
create function test.mi_items(p_import uuid) returns setof public.menu_import_items language sql stable security definer as
  $$ select * from public.menu_import_items where import_id = p_import order by row_number $$;
create function test.mi_item(p_import uuid, p_name text) returns public.menu_import_items language sql stable security definer as
  $$ select * from public.menu_import_items where import_id = p_import and name = p_name order by row_number limit 1 $$;
create function test.mi_prod(p_tenant uuid, p_name text) returns public.products language sql stable security definer as
  $$ select * from public.products where tenant_id = p_tenant and name = p_name $$;
create function test.mi_count(p_tenant uuid) returns bigint language sql stable security definer as
  $$ select count(*) from public.products where tenant_id = p_tenant $$;
create function test.mi_cats(p_tenant uuid) returns text language sql stable security definer as
  $$ select string_agg(name, ',' order by sort_order, name) from public.categories where tenant_id = p_tenant $$;
create function test.mi_import(p_import uuid) returns public.menu_imports language sql stable security definer as
  $$ select * from public.menu_imports where id = p_import $$;
grant execute on all functions in schema test to anon, authenticated;

insert into test.ctx select 'mi_others',
  md5(coalesce(string_agg(row_to_json(p)::text, ',' order by p.id), '')) from public.products p;
insert into test.ctx select 'mi_others_cat',
  md5(coalesce(string_agg(row_to_json(c)::text, ',' order by c.id), '')) from public.categories c;

-- ===========================================================================
-- Preparação: loja T (pro) com cardápio existente e um pedido; loja O de outro dono
-- ===========================================================================
call test.login('mi.owner@t.local');
insert into test.ctx values ('mi_T', public.create_tenant('Importa Teste', 'importa-teste-mi', '41999992001', 'pro', 'pizzaria')::text);
call test.login('mi.other@t.local');
insert into test.ctx values ('mi_O', public.create_tenant('Outra Importa', 'outra-importa-mi', '41999992002', 'pro', 'restaurante')::text);
call test.su();
update public.tenant_settings set storefront_published = true, accepts_pickup = true, payment_methods = '{pix}'
 where tenant_id in (test.get('mi_T')::uuid, test.get('mi_O')::uuid);
call test.login('mi.owner@t.local');
select public.add_member(test.get('mi_T')::uuid, 'mi.manager@t.local',
       (select id from public.roles where tenant_id = test.get('mi_T')::uuid and key = 'manager'), 'Gerente');
select public.add_member(test.get('mi_T')::uuid, 'mi.attendant@t.local',
       (select id from public.roles where tenant_id = test.get('mi_T')::uuid and key = 'attendant'), 'Atendente');
insert into public.categories(tenant_id, name, sort_order, is_active) values
  (test.get('mi_T')::uuid, 'Pizzas Salgadas', 10, true), (test.get('mi_T')::uuid, 'Sobremesas', 20, false);
insert into public.products(tenant_id, category_id, name, price, is_active, sort_order) values
  (test.get('mi_T')::uuid, (select id from public.categories where tenant_id = test.get('mi_T')::uuid and name = 'Pizzas Salgadas'), 'Calabresa', 40, true, 10),
  (test.get('mi_T')::uuid, null, 'Pudim de Leite', 12, false, 10);
call test.anon();
insert into test.ctx values ('mi_order', public.place_order('importa-teste-mi', 'Ana', '41970006666', 'pickup', 'pix',
  jsonb_build_array(jsonb_build_object('product_id', (test.mi_prod(test.get('mi_T')::uuid, 'Calabresa')).id, 'quantity', 1)))->>'order_id');
call test.su();
insert into test.ctx select 'mi_order_items', md5(string_agg(row_to_json(i)::text, ',' order by i.id))
  from public.order_items i where i.order_id = test.get('mi_order')::uuid;
insert into test.ctx select 'mi_T_before', md5(string_agg(row_to_json(p)::text, ',' order by p.id))
  from public.products p where p.tenant_id = test.get('mi_T')::uuid;

-- a planilha de teste: formatos de preço, acento/caixa, duplicados, linha sem nome, sem preço, inválido
insert into test.ctx values ('mi_rows', $j$[
  {"category":"Pizzas salgadas","name":"  CALABRESA ","price":"R$ 45,90"},
  {"category":"Pizzas Salgadas","name":"Portuguesa","description":"Presunto, ovo e cebola","price":"52,5"},
  {"category":"Bebidas","name":"Refrigerante 2L","description":"Garrafa","price":12},
  {"category":"Bebidas","name":"Água sem gás","price":"4.50"},
  {"category":"bebidas","name":"agua sem gas","price":"5"},
  {"category":"Sobremesas","name":"Pudim de leite","price":"1.234,00"},
  {"category":"Sobremesas","name":"Mousse","price":""},
  {"category":"Sobremesas","name":"Brigadeiro","price":"abc"},
  {"category":"Combos","name":"","price":"10"},
  {"category":"Combos","name":"Combo\u0007 Família","price":"89,90"}
]$j$);

-- ===========================================================================
-- 1. Permissões e isolamento
-- ===========================================================================
call test.anon();
select test.fails('visitante não cria importação',
  format($$select public.create_menu_import(%L, 'csv', 'menu.csv', %L)$$, test.get('mi_T'), test.get('mi_rows')), '42501');
call test.login('mi.attendant@t.local');
select test.fails('atendente (sem products.create) não cria importação',
  format($$select public.create_menu_import(%L, 'csv', 'menu.csv', %L)$$, test.get('mi_T'), test.get('mi_rows')), '42501');
call test.login('mi.other@t.local');
select test.fails('dono de outra loja não cria importação nesta loja',
  format($$select public.create_menu_import(%L, 'csv', 'menu.csv', %L)$$, test.get('mi_T'), test.get('mi_rows')), '42501');
call test.login('mi.owner@t.local');
select test.fails('formato desconhecido recusado',
  format($$select public.create_menu_import(%L, 'pdf', 'menu.pdf', %L)$$, test.get('mi_T'), test.get('mi_rows')), '22023');
select test.fails('planilha vazia recusada',
  format($$select public.create_menu_import(%L, 'csv', 'menu.csv', '[]')$$, test.get('mi_T')), '22023');
select test.fails('mais de 1.000 linhas recusado',
  format($$select public.create_menu_import(%L, 'csv', 'menu.csv', %L)$$, test.get('mi_T'),
         (select jsonb_agg(jsonb_build_object('name', 'P' || g, 'price', 1)) from generate_series(1, 1001) g)), '22023');
select test.fails('linha que não é objeto recusada',
  format($$select public.create_menu_import(%L, 'csv', 'menu.csv', '["x"]')$$, test.get('mi_T')), '22023');
select test.fails('nenhuma linha com nome recusada',
  format($$select public.create_menu_import(%L, 'csv', 'menu.csv', '[{"name":"  ","price":1}]')$$, test.get('mi_T')), '22023');

-- ===========================================================================
-- 2. Rascunho: nada é gravado no cardápio; servidor interpreta e marca pendências
-- ===========================================================================
call test.login('mi.manager@t.local');
insert into test.ctx values ('mi_I', public.create_menu_import(test.get('mi_T')::uuid, 'csv', 'C:\fakepath\Cardápio Novo.csv', test.get('mi_rows')::jsonb)::text);
call test.su();
select test.ok('rascunho não altera produtos nem categorias',
  (select md5(string_agg(row_to_json(p)::text, ',' order by p.id)) from public.products p where p.tenant_id = test.get('mi_T')::uuid) = test.get('mi_T_before')
  and test.mi_cats(test.get('mi_T')::uuid) = 'Pizzas Salgadas,Sobremesas');
select test.ok('nome do arquivo sem caminho', (test.mi_import(test.get('mi_I')::uuid)).file_name = 'Cardápio Novo.csv');
select test.ok('linha sem nome descartada (10 linhas, 9 itens)',
  (test.mi_import(test.get('mi_I')::uuid)).total_rows = 10 and (test.mi_import(test.get('mi_I')::uuid)).skipped_rows = 1
  and (select count(*) from test.mi_items(test.get('mi_I')::uuid)) = 9);
select test.ok('preços: "R$ 45,90", "52,5", 12, "4.50", "5", "1.234,00"',
  (test.mi_item(test.get('mi_I')::uuid, 'CALABRESA')).price = 45.90
  and (test.mi_item(test.get('mi_I')::uuid, 'Portuguesa')).price = 52.50
  and (test.mi_item(test.get('mi_I')::uuid, 'Refrigerante 2L')).price = 12
  and (test.mi_item(test.get('mi_I')::uuid, 'Água sem gás')).price = 4.50
  and (test.mi_item(test.get('mi_I')::uuid, 'agua sem gas')).price = 5
  and (test.mi_item(test.get('mi_I')::uuid, 'Pudim de leite')).price = 1234.00);
select test.ok('texto limpo: espaços aparados e caractere de controle removido',
  (select count(*) from test.mi_items(test.get('mi_I')::uuid) where name in ('CALABRESA', 'Combo Família')) = 2);
select test.ok('sem preço e preço inválido ficam vazios e marcados',
  (test.mi_item(test.get('mi_I')::uuid, 'Mousse')).price is null and (test.mi_item(test.get('mi_I')::uuid, 'Mousse')).issues = '{missing_price}'
  and (test.mi_item(test.get('mi_I')::uuid, 'Brigadeiro')).price is null and (test.mi_item(test.get('mi_I')::uuid, 'Brigadeiro')).issues = '{invalid_price}');
select test.ok('duplicado de produto existente (caixa/espaços) → ignorar',
  (test.mi_item(test.get('mi_I')::uuid, 'CALABRESA')).duplicate_of = (test.mi_prod(test.get('mi_T')::uuid, 'Calabresa')).id
  and (test.mi_item(test.get('mi_I')::uuid, 'CALABRESA')).decision = 'skip');
select test.ok('duplicado de produto INATIVO também é detectado',
  (test.mi_item(test.get('mi_I')::uuid, 'Pudim de leite')).duplicate_of = (test.mi_prod(test.get('mi_T')::uuid, 'Pudim de Leite')).id
  and (test.mi_item(test.get('mi_I')::uuid, 'Pudim de leite')).decision = 'skip');
select test.ok('duplicado dentro do arquivo (acento) → só a 2ª ocorrência é ignorada',
  (test.mi_item(test.get('mi_I')::uuid, 'Água sem gás')).decision = 'create'
  and (test.mi_item(test.get('mi_I')::uuid, 'agua sem gas')).duplicate_in_file
  and (test.mi_item(test.get('mi_I')::uuid, 'agua sem gas')).decision = 'skip');
call test.login('mi.manager@t.local');
select test.ok('resumo: 6 a criar, 3 ignorados, 2 sem preço, 2 categorias novas, não pronto',
  public.menu_import_summary(test.get('mi_I')::uuid) @> '{"create":6,"update":0,"skip":3,"missing_price":2,"new_categories":2,"ready":false,"fits_products":true}'::jsonb);
select test.fails('não aplica com produto sem preço',
  format($$select public.apply_menu_import(%L)$$, test.get('mi_I')), '22023');

-- isolamento: a outra loja não vê nem mexe no rascunho
call test.login('mi.other@t.local');
select test.ok('outra loja não lê o rascunho (RLS)',
  not exists (select 1 from public.menu_imports where id = test.get('mi_I')::uuid)
  and not exists (select 1 from public.menu_import_items where import_id = test.get('mi_I')::uuid));
select test.fails('outra loja não edita item', format($$select public.update_menu_import_item(%L, '{"price":"1"}')$$,
  (test.mi_item(test.get('mi_I')::uuid, 'Mousse')).id), '42501');
select test.fails('outra loja não vê o resumo', format($$select public.menu_import_summary(%L)$$, test.get('mi_I')), '42501');
select test.fails('outra loja não aplica', format($$select public.apply_menu_import(%L)$$, test.get('mi_I')), '42501');
select test.fails('outra loja não cancela', format($$select public.cancel_menu_import(%L)$$, test.get('mi_I')), '42501');
call test.login('mi.attendant@t.local');
select test.ok('atendente não lê rascunhos', not exists (select 1 from public.menu_imports where id = test.get('mi_I')::uuid));
call test.login('mi.manager@t.local');
select test.fails('escrita direta na tabela de rascunho é bloqueada',
  format($$update public.menu_import_items set price = 1 where import_id = %L$$, test.get('mi_I')));
select test.fails('inserir item direto é bloqueado',
  format($$insert into public.menu_import_items(tenant_id, import_id, row_number, name) values (%L, %L, 99, 'X')$$, test.get('mi_T'), test.get('mi_I')));

-- ===========================================================================
-- 3. Revisão
-- ===========================================================================
select test.ok('informar preço do Mousse ("18,00")',
  (public.update_menu_import_item((test.mi_item(test.get('mi_I')::uuid, 'Mousse')).id, '{"price":"18,00"}')->>'price')::numeric = 18);
select test.fails('preço inválido na revisão é recusado',
  format($$select public.update_menu_import_item(%L, '{"price":"-3"}')$$, (test.mi_item(test.get('mi_I')::uuid, 'Brigadeiro')).id), '22023');
select test.ok('Brigadeiro: ignorar',
  public.update_menu_import_item((test.mi_item(test.get('mi_I')::uuid, 'Brigadeiro')).id, '{"decision":"skip"}')->>'decision' = 'skip');
select test.fails('"atualizar preço" só para quem já existe',
  format($$select public.update_menu_import_item(%L, '{"decision":"update"}')$$, (test.mi_item(test.get('mi_I')::uuid, 'Portuguesa')).id), '22023');
select test.ok('CALABRESA: atualizar preço do existente',
  public.update_menu_import_item((test.mi_item(test.get('mi_I')::uuid, 'CALABRESA')).id, '{"decision":"update"}')->>'decision' = 'update');
select test.ok('Pudim: criar mesmo assim (duplicado confirmado)',
  (public.update_menu_import_item((test.mi_item(test.get('mi_I')::uuid, 'Pudim de leite')).id, '{"decision":"create","price":"14,5"}')->>'allow_duplicate')::boolean);
select test.fails('decisão inválida', format($$select public.update_menu_import_item(%L, '{"decision":"delete"}')$$,
  (test.mi_item(test.get('mi_I')::uuid, 'Mousse')).id), '22023');
select test.ok('resumo pronto: 6 criar, 1 atualizar, 2 ignorar',
  public.menu_import_summary(test.get('mi_I')::uuid) @> '{"create":6,"skip":2,"update":1,"skip":2,"missing_price":0,"unconfirmed_duplicates":0,"ready":true}'::jsonb);

-- produto cadastrado por outra pessoa durante a revisão: a aplicação pede nova revisão
call test.login('mi.owner@t.local');
insert into public.products(tenant_id, name, price) values (test.get('mi_T')::uuid, 'PORTUGUESA', 50);
call test.login('mi.manager@t.local');
select test.fails('cardápio mudou (novo duplicado) → recusa e nada é aplicado',
  format($$select public.apply_menu_import(%L)$$, test.get('mi_I')), '40001');
select test.ok('resumo passa a mostrar o duplicado não confirmado',
  (public.menu_import_summary(test.get('mi_I')::uuid)->>'unconfirmed_duplicates')::int = 1);
select test.ok('Portuguesa: ignorar',
  public.update_menu_import_item((test.mi_item(test.get('mi_I')::uuid, 'Portuguesa')).id, '{"decision":"skip"}')->>'decision' = 'skip');

-- ===========================================================================
-- 4. Aplicação
-- ===========================================================================
insert into test.ctx values ('mi_count_before', test.mi_count(test.get('mi_T')::uuid)::text);
insert into test.ctx values ('mi_res', public.apply_menu_import(test.get('mi_I')::uuid, false)::text);
call test.su();
select test.ok('resultado: 5 criados, 1 preço atualizado, 3 ignorados, 2 categorias novas',
  test.get('mi_res')::jsonb @> '{"created":5,"updated":1,"skipped":3,"categories_created":2,"activated":false}'::jsonb);
select test.ok('produtos criados = antes + 5', test.mi_count(test.get('mi_T')::uuid) = test.get('mi_count_before')::int + 5);
select test.ok('criados desativados, como escolhido', not (test.mi_prod(test.get('mi_T')::uuid, 'Refrigerante 2L')).is_active
  and not (test.mi_prod(test.get('mi_T')::uuid, 'Mousse')).is_active);
select test.ok('categorias reaproveitadas pelo nome (inclusive a oculta) e novas no fim',
  test.mi_cats(test.get('mi_T')::uuid) = 'Pizzas Salgadas,Sobremesas,Bebidas,Combos'
  and (test.mi_prod(test.get('mi_T')::uuid, 'Mousse')).category_id = (select id from public.categories where tenant_id = test.get('mi_T')::uuid and name = 'Sobremesas'));
select test.ok('Calabresa existente: só o preço mudou (40 → 45,90), resto igual',
  (test.mi_prod(test.get('mi_T')::uuid, 'Calabresa')).price = 45.90 and (test.mi_prod(test.get('mi_T')::uuid, 'Calabresa')).is_active
  and (test.mi_prod(test.get('mi_T')::uuid, 'Calabresa')).sort_order = 10);
select test.ok('Pudim existente intacto e o novo criado à parte',
  (test.mi_prod(test.get('mi_T')::uuid, 'Pudim de Leite')).price = 12
  and (test.mi_prod(test.get('mi_T')::uuid, 'Pudim de leite')).price = 14.50);
select test.ok('ignorados não foram criados', test.mi_prod(test.get('mi_T')::uuid, 'Brigadeiro') is null
  and (select count(*) from public.products where tenant_id = test.get('mi_T')::uuid and name in ('Portuguesa','agua sem gas')) = 0);
select test.ok('ordem: na ordem da planilha, no fim da categoria',
  (select string_agg(name, ',' order by sort_order) from public.products
    where category_id = (select id from public.categories where tenant_id = test.get('mi_T')::uuid and name = 'Bebidas')) = 'Refrigerante 2L,Água sem gás');
select test.ok('descrição importada; item ignorado não deixa rastro',
  (test.mi_prod(test.get('mi_T')::uuid, 'Refrigerante 2L')).description = 'Garrafa'
  and (select count(*) from public.products where tenant_id = test.get('mi_T')::uuid and description = 'Presunto, ovo e cebola') = 0);
select test.ok('pedido antigo intacto',
  (select md5(string_agg(row_to_json(i)::text, ',' order by i.id)) from public.order_items i where i.order_id = test.get('mi_order')::uuid) = test.get('mi_order_items'));
select test.ok('importação marcada como aplicada, com auditoria',
  (test.mi_import(test.get('mi_I')::uuid)).status = 'applied'
  and (select count(*) from public.audit_logs where entity = 'menu_imports' and entity_id = test.get('mi_I') and action in ('import_created','import_applied')) = 2);
select test.ok('contador de uso do plano acompanha', (select current_value from public.usage_counters
  where tenant_id = test.get('mi_T')::uuid and limit_key = 'max_products') = test.mi_count(test.get('mi_T')::uuid));
call test.login('mi.manager@t.local');
select test.fails('não aplica duas vezes', format($$select public.apply_menu_import(%L)$$, test.get('mi_I')), '22023');
select test.fails('não edita depois de aplicada', format($$select public.update_menu_import_item(%L, '{"price":"1"}')$$,
  (test.mi_item(test.get('mi_I')::uuid, 'Mousse')).id), '22023');
select test.fails('não cancela depois de aplicada', format($$select public.cancel_menu_import(%L)$$, test.get('mi_I')), '22023');

-- ===========================================================================
-- 5. Limite do plano: tudo ou nada
-- ===========================================================================
call test.login('mi.full@t.local');
insert into test.ctx values ('mi_F', public.create_tenant('Loja Cheia', 'loja-cheia-mi', '41999992003', 'basic', 'outro')::text);
call test.su();
insert into public.products(tenant_id, name, price)
  select test.get('mi_F')::uuid, 'Produto ' || g, 10 from generate_series(1, private.limit_of(test.get('mi_F')::uuid, 'max_products') - 1) g;
insert into test.ctx values ('mi_F_count', test.mi_count(test.get('mi_F')::uuid)::text);
call test.login('mi.full@t.local');
insert into test.ctx values ('mi_FI', public.create_menu_import(test.get('mi_F')::uuid, 'xlsx', 'menu.xlsx',
  '[{"category":"Nova","name":"Item A","price":10},{"category":"Nova","name":"Item B","price":11}]')::text);
select test.ok('resumo avisa que não cabe no plano (falta 1 vaga para 2 itens)',
  public.menu_import_summary(test.get('mi_FI')::uuid) @> '{"create":2,"fits_products":false,"ready":false}'::jsonb);
select test.fails('aplicar acima do limite é recusado', format($$select public.apply_menu_import(%L)$$, test.get('mi_FI')), 'P0402');
call test.su();
select test.ok('nada foi aplicado (nem a categoria)', test.mi_count(test.get('mi_F')::uuid) = test.get('mi_F_count')::int
  and test.mi_cats(test.get('mi_F')::uuid) is null and (test.mi_import(test.get('mi_FI')::uuid)).status = 'review');
call test.login('mi.full@t.local');
select public.update_menu_import_item((test.mi_item(test.get('mi_FI')::uuid, 'Item B')).id, '{"decision":"skip"}');
select test.ok('desmarcando um item, cabe e aplica',
  (public.apply_menu_import(test.get('mi_FI')::uuid)->>'created')::int = 1);

-- ===========================================================================
-- 6. Cancelar, limites de uso, loja suspensa
-- ===========================================================================
call test.login('mi.owner@t.local');
insert into test.ctx values ('mi_C', public.create_menu_import(test.get('mi_T')::uuid, 'csv', 'x.csv', '[{"name":"Temporário","price":1}]')::text);
select test.ok('cancelar', public.cancel_menu_import(test.get('mi_C')::uuid) = '{"cancelled":true}'::jsonb);
call test.su();
select test.ok('cancelada não cria nada', test.mi_prod(test.get('mi_T')::uuid, 'Temporário') is null
  and (test.mi_import(test.get('mi_C')::uuid)).status = 'cancelled');
call test.login('mi.owner@t.local');
select public.create_menu_import(test.get('mi_T')::uuid, 'csv', 'x.csv', '[{"name":"R1","price":1}]') from generate_series(1, 5);
select test.fails('no máximo 5 importações em revisão ao mesmo tempo',
  format($$select public.create_menu_import(%L, 'csv', 'x.csv', '[{"name":"R6","price":1}]')$$, test.get('mi_T')), 'P0429');
call test.su();
update public.menu_imports set created_at = now() - interval '8 days'
 where tenant_id = test.get('mi_T')::uuid and status = 'review';
call test.login('mi.owner@t.local');
select test.ok('rascunhos com mais de 7 dias expiram e liberam novas importações',
  public.create_menu_import(test.get('mi_T')::uuid, 'csv', 'x.csv', '[{"name":"R7","price":1}]') is not null);
call test.su();
select test.ok('os expirados ficaram cancelados (não aplicados)',
  (select count(*) from public.menu_imports where tenant_id = test.get('mi_T')::uuid and result->>'reason' = 'expired') = 5
  and test.mi_prod(test.get('mi_T')::uuid, 'R1') is null);
call test.login('platform@t.local');
update public.tenants set status = 'suspended' where id = test.get('mi_T')::uuid;
call test.login('mi.owner@t.local');
select test.fails('loja suspensa não importa',
  format($$select public.create_menu_import(%L, 'csv', 'x.csv', '[{"name":"S","price":1}]')$$, test.get('mi_T')), 'P0403');
call test.login('platform@t.local');
update public.tenants set status = 'active' where id = test.get('mi_T')::uuid;
call test.su();

select test.ok('produtos e categorias das outras lojas intactos',
  (select md5(coalesce(string_agg(row_to_json(p)::text, ',' order by p.id), '')) from public.products p
    where p.tenant_id not in (test.get('mi_T')::uuid, test.get('mi_O')::uuid, test.get('mi_F')::uuid)) = test.get('mi_others')
  and (select md5(coalesce(string_agg(row_to_json(c)::text, ',' order by c.id), '')) from public.categories c
    where c.tenant_id not in (test.get('mi_T')::uuid, test.get('mi_O')::uuid, test.get('mi_F')::uuid)) = test.get('mi_others_cat'));
select test.ok('anon sem acesso às funções e tabelas novas',
  not has_function_privilege('anon', 'public.create_menu_import(uuid, text, text, jsonb)', 'execute')
  and not has_function_privilege('anon', 'public.apply_menu_import(uuid, boolean)', 'execute')
  and not has_table_privilege('anon', 'public.menu_imports', 'select')
  and not has_table_privilege('authenticated', 'public.menu_import_items', 'update')
  and not has_function_privilege('authenticated', 'private.parse_price(jsonb)', 'execute'));

select count(*) from test.results;
