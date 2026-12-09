-- =============================================================================
-- ORDENA — Cardápio: edição em massa e reordenação (migration 0024, etapa 6).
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
    raise exception 'ABORTADO: 60_menu_bulk.sql só roda no banco local descartável (dados reais detectados)';
  end if;
end $$;

insert into auth.users(email) values ('mb.owner@t.local'), ('mb.manager@t.local'), ('mb.attendant@t.local'), ('mb.other@t.local');
create function test.mb_prod(p_name text) returns public.products language sql stable security definer as
  $$ select * from public.products where tenant_id = test.get('mb_T')::uuid and name = p_name $$;
create function test.mb_pid(p_name text) returns uuid language sql stable security definer as
  $$ select id from public.products where tenant_id = test.get('mb_T')::uuid and name = p_name $$;
create function test.mb_cid(p_name text) returns uuid language sql stable security definer as
  $$ select id from public.categories where tenant_id = test.get('mb_T')::uuid and name = p_name $$;
create function test.mb_names(p_cat text) returns text language sql stable security definer as
  $$ select string_agg(name, ',' order by sort_order, name) from public.products
      where tenant_id = test.get('mb_T')::uuid and category_id is not distinct from test.mb_cid(p_cat) $$;
create function test.mb_audit() returns bigint language sql stable security definer as
  $$ select count(*) from public.audit_logs where tenant_id = test.get('mb_T')::uuid and action in ('bulk_update','reorder') $$;
grant execute on all functions in schema test to anon, authenticated;

-- fotografia de todas as outras lojas: nada fora da loja de teste pode mudar
insert into test.ctx select 'mb_others',
  md5(coalesce(string_agg(row_to_json(p)::text, ',' order by p.id), '')) from public.products p;
insert into test.ctx select 'mb_others_cat',
  md5(coalesce(string_agg(row_to_json(c)::text, ',' order by c.id), '')) from public.categories c;

-- ===========================================================================
-- Preparação: loja T (dono, gerente, atendente) e loja O de outro dono
-- ===========================================================================
call test.login('mb.owner@t.local');
insert into test.ctx values ('mb_T', public.create_tenant('Cardápio Massa', 'cardapio-massa-mb', '41999991001', 'pro', 'pizzaria')::text);
call test.login('mb.other@t.local');
insert into test.ctx values ('mb_O', public.create_tenant('Outra Loja', 'outra-loja-mb', '41999991002', 'pro', 'hamburgueria')::text);
call test.su();
update public.tenant_settings set storefront_published = true, accepts_pickup = true, payment_methods = '{pix}'
 where tenant_id in (test.get('mb_T')::uuid, test.get('mb_O')::uuid);
call test.login('mb.owner@t.local');
select public.add_member(test.get('mb_T')::uuid, 'mb.manager@t.local',
       (select id from public.roles where tenant_id = test.get('mb_T')::uuid and key = 'manager'), 'Gerente');
select public.add_member(test.get('mb_T')::uuid, 'mb.attendant@t.local',
       (select id from public.roles where tenant_id = test.get('mb_T')::uuid and key = 'attendant'), 'Atendente');
insert into public.categories(tenant_id, name) values
  (test.get('mb_T')::uuid, 'Pizzas'), (test.get('mb_T')::uuid, 'Bebidas'), (test.get('mb_T')::uuid, 'Doces');
insert into public.products(tenant_id, category_id, name, price) values
  (test.get('mb_T')::uuid, test.mb_cid('Pizzas'), 'Calabresa', 40.00),
  (test.get('mb_T')::uuid, test.mb_cid('Pizzas'), 'Margherita', 45.50),
  (test.get('mb_T')::uuid, test.mb_cid('Pizzas'), 'Portuguesa', 47.90),
  (test.get('mb_T')::uuid, test.mb_cid('Bebidas'), 'Refrigerante', 6.00),
  (test.get('mb_T')::uuid, test.mb_cid('Bebidas'), 'Suco', 9.99);
call test.login('mb.other@t.local');
insert into public.products(tenant_id, name, price) values (test.get('mb_O')::uuid, 'Produto da Outra', 20);
call test.su();
insert into test.ctx select 'mb_PO', id::text from public.products where tenant_id = test.get('mb_O')::uuid;
insert into test.ctx select 'mb_PO_row', md5(row_to_json(p)::text) from public.products p where tenant_id = test.get('mb_O')::uuid;

