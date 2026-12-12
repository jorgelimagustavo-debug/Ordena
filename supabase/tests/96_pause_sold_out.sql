-- =============================================================================
-- ORDENA — "Pausar a loja agora" e "Esgotado hoje" (migration 0033).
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
    raise exception 'ABORTADO: 96_pause_sold_out.sql só roda no banco local descartável (dados reais detectados)';
  end if;
end $$;

-- 0. Aditiva: colunas nulas, sem padrão, e nenhuma loja existente afetada.
select test.ok('colunas novas nulas e sem valor padrão',
  (select count(*) = 3 and bool_and(is_nullable = 'YES' and column_default is null) from information_schema.columns
    where table_schema = 'public' and ((table_name = 'tenant_settings' and column_name = 'paused_until')
       or (table_name in ('products', 'combos') and column_name = 'sold_out_until'))));
select test.ok('nenhuma loja existente nasce pausada', not exists (select 1 from public.tenant_settings where paused_until is not null));
select test.ok('nenhum item existente nasce esgotado hoje',
  not exists (select 1 from public.products where sold_out_until is not null) and not exists (select 1 from public.combos where sold_out_until is not null));

create function test.pz_fp() returns text language sql stable security definer as $$
  select md5(coalesce((select string_agg(to_jsonb(x)::text, '' order by x.tenant_id) from public.tenant_settings x where x.tenant_id <> test.get('pz_T')::uuid), '')
          || coalesce((select string_agg(to_jsonb(y)::text, '' order by y.id) from public.products y where y.tenant_id <> test.get('pz_T')::uuid), '')
          || coalesce((select string_agg(to_jsonb(z)::text, '' order by z.id) from public.combos z where z.tenant_id <> test.get('pz_T')::uuid), '')) $$;
create function test.pz_sf() returns jsonb language sql stable security definer as
  $$ select public.get_storefront('pausa-esgotado-pz') $$;
create function test.pz_order(p_item jsonb) returns jsonb language sql security definer as
  $$ select public.place_order('pausa-esgotado-pz', 'Cliente Pausa', '41970009' || lpad((floor(random() * 1000))::int::text, 3, '0'), 'pickup', 'pix',
                               jsonb_build_array(p_item)) $$;
create function test.pz_prod(p_key text) returns jsonb language sql stable security definer as
  $$ select p from jsonb_array_elements(test.pz_sf()->'products') p where p->>'id' = test.get(p_key) $$;
grant execute on all functions in schema test to anon, authenticated;

-- Cenário: loja PRO nova (dono, atendente, cozinha), publicada e aberta (sem horários).
insert into auth.users(email) values ('pz.owner@t.local'), ('pz.att@t.local'), ('pz.kit@t.local');
call test.login('pz.owner@t.local');
insert into test.ctx values ('pz_T', public.create_tenant('Pausa e Esgotado', 'pausa-esgotado-pz', '41999992001', 'pro', 'pizzaria')::text);
select public.add_member(test.get('pz_T')::uuid, 'pz.att@t.local',
  (select id from public.roles where tenant_id = test.get('pz_T')::uuid and key = 'attendant'), 'Atendente');
select public.add_member(test.get('pz_T')::uuid, 'pz.kit@t.local',
  (select id from public.roles where tenant_id = test.get('pz_T')::uuid and key = 'kitchen'), 'Cozinha');
call test.su();
update public.tenant_settings set storefront_published = true, accepts_pickup = true, min_order_value = 0, opening_hours = '{}'::jsonb, is_open_override = null
 where tenant_id = test.get('pz_T')::uuid;
insert into public.products(tenant_id, name, price) select test.get('pz_T')::uuid, n, p from (values ('Pizza Pausa', 40), ('Suco Pausa', 8)) v(n, p);
insert into test.ctx select 'pz_'||k, id::text from public.products p, (values ('pz','Pizza Pausa'),('sc','Suco Pausa')) v(k, n)
 where p.tenant_id = test.get('pz_T')::uuid and p.name = v.n;
