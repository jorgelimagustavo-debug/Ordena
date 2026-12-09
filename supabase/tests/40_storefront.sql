-- =============================================================================
-- ORDENA — Base do redesign da loja (migration 0022): segmento, progresso do assistente,
-- loja em preparação, mais vendidos, mensagem de boas-vindas e caminho dos arquivos.
-- Roda no banco LOCAL descartável do test:db, só com lojas de simulação criadas aqui. Nunca a morge.
-- =============================================================================
\set ON_ERROR_STOP 1
set client_min_messages = warning;
call test.su();

do $$
begin
  if current_database() <> 'ordena_test'
     or exists (select 1 from public.tenants where slug = 'morge' or id = '2ea6de69-6406-473a-b9bf-fef3956b01e7')
     or exists (select 1 from auth.users where email not like '%@t.local') then
    raise exception 'ABORTADO: 40_storefront.sql só roda no banco local descartável (dados reais detectados)';
  end if;
end $$;

create function test.sf(p_t text) returns jsonb language sql stable security definer as
  $$ select public.get_storefront((select slug from public.tenants where id = test.get(p_t)::uuid)) $$;
create function test.slug(p_t text) returns text language sql stable security definer as
  $$ select slug from public.tenants where id = test.get(p_t)::uuid $$;
grant execute on all functions in schema test to anon, authenticated;

-- lojas de simulação novas (abertas: sem horários cadastrados)
call test.login('platform@t.local');
insert into test.ctx values ('sf_S', public.sim_create_tenant('Vitrine Teste', 'pro')::text);
insert into test.ctx values ('sf_O', public.sim_create_tenant('Outra Loja', 'pro')::text);
call test.su();
insert into public.products(tenant_id, name, price) select test.get('sf_S')::uuid, n, p
  from (values ('Pizza Calabresa', 45), ('Hambúrguer', 28), ('Refrigerante', 6), ('Sobremesa', 12)) v(n, p);
insert into test.ctx select 'sf_'||k, id::text from public.products p,
  (values ('pz','Pizza Calabresa'),('hb','Hambúrguer'),('rf','Refrigerante'),('sb','Sobremesa')) v(k, n)
  where p.tenant_id = test.get('sf_S')::uuid and p.name = v.n;
insert into public.products(tenant_id, name, price) values (test.get('sf_O')::uuid, 'Produto da outra loja', 10);
insert into test.ctx select 'sf_op', id::text from public.products where tenant_id = test.get('sf_O')::uuid;

-- ===========================================================================
-- 1. Colunas novas: padrões que preservam as lojas existentes
-- ===========================================================================
select test.ok('lojas existentes e novas continuam publicadas (padrão true)',
  (select bool_and(storefront_published) from public.tenant_settings));
select test.ok('segmento começa vazio; progresso começa {}',
  (select segment is null and onboarding = '{}'::jsonb and welcome_message is null and welcome_message_hash is null
     from public.tenant_settings where tenant_id = test.get('sf_S')::uuid));
select test.fails('segmento fora da lista', format($$update public.tenant_settings set segment = 'boate' where tenant_id = %L$$, test.get('sf_S')), '23514');
select test.fails('progresso precisa ser objeto', format($$update public.tenant_settings set onboarding = '[1]' where tenant_id = %L$$, test.get('sf_S')), '23514');
select test.fails('progresso limitado a 4 KB', format($$update public.tenant_settings set onboarding = jsonb_build_object('x', repeat('a', 5000)) where tenant_id = %L$$, test.get('sf_S')), '23514');
select test.fails('mensagem limitada a 4000 caracteres', format($$update public.tenant_settings set welcome_message = repeat('a', 4001) where tenant_id = %L$$, test.get('sf_S')), '23514');

-- dono (platform é dono das lojas de simulação) salva pela RLS de settings.edit
call test.login('platform@t.local');
update public.tenant_settings set segment = 'pizzaria', onboarding = '{"step":3,"done":[1,2]}',
       welcome_message = 'Olá! *Bem-vindo* 🍕', welcome_message_hash = 'abc123'
 where tenant_id = test.get('sf_S')::uuid;
call test.su();
select test.ok('dono salva segmento, progresso e mensagem',
  (select segment = 'pizzaria' and onboarding->>'step' = '3' and welcome_message = 'Olá! *Bem-vindo* 🍕' and welcome_message_hash = 'abc123'
     from public.tenant_settings where tenant_id = test.get('sf_S')::uuid));

-- outra loja não altera (RLS)
call test.login('owner.a@t.local');
update public.tenant_settings set welcome_message = 'invadido', segment = 'outro' where tenant_id = test.get('sf_S')::uuid;
select test.ok('dono de outra loja não vê as configurações', not exists (select 1 from public.tenant_settings where tenant_id = test.get('sf_S')::uuid));
call test.su();
select test.ok('dono de outra loja não altera mensagem nem segmento',
  (select welcome_message = 'Olá! *Bem-vindo* 🍕' and segment = 'pizzaria' from public.tenant_settings where tenant_id = test.get('sf_S')::uuid));