-- um pedido antigo com a Calabresa, para provar que o histórico não muda
call test.anon();
insert into test.ctx values ('mb_order', public.place_order('cardapio-massa-mb', 'Ana', '41970004444', 'pickup', 'pix',
  jsonb_build_array(jsonb_build_object('product_id', test.mb_pid('Calabresa'), 'quantity', 2)))->>'order_id');
call test.su();
insert into test.ctx select 'mb_order_items', md5(string_agg(row_to_json(i)::text, ',' order by i.id))
  from public.order_items i where i.order_id = test.get('mb_order')::uuid;
insert into test.ctx select 'mb_token', public_token::text from public.orders where id = test.get('mb_order')::uuid;
insert into test.ctx select 'mb_order_row', md5(row_to_json(o)::text) from public.orders o where o.id = test.get('mb_order')::uuid;

-- ===========================================================================
-- 1. Permissões e isolamento
-- ===========================================================================
call test.anon();
select test.fails('visitante não usa edição em massa',
  format($$select public.bulk_update_products(%L, array[%L]::uuid[], 'deactivate')$$, test.get('mb_T'), test.mb_pid('Calabresa')), '42501');
select test.fails('visitante não reordena categorias',
  format($$select public.reorder_categories(%L, array[%L]::uuid[])$$, test.get('mb_T'), test.mb_cid('Pizzas')), '42501');
call test.login('mb.attendant@t.local');
select test.fails('atendente (só products.view) não usa edição em massa',
  format($$select public.bulk_update_products(%L, array[%L]::uuid[], 'deactivate')$$, test.get('mb_T'), test.mb_pid('Calabresa')), '42501');
select test.fails('atendente não reordena produtos',
  format($$select public.reorder_products(%L, %L, array[%L,%L,%L]::uuid[])$$, test.get('mb_T'), test.mb_cid('Pizzas'),
         test.mb_pid('Portuguesa'), test.mb_pid('Margherita'), test.mb_pid('Calabresa')), '42501');
select test.fails('atendente não vê prévia de preço',
  format($$select public.bulk_update_products(%L, array[%L]::uuid[], 'price', '{"mode":"percent","value":10}', true)$$,
         test.get('mb_T'), test.mb_pid('Calabresa')), '42501');
call test.login('mb.other@t.local');
select test.fails('dono de outra loja não altera produtos desta loja',
  format($$select public.bulk_update_products(%L, array[%L]::uuid[], 'deactivate')$$, test.get('mb_T'), test.mb_pid('Calabresa')), '42501');
select test.fails('dono de outra loja não altera produto alheio passando o id da própria loja',
  format($$select public.bulk_update_products(%L, array[%L]::uuid[], 'deactivate')$$, test.get('mb_O'), test.mb_pid('Calabresa')), '22023');
call test.login('mb.owner@t.local');
select test.fails('produto de outra loja no meio da seleção: nada é aplicado',
  format($$select public.bulk_update_products(%L, array[%L,%L]::uuid[], 'deactivate')$$,
         test.get('mb_T'), test.mb_pid('Calabresa'), test.get('mb_PO')), '22023');
select test.ok('seleção recusada não alterou nenhum produto',
  (select bool_and(is_active) from public.products where tenant_id = test.get('mb_T')::uuid));
call test.su();
select test.ok('produto da outra loja intacto',
  (select md5(row_to_json(p)::text) from public.products p where id = test.get('mb_PO')::uuid) = test.get('mb_PO_row'));
call test.login('mb.owner@t.local');
select test.fails('mover para categoria inexistente é recusado',
  format($$select public.bulk_update_products(%L, array[%L]::uuid[], 'move', '{"category_id":"%s"}')$$,
         test.get('mb_T'), test.mb_pid('Suco'), gen_random_uuid()), '22023');
select test.fails('ação desconhecida (ex.: excluir) é recusada',
  format($$select public.bulk_update_products(%L, array[%L]::uuid[], 'delete')$$, test.get('mb_T'), test.mb_pid('Suco')), '22023');
select test.fails('seleção vazia é recusada',
  format($$select public.bulk_update_products(%L, '{}'::uuid[], 'activate')$$, test.get('mb_T')), '22023');