insert into public.combos(tenant_id, name, price) values (test.get('pz_T')::uuid, 'Combo Pausa', 45);
insert into test.ctx select 'pz_cb', id::text from public.combos where tenant_id = test.get('pz_T')::uuid;
insert into public.combo_items(tenant_id, combo_id, product_id, quantity) values (test.get('pz_T')::uuid, test.get('pz_cb')::uuid, test.get('pz_pz')::uuid, 1);
insert into test.ctx select 'pz_fp0', test.pz_fp();
-- produto de outra loja (testes anteriores) para tentativa cruzada
insert into test.ctx select 'pz_other', id::text from public.products where tenant_id <> test.get('pz_T')::uuid order by id limit 1;
insert into test.ctx select 'pz_otherT', tenant_id::text from public.products where id = test.get('pz_other')::uuid;

-- 1. Sem pausa e sem esgotado: tudo como antes.
call test.anon();
select test.ok('vitrine aberta, sem pausa', (test.pz_sf()->>'is_open')::boolean and not (test.pz_sf()->>'paused')::boolean and test.pz_sf()->'paused_until' = 'null'::jsonb);
select test.ok('itens disponíveis (out_of_stock e sold_out_today falsos)',
  not (test.pz_prod('pz_pz')->>'out_of_stock')::boolean and not (test.pz_prod('pz_pz')->>'sold_out_today')::boolean
  and not ((test.pz_sf()->'combos'->0->>'sold_out_today')::boolean));
select test.ok('pedido online aceito', test.pz_order(jsonb_build_object('product_id', test.get('pz_pz'), 'quantity', 1)) ? 'order_id');

-- 2. Quem pode pausar.
select test.fails('visitante não pausa', format($$select public.set_store_pause(%L, 30)$$, test.get('pz_T')), '42501');
call test.login('outsider@t.local');
select test.fails('pessoa de fora não pausa', format($$select public.set_store_pause(%L, 30)$$, test.get('pz_T')), '42501');
call test.login('pz.kit@t.local');
select test.fails('cozinha não pausa a loja', format($$select public.set_store_pause(%L, 30)$$, test.get('pz_T')), '42501');
call test.login('pz.att@t.local');
select test.fails('tempo de pausa inválido', format($$select public.set_store_pause(%L, 721)$$, test.get('pz_T')), '22023');
select test.fails('tempo negativo inválido', format($$select public.set_store_pause(%L, -1)$$, test.get('pz_T')), '22023');
select test.ok('atendente pausa por 30 min', (public.set_store_pause(test.get('pz_T')::uuid, 30)->>'paused')::boolean);
call test.su();
select test.ok('pausa grava o fim em ~30 min',
  (select paused_until between now() + interval '29 minutes' and now() + interval '31 minutes' from public.tenant_settings where tenant_id = test.get('pz_T')::uuid));

-- 3. Pausada: vitrine fechada com aviso, pedido online recusado, balcão segue.
call test.anon();
select test.ok('vitrine pausada: fechada e com fim da pausa', not (test.pz_sf()->>'is_open')::boolean and (test.pz_sf()->>'paused')::boolean
  and (test.pz_sf()->>'paused_until')::timestamptz > now());
select test.fails('pausada: pedido online recusado', format($$select test.pz_order(%L::jsonb)$$, jsonb_build_object('product_id', test.get('pz_sc'), 'quantity', 1)), '22023');
do $$ begin perform test.pz_order(jsonb_build_object('product_id', test.get('pz_sc'), 'quantity', 1));
  exception when others then if sqlerrm not like '%pausou os pedidos%' then raise exception 'FALHA mensagem da pausa: %', sqlerrm; end if; end $$;
call test.su();
select test.ok('pausada: descoberta mostra fechada (mesma regra)', not private.is_open(test.get('pz_T')::uuid));
call test.login('pz.att@t.local');
select test.ok('pausada: pedido do balcão continua permitido',
  (public.create_manual_order(test.get('pz_T')::uuid, 'Balcão', '41970002299', 'pickup', 'cash',
     jsonb_build_array(jsonb_build_object('product_id', test.get('pz_sc'), 'quantity', 1)))) is not null);