call test.anon();
select test.fails('visitante sem permissão na tabela', format($$update public.tenant_settings set welcome_message = 'anon' where tenant_id = %L$$, test.get('sf_S')), '42501');
call test.su();
select test.ok('visitante não altera nada', (select welcome_message from public.tenant_settings where tenant_id = test.get('sf_S')::uuid) = 'Olá! *Bem-vindo* 🍕');

-- atendente da loja A não edita configurações da própria loja
call test.login('attendant.a@t.local');
update public.tenant_settings set segment = 'outro' where tenant_id = test.get('A')::uuid;
call test.su();
select test.ok('atendente não edita configurações', (select segment is null from public.tenant_settings where tenant_id = test.get('A')::uuid));

-- ===========================================================================
-- 2. Vitrine publicada: contrato antigo mantido + segmento + mais vendidos
-- ===========================================================================
call test.anon();
select test.ok('vitrine publicada mantém as chaves de antes',
  test.sf('sf_S') ?& array['tenant','settings','is_open','features','categories','products','combos','delivery_zones']
  and not test.sf('sf_S') ? 'preparing');
select test.ok('vitrine traz o segmento', test.sf('sf_S')#>>'{settings,segment}' = 'pizzaria');
select test.ok('sem vendas: mais vendidos vazio', test.sf('sf_S')->'best_sellers' = '[]'::jsonb);
select test.ok('vitrine não expõe a mensagem de boas-vindas nem o progresso',
  not (test.sf('sf_S')->'settings' ?| array['welcome_message','welcome_message_hash','onboarding','storefront_published']));

-- vendas: pizza em 4 pedidos (6 un.), hambúrguer em 3 pedidos (3 un.), refri em 2 pedidos (só 2: abaixo do mínimo)
do $$
declare i int;
begin
  for i in 1..4 loop
    perform public.place_order(test.slug('sf_S'), 'Cliente ' || i, '4197000000' || i, 'pickup', 'pix',
      jsonb_build_array(jsonb_build_object('product_id', test.get('sf_pz'), 'quantity', case when i <= 2 then 2 else 1 end))
      || case when i <= 3 then jsonb_build_array(jsonb_build_object('product_id', test.get('sf_hb'), 'quantity', 1)) else '[]'::jsonb end
      || case when i <= 2 then jsonb_build_array(jsonb_build_object('product_id', test.get('sf_rf'), 'quantity', 5)) else '[]'::jsonb end);
  end loop;
end $$;
select test.ok('mais vendidos: pizza, hambúrguer; refri fora (menos de 3 pedidos)',
  test.sf('sf_S')->'best_sellers' = jsonb_build_array(test.get('sf_pz'), test.get('sf_hb')));
select test.ok('mais vendidos só traz ids (sem quantidades nem valores)',
  (select bool_and(jsonb_typeof(e) = 'string') from jsonb_array_elements(test.sf('sf_S')->'best_sellers') e));
call test.su();

-- pedido cancelado não conta; pedido antigo (> 60 dias) não conta; produto inativo some
update public.orders set status = 'cancelled'
 where id = (select o.id from public.orders o join public.order_items oi on oi.order_id = o.id
              where o.tenant_id = test.get('sf_S')::uuid and oi.product_id = test.get('sf_hb')::uuid order by o.created_at limit 1);
call test.anon();
select test.ok('pedido cancelado não conta (hambúrguer cai para 2 pedidos)',
  test.sf('sf_S')->'best_sellers' = jsonb_build_array(test.get('sf_pz')));
call test.su();
-- (o 1º pedido, cancelado acima, também tinha pizza: ela fica com 3 pedidos válidos)
insert into test.ctx select 'sf_old', o.id::text from public.orders o join public.order_items oi on oi.order_id = o.id
 where o.tenant_id = test.get('sf_S')::uuid and oi.product_id = test.get('sf_pz')::uuid and o.status <> 'cancelled'
 order by o.created_at limit 1;
update public.orders set created_at = now() - interval '61 days' where id = test.get('sf_old')::uuid;
call test.anon();
select test.ok('pedido com mais de 60 dias não conta (pizza cai para 2 pedidos)', test.sf('sf_S')->'best_sellers' = '[]'::jsonb);
call test.su();
update public.orders set created_at = now() where id = test.get('sf_old')::uuid;
update public.products set is_active = false where id = test.get('sf_pz')::uuid;
call test.anon();
select test.ok('produto desativado sai dos mais vendidos', test.sf('sf_S')->'best_sellers' = '[]'::jsonb);
call test.su();
update public.products set is_active = true where id = test.get('sf_pz')::uuid;
select test.ok('mais vendidos são da própria loja', not exists (
  select 1 from jsonb_array_elements_text(test.sf('sf_S')->'best_sellers') e
   where not exists (select 1 from public.products p where p.id = e::uuid and p.tenant_id = test.get('sf_S')::uuid)));
call test.anon();
select test.ok('outra loja sem vendas: lista vazia', test.sf('sf_O')->'best_sellers' = '[]'::jsonb);
call test.su();

-- ===========================================================================
-- 3. Loja em preparação
-- ===========================================================================
update public.tenant_settings set storefront_published = false where tenant_id = test.get('sf_O')::uuid;
call test.anon();
select test.ok('em preparação: vitrine devolve só nome e aviso',
  test.sf('sf_O') @> jsonb_build_object('preparing', true, 'tenant', jsonb_build_object('name', 'Outra Loja'))
  and not (test.sf('sf_O') ?| array['products','categories','settings','delivery_zones','best_sellers']));
select test.fails('em preparação: pedido online recusado',
  format($$select public.place_order(%L, 'Ana', '41970001111', 'pickup', 'pix', '[{"product_id":"%s","quantity":1}]')$$,
         test.slug('sf_O'), test.get('sf_op')), 'P0403');
call test.su();
select test.ok('em preparação: nenhum pedido gravado', not exists (select 1 from public.orders where tenant_id = test.get('sf_O')::uuid));
call test.login('platform@t.local');
select test.ok('em preparação: pedido manual da equipe continua permitido',
  (public.create_manual_order(test.get('sf_O')::uuid, 'Balcão', '41970002222', 'pickup', 'cash',
     jsonb_build_array(jsonb_build_object('product_id', test.get('sf_op'), 'quantity', 1)))) is not null);
-- dono publica pela RLS
update public.tenant_settings set storefront_published = true where tenant_id = test.get('sf_O')::uuid;
call test.anon();
select test.ok('publicada: vitrine volta com cardápio', not test.sf('sf_O') ? 'preparing'
  and jsonb_array_length(test.sf('sf_O')->'products') = 1);
select test.ok('publicada: pedido online aceito',
  (public.place_order(test.slug('sf_O'), 'Ana', '41970001111', 'pickup', 'pix',
     jsonb_build_array(jsonb_build_object('product_id', test.get('sf_op'), 'quantity', 1)))
   ->> 'order_id') is not null);
call test.su();
select test.ok('loja A (testes anteriores) segue publicada e com cardápio',
  (select storefront_published from public.tenant_settings where tenant_id = test.get('A')::uuid));

-- ===========================================================================
-- 4. Arquivos: registro só na pasta da própria loja
-- ===========================================================================
call test.login('platform@t.local');
insert into public.storage_assets(tenant_id, bucket, path, kind)
values (test.get('sf_S')::uuid, 'tenant-public', test.get('sf_S') || '/logo/a.png', 'logo');
select test.ok('registro na pasta da própria loja aceito',
  exists (select 1 from public.storage_assets where path = test.get('sf_S') || '/logo/a.png'));
select test.fails('registro apontando para a pasta de outra loja',
  format($$insert into public.storage_assets(tenant_id, bucket, path, kind) values (%L, 'tenant-public', %L, 'logo')$$,
         test.get('sf_S'), test.get('sf_O') || '/logo/b.png'), '42501');
select test.fails('registro fora de qualquer pasta de loja',
  format($$insert into public.storage_assets(tenant_id, bucket, path, kind) values (%L, 'tenant-public', 'solto.png', 'logo')$$,
         test.get('sf_S')), '42501');
call test.login('owner.a@t.local');
select test.fails('dono da loja A não registra arquivo na loja de teste',
  format($$insert into public.storage_assets(tenant_id, bucket, path, kind) values (%L, 'tenant-public', %L, 'logo')$$,
         test.get('sf_S'), test.get('sf_S') || '/logo/c.png'), '42501');
call test.su();

-- ===========================================================================
-- 5. Compatibilidade: pedidos antigos e o fluxo de pedido continuam iguais
-- ===========================================================================
select test.ok('pedidos feitos antes continuam com itens e totais',
  (select count(*) from public.orders o where o.tenant_id = test.get('A')::uuid
     and exists (select 1 from public.order_items i where i.order_id = o.id)) > 0);
insert into test.ctx select 'sf_tok', public_token::text from public.orders where tenant_id = test.get('sf_S')::uuid order by created_at desc limit 1;
call test.anon();
select test.ok('acompanhamento público do pedido continua funcionando', public.get_order_public(test.get('sf_tok')::uuid) is not null);
call test.su();

select count(*) from test.results;