-- ===========================================================================
-- 2. Desativar/ativar, destacar e mover (gerente, com products.edit)
-- ===========================================================================
call test.login('mb.manager@t.local');
select test.ok('gerente desativa 2 produtos',
  public.bulk_update_products(test.get('mb_T')::uuid, array[test.mb_pid('Calabresa'), test.mb_pid('Suco')], 'deactivate')
  = '{"selected":2,"changed":2}'::jsonb);
select test.ok('repetir a mesma ação não muda nada',
  public.bulk_update_products(test.get('mb_T')::uuid, array[test.mb_pid('Calabresa'), test.mb_pid('Suco')], 'deactivate')
  = '{"selected":2,"changed":0}'::jsonb);
call test.su();
select test.ok('desativados continuam cadastrados (não excluídos)',
  (select count(*) from public.products where tenant_id = test.get('mb_T')::uuid) = 5
  and not (test.mb_prod('Calabresa')).is_active and not (test.mb_prod('Suco')).is_active);
select test.ok('pedido antigo intacto (itens e pedido) após desativar',
  (select md5(string_agg(row_to_json(i)::text, ',' order by i.id)) from public.order_items i where i.order_id = test.get('mb_order')::uuid) = test.get('mb_order_items')
  and (select md5(row_to_json(o)::text) from public.orders o where o.id = test.get('mb_order')::uuid) = test.get('mb_order_row'));
call test.anon();
select test.ok('loja pública não mostra os desativados',
  not exists (select 1 from jsonb_array_elements(public.get_storefront('cardapio-massa-mb')->'products') e
               where e->>'name' in ('Calabresa','Suco'))
  and jsonb_array_length(public.get_storefront('cardapio-massa-mb')->'products') = 3);
select test.fails('produto desativado não entra em pedido novo',
  format($$select public.place_order('cardapio-massa-mb', 'Bia', '41970005555', 'pickup', 'pix', '[{"product_id":"%s","quantity":1}]')$$,
         test.mb_pid('Calabresa')));
select test.ok('pedido antigo continua abrindo pelo link do cliente, com o total de antes (R$ 80,00)',
  (public.get_order_public(test.get('mb_token')::uuid)->>'total')::numeric = 80.00);
call test.login('mb.manager@t.local');
select test.ok('reativar',
  (public.bulk_update_products(test.get('mb_T')::uuid, array[test.mb_pid('Calabresa'), test.mb_pid('Suco')], 'activate')->>'changed')::int = 2);
select test.ok('destacar',
  (public.bulk_update_products(test.get('mb_T')::uuid, array[test.mb_pid('Margherita')], 'feature')->>'changed')::int = 1);
call test.su();
select test.ok('destaque gravado', (test.mb_prod('Margherita')).is_featured and not (test.mb_prod('Calabresa')).is_featured);
call test.login('mb.manager@t.local');
select test.ok('tirar destaque',
  (public.bulk_update_products(test.get('mb_T')::uuid, array[test.mb_pid('Margherita')], 'unfeature')->>'changed')::int = 1);
select test.ok('mover 2 bebidas para Doces',
  (public.bulk_update_products(test.get('mb_T')::uuid, array[test.mb_pid('Refrigerante'), test.mb_pid('Suco')], 'move',
     jsonb_build_object('category_id', test.mb_cid('Doces')))->>'changed')::int = 2);
call test.su();
select test.ok('movidos para Doces, na mesma ordem relativa', test.mb_names('Doces') = 'Refrigerante,Suco' and test.mb_names('Bebidas') is null);
call test.login('mb.manager@t.local');
select test.ok('mover para "sem categoria"',
  (public.bulk_update_products(test.get('mb_T')::uuid, array[test.mb_pid('Suco')], 'move', '{"category_id":null}')->>'changed')::int = 1);
select test.ok('e de volta para Bebidas',
  (public.bulk_update_products(test.get('mb_T')::uuid, array[test.mb_pid('Refrigerante'), test.mb_pid('Suco')], 'move',
     jsonb_build_object('category_id', test.mb_cid('Bebidas')))->>'changed')::int = 2);
call test.su();
select test.ok('movido para o fim da categoria de destino', test.mb_names('Bebidas') = 'Refrigerante,Suco' and test.mb_names('Doces') is null);