-- até retomar (sem prazo)
select test.ok('pausa sem prazo', (public.set_store_pause(test.get('pz_T')::uuid, null)->>'paused')::boolean);
call test.anon();
select test.ok('pausa sem prazo: vitrine pausada e sem horário de fim', (test.pz_sf()->>'paused')::boolean and test.pz_sf()->'paused_until' = 'null'::jsonb
  and not (test.pz_sf()->>'is_open')::boolean);

-- 4. A pausa nunca abre: nem com "forçar aberta", nem ao expirar fora do horário.
call test.su();
update public.tenant_settings set is_open_override = true where tenant_id = test.get('pz_T')::uuid;
select test.ok('pausa vence até o "forçar aberta"', not private.is_open(test.get('pz_T')::uuid));
update public.tenant_settings set is_open_override = false, paused_until = now() - interval '1 minute' where tenant_id = test.get('pz_T')::uuid;
select test.ok('pausa vencida fora do horário: continua fechada', not private.is_open(test.get('pz_T')::uuid) and not private.is_paused(test.get('pz_T')::uuid));
update public.tenant_settings set is_open_override = null where tenant_id = test.get('pz_T')::uuid;
select test.ok('pausa vencida no horário: volta a abrir sozinha', private.is_open(test.get('pz_T')::uuid));
update public.tenant_settings set paused_until = now() + interval '10 minutes' where tenant_id = test.get('pz_T')::uuid;

-- 5. Retomar.
call test.login('pz.owner@t.local');
select test.ok('dono retoma', not (public.set_store_pause(test.get('pz_T')::uuid, 0)->>'paused')::boolean);
call test.anon();
select test.ok('retomada: vitrine aberta e pedido aceito', (test.pz_sf()->>'is_open')::boolean and not (test.pz_sf()->>'paused')::boolean
  and test.pz_order(jsonb_build_object('product_id', test.get('pz_sc'), 'quantity', 1)) ? 'order_id');
call test.su();
select test.ok('retomada: campo volta a nulo', (select paused_until is null from public.tenant_settings where tenant_id = test.get('pz_T')::uuid));

-- 6. Esgotado hoje: quem pode, efeito na vitrine e no pedido, volta sozinho.
call test.anon();
select test.fails('visitante não marca esgotado', format($$select public.set_sold_out_today(%L, %L)$$, test.get('pz_T'), test.get('pz_pz')), '42501');
call test.login('pz.att@t.local');
select test.fails('atendente (sem cardápio/cozinha) não marca esgotado', format($$select public.set_sold_out_today(%L, %L)$$, test.get('pz_T'), test.get('pz_pz')), '42501');
call test.login('pz.kit@t.local');
select test.fails('precisa de exatamente um item', format($$select public.set_sold_out_today(%L)$$, test.get('pz_T')), '22023');
select test.fails('produto e combo juntos recusado', format($$select public.set_sold_out_today(%L, %L, %L)$$, test.get('pz_T'), test.get('pz_pz'), test.get('pz_cb')), '22023');
select test.fails('produto de outra loja não é encontrado', format($$select public.set_sold_out_today(%L, %L)$$, test.get('pz_T'), test.get('pz_other')), 'P0002');
select test.fails('não age em outra loja', format($$select public.set_sold_out_today(%L, %L)$$, test.get('pz_otherT'), test.get('pz_other')), '42501');
select test.ok('cozinha marca produto esgotado hoje', (public.set_sold_out_today(test.get('pz_T')::uuid, test.get('pz_pz')::uuid)->>'sold_out')::boolean);
call test.su();
select test.ok('vale até a próxima meia-noite no fuso da loja',
  (select sold_out_until > now() and sold_out_until <= now() + interval '1 day'
          and (sold_out_until at time zone 'America/Sao_Paulo')::time = '00:00'
     from public.products where id = test.get('pz_pz')::uuid));