-- ===========================================================================
-- 3. Preço: prévia no servidor e aplicação
-- ===========================================================================
call test.login('mb.owner@t.local');
insert into test.ctx values ('mb_prev', public.bulk_update_products(test.get('mb_T')::uuid,
  array[test.mb_pid('Calabresa'), test.mb_pid('Margherita'), test.mb_pid('Portuguesa')], 'price', '{"mode":"percent","value":10}', true)::text);
call test.su();
select test.ok('prévia +10%: 44,00 / 50,05 / 52,69 (arredondado a centavos)',
  (select string_agg(e->>'name' || '=' || (e->>'new_price'), ',' order by e->>'name') from jsonb_array_elements(test.get('mb_prev')::jsonb->'items') e)
  = 'Calabresa=44.00,Margherita=50.05,Portuguesa=52.69');
select test.ok('prévia não grava nada', (test.mb_prod('Calabresa')).price = 40.00 and (test.mb_prod('Margherita')).price = 45.50);
call test.login('mb.owner@t.local');
select test.fails('desconto que deixaria preço negativo é recusado (nada é aplicado)',
  format($$select public.bulk_update_products(%L, array[%L,%L]::uuid[], 'price', '{"mode":"amount","value":-7}')$$,
         test.get('mb_T'), test.mb_pid('Refrigerante'), test.mb_pid('Suco')), '22023');
select test.fails('percentual fora da faixa é recusado',
  format($$select public.bulk_update_products(%L, array[%L]::uuid[], 'price', '{"mode":"percent","value":-95}')$$,
         test.get('mb_T'), test.mb_pid('Suco')), '22023');
select test.fails('valor não numérico é recusado',
  format($$select public.bulk_update_products(%L, array[%L]::uuid[], 'price', '{"mode":"percent","value":"abc"}')$$,
         test.get('mb_T'), test.mb_pid('Suco')), '22023');
select test.ok('aplicar +10% nas pizzas',
  (public.bulk_update_products(test.get('mb_T')::uuid,
     array[test.mb_pid('Calabresa'), test.mb_pid('Margherita'), test.mb_pid('Portuguesa')], 'price', '{"mode":"percent","value":10}')->>'changed')::int = 3);
select test.ok('somar R$ 1,00 nas bebidas',
  (public.bulk_update_products(test.get('mb_T')::uuid, array[test.mb_pid('Refrigerante'), test.mb_pid('Suco')], 'price',
     '{"mode":"amount","value":1}')->>'changed')::int = 2);
call test.su();
select test.ok('preços gravados iguais à prévia',
  (test.mb_prod('Calabresa')).price = 44.00 and (test.mb_prod('Margherita')).price = 50.05 and (test.mb_prod('Portuguesa')).price = 52.69
  and (test.mb_prod('Refrigerante')).price = 7.00 and (test.mb_prod('Suco')).price = 10.99);
select test.ok('pedido antigo mantém o preço da época',
  (select md5(string_agg(row_to_json(i)::text, ',' order by i.id)) from public.order_items i where i.order_id = test.get('mb_order')::uuid) = test.get('mb_order_items')
  and (select md5(row_to_json(o)::text) from public.orders o where o.id = test.get('mb_order')::uuid) = test.get('mb_order_row'));
call test.anon();
select test.ok('pedido novo usa o preço novo (44,00)',
  (public.quote_order('cardapio-massa-mb', jsonb_build_array(jsonb_build_object('product_id', test.mb_pid('Calabresa'), 'quantity', 1)),
                      'pickup', null, null)->>'subtotal')::numeric = 44.00);
call test.su();

-- ===========================================================================
-- 4. Reordenação
-- ===========================================================================
call test.login('mb.manager@t.local');
select test.ok('reordenar categorias: Doces, Bebidas, Pizzas',
  (public.reorder_categories(test.get('mb_T')::uuid, array[test.mb_cid('Doces'), test.mb_cid('Bebidas'), test.mb_cid('Pizzas')])->>'changed')::int = 3);
select test.ok('mesma ordem de novo: nada muda',
  (public.reorder_categories(test.get('mb_T')::uuid, array[test.mb_cid('Doces'), test.mb_cid('Bebidas'), test.mb_cid('Pizzas')])->>'changed')::int = 0);
select test.ok('reordenar pizzas: Portuguesa, Calabresa, Margherita',
  (public.reorder_products(test.get('mb_T')::uuid, test.mb_cid('Pizzas'),
     array[test.mb_pid('Portuguesa'), test.mb_pid('Calabresa'), test.mb_pid('Margherita')])->>'changed')::int >= 2);