call test.anon();
select test.ok('vitrine: produto esgotado hoje (out_of_stock e sold_out_today)',
  (test.pz_prod('pz_pz')->>'out_of_stock')::boolean and (test.pz_prod('pz_pz')->>'sold_out_today')::boolean
  and not (test.pz_prod('pz_sc')->>'out_of_stock')::boolean);
select test.fails('pedido com item esgotado hoje recusado', format($$select test.pz_order(%L::jsonb)$$, jsonb_build_object('product_id', test.get('pz_pz'), 'quantity', 1)), '22023');
do $$ begin perform test.pz_order(jsonb_build_object('product_id', test.get('pz_pz'), 'quantity', 1));
  exception when others then if sqlerrm not like 'Pizza Pausa está esgotado hoje%' then raise exception 'FALHA mensagem do esgotado: %', sqlerrm; end if; end $$;
select test.ok('outros itens seguem vendendo', test.pz_order(jsonb_build_object('product_id', test.get('pz_sc'), 'quantity', 1)) ? 'order_id');
call test.login('pz.att@t.local');
select test.fails('balcão também não vende item esgotado hoje', format($$select public.create_manual_order(%L, 'Balcão', '41970002298', 'pickup', 'cash', %L::jsonb)$$,
  test.get('pz_T'), jsonb_build_array(jsonb_build_object('product_id', test.get('pz_pz'), 'quantity', 1))), '22023');
-- combo
call test.login('pz.kit@t.local');
select test.ok('cozinha marca combo esgotado hoje', (public.set_sold_out_today(test.get('pz_T')::uuid, null, test.get('pz_cb')::uuid)->>'sold_out')::boolean);
call test.anon();
select test.ok('vitrine: combo esgotado hoje', (test.pz_sf()->'combos'->0->>'sold_out_today')::boolean);
select test.fails('pedido com combo esgotado hoje recusado', format($$select test.pz_order(%L::jsonb)$$, jsonb_build_object('combo_id', test.get('pz_cb'), 'quantity', 1)), '22023');
-- desmarcar e vencer
call test.login('pz.owner@t.local');
select test.ok('dono desmarca o produto', not (public.set_sold_out_today(test.get('pz_T')::uuid, test.get('pz_pz')::uuid, null, false)->>'sold_out')::boolean);
call test.anon();
select test.ok('desmarcado: volta a vender', not (test.pz_prod('pz_pz')->>'out_of_stock')::boolean
  and test.pz_order(jsonb_build_object('product_id', test.get('pz_pz'), 'quantity', 1)) ? 'order_id');
call test.su();
update public.combos set sold_out_until = now() - interval '1 second' where id = test.get('pz_cb')::uuid;
call test.anon();
select test.ok('esgotado vencido (dia seguinte): combo volta sozinho', not (test.pz_sf()->'combos'->0->>'sold_out_today')::boolean
  and test.pz_order(jsonb_build_object('combo_id', test.get('pz_cb'), 'quantity', 1)) ? 'order_id');

-- 7. Nada fora desta loja mudou; RLS e grants preservados.
call test.su();
select test.ok('outras lojas, produtos e combos intactos', test.pz_fp() = test.get('pz_fp0'));
select test.ok('funções novas fora do alcance do visitante',
  not has_function_privilege('anon', 'public.set_store_pause(uuid, int)', 'execute')
  and not has_function_privilege('anon', 'public.set_sold_out_today(uuid, uuid, uuid, boolean)', 'execute')
  and not has_function_privilege('authenticated', 'private.is_paused(uuid)', 'execute'));
select test.ok('RLS segue ligada nas tabelas tocadas',
  (select bool_and(relrowsecurity) from pg_class where oid in ('public.tenant_settings'::regclass, 'public.products'::regclass, 'public.combos'::regclass)));

select count(*) from test.results;