select test.fails('lista incompleta de categorias (mudou em outra aba) é recusada',
  format($$select public.reorder_categories(%L, array[%L,%L]::uuid[])$$, test.get('mb_T'), test.mb_cid('Doces'), test.mb_cid('Pizzas')), '40001');
select test.fails('produto repetido na ordem é recusado',
  format($$select public.reorder_products(%L, %L, array[%L,%L,%L]::uuid[])$$, test.get('mb_T'), test.mb_cid('Pizzas'),
         test.mb_pid('Portuguesa'), test.mb_pid('Portuguesa'), test.mb_pid('Margherita')), '40001');
select test.fails('produto de outra categoria na ordem é recusado',
  format($$select public.reorder_products(%L, %L, array[%L,%L,%L]::uuid[])$$, test.get('mb_T'), test.mb_cid('Pizzas'),
         test.mb_pid('Portuguesa'), test.mb_pid('Calabresa'), test.mb_pid('Suco')), '40001');
select test.fails('produto de outra loja na ordem é recusado',
  format($$select public.reorder_products(%L, null, array[%L]::uuid[])$$, test.get('mb_T'), test.get('mb_PO')), '40001');
call test.su();
select test.ok('ordem gravada no painel', test.mb_names('Pizzas') = 'Portuguesa,Calabresa,Margherita');
call test.anon();
select test.ok('loja pública segue a nova ordem de categorias e produtos',
  (select string_agg(e->>'name', ',' order by o) from jsonb_array_elements(public.get_storefront('cardapio-massa-mb')->'categories') with ordinality x(e, o))
    = 'Bebidas,Pizzas' -- Doces está vazia e não aparece
  and (select string_agg(e->>'name', ',' order by o) from jsonb_array_elements(public.get_storefront('cardapio-massa-mb')->'products') with ordinality x(e, o)
        where e->>'category_id' = test.mb_cid('Pizzas')::text) = 'Portuguesa,Calabresa,Margherita');
call test.su();

-- ===========================================================================
-- 5. Auditoria, loja suspensa e o resto do banco
-- ===========================================================================
select test.ok('cada alteração em massa/reordenação registrada na auditoria (sem registrar as que não mudaram nada)',
  test.mb_audit() = 11);
call test.login('platform@t.local');
update public.tenants set status = 'suspended' where id = test.get('mb_T')::uuid;
call test.login('mb.owner@t.local');
select test.fails('loja suspensa não edita em massa',
  format($$select public.bulk_update_products(%L, array[%L]::uuid[], 'activate')$$, test.get('mb_T'), test.mb_pid('Suco')), 'P0403');
select test.fails('loja suspensa não reordena',
  format($$select public.reorder_categories(%L, array[%L,%L,%L]::uuid[])$$, test.get('mb_T'),
         test.mb_cid('Pizzas'), test.mb_cid('Bebidas'), test.mb_cid('Doces')), 'P0403');
call test.login('platform@t.local');
update public.tenants set status = 'active' where id = test.get('mb_T')::uuid;
call test.su();
select test.ok('produtos e categorias das outras lojas intactos',
  (select md5(coalesce(string_agg(row_to_json(p)::text, ',' order by p.id), '')) from public.products p
    where p.tenant_id not in (test.get('mb_T')::uuid, test.get('mb_O')::uuid)) = test.get('mb_others')
  and (select md5(coalesce(string_agg(row_to_json(c)::text, ',' order by c.id), '')) from public.categories c
    where c.tenant_id not in (test.get('mb_T')::uuid, test.get('mb_O')::uuid)) = test.get('mb_others_cat'));
select test.ok('anon não executa as funções novas (grant)',
  not has_function_privilege('anon', 'public.bulk_update_products(uuid, uuid[], text, jsonb, boolean)', 'execute')
  and not has_function_privilege('anon', 'public.reorder_categories(uuid, uuid[])', 'execute')
  and not has_function_privilege('anon', 'public.reorder_products(uuid, uuid, uuid[])', 'execute')
  and not has_function_privilege('authenticated', 'private.bulk_product_calc(uuid, uuid[], text, uuid, text, numeric)', 'execute'));

select count(*) from test.results;
