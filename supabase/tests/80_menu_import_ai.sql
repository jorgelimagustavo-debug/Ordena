-- =============================================================================
-- ORDENA — Importação de cardápio por PDF/foto com IA (migration 0026, etapa 8).
-- Banco LOCAL descartável do test:db; a resposta do modelo é simulada (chamada de
-- serviço com itens já validados). Nunca a morge, nunca a IA real.
-- =============================================================================
\set ON_ERROR_STOP 1
set client_min_messages = warning;
call test.su();

do $$
begin
  if current_database() <> 'ordena_test'
     or exists (select 1 from public.tenants where slug = 'morge' or id = '2ea6de69-6406-473a-b9bf-fef3956b01e7')
     or exists (select 1 from auth.users where email not like '%@t.local') then
    raise exception 'ABORTADO: 80_menu_import_ai.sql só roda no banco local descartável (dados reais detectados)';
  end if;
end $$;

insert into auth.users(email) values ('ai.owner@t.local'), ('ai.manager@t.local'), ('ai.attendant@t.local'), ('ai.other@t.local');
create function test.ai_imp(p uuid) returns public.menu_imports language sql stable security definer as
  $$ select * from public.menu_imports where id = p $$;
create function test.ai_item(p uuid, n text) returns public.menu_import_items language sql stable security definer as
  $$ select * from public.menu_import_items where import_id = p and name = n $$;
create function test.ai_month() returns private.ai_usage_months language sql stable security definer as
  $$ select * from private.ai_usage_months where month = private.ai_month() $$;
create function test.ai_est() returns numeric language sql stable security definer as $$ select private.ai_estimate() $$;
grant execute on all functions in schema test to anon, authenticated;
insert into test.ctx select 'ai_others',
  md5(coalesce(string_agg(row_to_json(p)::text, ',' order by p.id), '')) from public.products p;

-- loja T (pro) e loja O de outro dono
call test.login('ai.owner@t.local');
insert into test.ctx values ('ai_T', public.create_tenant('IA Teste', 'ia-teste-ai', '41999993001', 'pro', 'pizzaria')::text);
call test.login('ai.other@t.local');
insert into test.ctx values ('ai_O', public.create_tenant('Outra IA', 'outra-ia-ai', '41999993002', 'pro', 'restaurante')::text);
call test.login('ai.owner@t.local');
select public.add_member(test.get('ai_T')::uuid, 'ai.manager@t.local',
       (select id from public.roles where tenant_id = test.get('ai_T')::uuid and key = 'manager'), 'Gerente');
select public.add_member(test.get('ai_T')::uuid, 'ai.attendant@t.local',
       (select id from public.roles where tenant_id = test.get('ai_T')::uuid and key = 'attendant'), 'Atendente');
insert into public.categories(tenant_id, name, sort_order) values (test.get('ai_T')::uuid, 'Pizzas', 10);
insert into public.products(tenant_id, category_id, name, price, is_active, sort_order) values
  (test.get('ai_T')::uuid, (select id from public.categories where tenant_id = test.get('ai_T')::uuid), 'Calabresa', 40, true, 10);

-- ===========================================================================
-- 1. Configuração, situação e criação do rascunho
-- ===========================================================================
call test.su();
select test.ok('configuração padrão: Gemini Flash-Lite, teto US$ 10, aviso em 80%',
  (select model = 'gemini-3.5-flash-lite' and monthly_cap_usd = 10.00 and warn_ratio = 0.8 and enabled
          and tenant_daily_limit = 5 and tenant_monthly_usd = 2.00 and max_pages = 10 from private.ai_settings));
update private.ai_settings set tenant_daily_limit = 50; -- este teste cria várias leituras na mesma loja
call test.login('ai.owner@t.local');
select test.ok('dono vê a IA disponível (sem valores em dólar)',
  (public.ai_import_status(test.get('ai_T')::uuid)->>'available')::boolean
  and not (public.ai_import_status(test.get('ai_T')::uuid) ? 'spent_usd'));
call test.login('ai.attendant@t.local');
select test.fails('atendente não usa a importação',
  format($$select public.ai_import_status(%L)$$, test.get('ai_T')), '42501');
select test.fails('atendente não cria leitura',
  format($$select public.create_ai_menu_import(%L, 'pdf', 'c.pdf', 'application/pdf', 1000)$$, test.get('ai_T')), '42501');
call test.login('ai.other@t.local');
select test.fails('dono de outra loja não cria leitura nesta loja',
  format($$select public.create_ai_menu_import(%L, 'pdf', 'c.pdf', 'application/pdf', 1000)$$, test.get('ai_T')), '42501');
call test.login('ai.owner@t.local');
select test.fails('tipo de arquivo fora da lista',
  format($$select public.create_ai_menu_import(%L, 'pdf', 'c.exe', 'application/x-msdownload', 1000)$$, test.get('ai_T')), '22023');
select test.fails('tipo declarado não combina com o formato',
  format($$select public.create_ai_menu_import(%L, 'image', 'c.pdf', 'application/pdf', 1000)$$, test.get('ai_T')), '22023');
select test.fails('arquivo acima de 10 MB',
  format($$select public.create_ai_menu_import(%L, 'pdf', 'c.pdf', 'application/pdf', 10485761)$$, test.get('ai_T')), '22023');
insert into test.ctx select 'ai_A', x->>'id' from (select public.create_ai_menu_import(test.get('ai_T')::uuid, 'pdf', 'C:\fotos\cardápio.pdf', 'application/pdf', 2048) x) z;
select test.ok('rascunho "enviando" com caminho reservado na pasta da loja e nome sem caminho',
  (test.ai_imp(test.get('ai_A')::uuid)).status = 'uploaded'
  and (test.ai_imp(test.get('ai_A')::uuid)).storage_path = test.get('ai_T') || '/' || test.get('ai_A') || '.pdf'
  and (test.ai_imp(test.get('ai_A')::uuid)).file_name = 'cardápio.pdf');

-- ===========================================================================
-- 2. Bucket privado tenant-imports
-- ===========================================================================
call test.su();
select test.ok('bucket privado, 10 MB, só PDF/JPG/PNG/WebP',
  (select not public and file_size_limit = 10485760 and allowed_mime_types = array['application/pdf','image/jpeg','image/png','image/webp']
     from storage.buckets where id = 'tenant-imports'));
call test.login('ai.owner@t.local');
insert into storage.objects(bucket_id, name) values ('tenant-imports', (test.ai_imp(test.get('ai_A')::uuid)).storage_path);
select test.ok('dono envia no caminho reservado', (select count(*) from storage.objects where bucket_id = 'tenant-imports') = 1);
select test.fails('dono não envia em caminho não reservado',
  format($$insert into storage.objects(bucket_id, name) values ('tenant-imports', %L)$$, test.get('ai_T') || '/' || gen_random_uuid() || '.pdf'), '42501');
call test.login('ai.other@t.local');
select test.fails('outra loja não envia na pasta desta',
  format($$insert into storage.objects(bucket_id, name) values ('tenant-imports', %L)$$, test.get('ai_T') || '/' || gen_random_uuid() || '.pdf'), '42501');
select test.ok('outra loja não vê o arquivo', (select count(*) from storage.objects where bucket_id = 'tenant-imports') = 0);
delete from storage.objects where bucket_id = 'tenant-imports';
call test.login('ai.attendant@t.local');
select test.ok('atendente não vê o arquivo', (select count(*) from storage.objects where bucket_id = 'tenant-imports') = 0);
call test.anon();
select test.ok('visitante não vê o arquivo', (select count(*) from storage.objects where bucket_id = 'tenant-imports') = 0);
call test.su();
select test.ok('tentativa da outra loja não apagou o arquivo', (select count(*) from storage.objects where bucket_id = 'tenant-imports') = 1);

-- ===========================================================================
-- 3. Início da leitura: reserva do custo máximo
-- ===========================================================================
call test.login('ai.other@t.local');
select test.fails('outra loja não inicia a leitura', format($$select public.ai_import_begin(%L)$$, test.get('ai_A')), '42501');
call test.login('ai.owner@t.local');
insert into test.ctx select 'ai_A_call', x->>'call_id' from (select public.ai_import_begin(test.get('ai_A')::uuid) x) z;
select test.ok('início devolve o modelo e marca "lendo"', test.get('ai_A_call') is not null
  and (test.ai_imp(test.get('ai_A')::uuid)).status = 'processing' and (test.ai_imp(test.get('ai_A')::uuid)).ai_model = 'gemini-3.5-flash-lite');
select test.ok('custo máximo reservado antes da chamada', (test.ai_month()).reserved_usd = test.ai_est() and test.ai_est() > 0.05 and test.ai_est() < 0.2);
select test.fails('não inicia duas vezes', format($$select public.ai_import_begin(%L)$$, test.get('ai_A')), '22023');
select test.fails('usuário não grava resultado (só a função do servidor)',
  format($$select public.ai_import_finish(%L, %L, '{"ok":true,"items":[{"name":"Invasor","price":1}]}')$$, test.get('ai_A'), test.get('ai_A_call')), '42501');
select test.fails('usuário não lê o consumo da IA', 'select * from private.ai_usage_months', '42501');

-- ===========================================================================
-- 4. Resultado (já validado pela função) → rascunho para revisão
-- ===========================================================================
call test.su();
select public.ai_import_finish(test.get('ai_A')::uuid, test.get('ai_A_call')::uuid, $j${
  "ok": true, "file_deleted": true, "usage": {"input_tokens": 1000, "output_tokens": 2000},
  "stats": {"read": 7, "discarded": 2},
  "items": [
    {"category": "Pizzas", "name": "Quatro Queijos", "description": "Mussarela, provolone", "price": 52.5,
     "source_text": "Quatro Queijos - Mussarela, provolone ... R$ 52,50"},
    {"category": "Pizzas", "name": "Calabresa", "price": 45, "source_text": "Calabresa 45,00"},
    {"category": "Pizzas", "name": "Portuguesa", "price": null,
     "sizes": [{"label": "P", "price": 35}, {"label": "M", "price": 45}, {"label": "G", "price": 55}],
     "source_text": "Portuguesa P 35,00 M 45,00 G 55,00"},
    {"category": "Bebidas", "name": "Suco Natural", "price": null, "ai_issues": ["price_unverified", "hack"],
     "source_text": "Suco Natural"},
    {"category": "Bebidas", "name": "Água", "price": 4, "sizes": [{"label": "Única", "price": 4}], "source_text": "Água 4,00"},
    {"category": "Bebidas", "name": "   ", "price": 9, "source_text": "???"}
  ]}$j$::jsonb);
select test.ok('rascunho em revisão com 5 itens; sem nome é descartado',
  (test.ai_imp(test.get('ai_A')::uuid)).status = 'review' and (test.ai_imp(test.get('ai_A')::uuid)).total_rows = 5
  and (test.ai_imp(test.get('ai_A')::uuid)).skipped_rows = 2 and (test.ai_imp(test.get('ai_A')::uuid)).file_deleted_at is not null);
select test.ok('custo real acertado (1.000 entrada + 2.000 saída = US$ 0,0053) e reserva liberada',
  (test.ai_month()).spent_usd = 0.0053 and (test.ai_month()).reserved_usd = 0
  and (test.ai_imp(test.get('ai_A')::uuid)).ai_cost_usd = 0.0053);
select test.ok('trecho lido guardado', (test.ai_item(test.get('ai_A')::uuid, 'Quatro Queijos')).source_text like 'Quatro Queijos%');
select test.ok('tamanhos: preço base = menor tamanho', (test.ai_item(test.get('ai_A')::uuid, 'Portuguesa')).price = 35
  and jsonb_array_length((test.ai_item(test.get('ai_A')::uuid, 'Portuguesa')).sizes) = 3);
select test.ok('um tamanho só não vira grupo', (test.ai_item(test.get('ai_A')::uuid, 'Água')).sizes = '[]'::jsonb);
select test.ok('aviso da IA mantido; aviso desconhecido ignorado',
  (test.ai_item(test.get('ai_A')::uuid, 'Suco Natural')).issues @> array['missing_price','price_unverified']
  and not ('hack' = any((test.ai_item(test.get('ai_A')::uuid, 'Suco Natural')).issues)));
select test.ok('duplicado de produto existente começa como "Ignorar"',
  (test.ai_item(test.get('ai_A')::uuid, 'Calabresa')).decision = 'skip');
select public.ai_import_finish(test.get('ai_A')::uuid, test.get('ai_A_call')::uuid, '{"ok":true,"usage":{"input_tokens":999999,"output_tokens":999999},"items":[]}');
select test.ok('resultado repetido não cobra de novo nem muda o rascunho',
  (test.ai_month()).spent_usd = 0.0053 and (test.ai_imp(test.get('ai_A')::uuid)).status = 'review');
select test.ok('nada entrou no cardápio antes da aprovação',
  (select count(*) from public.products where tenant_id = test.get('ai_T')::uuid) = 1);

-- ===========================================================================
-- 5. Revisão e aplicação
-- ===========================================================================
call test.login('ai.owner@t.local');
select test.ok('sem preço confirmado não aplica', not (public.menu_import_summary(test.get('ai_A')::uuid)->>'ready')::boolean);
select public.update_menu_import_item((test.ai_item(test.get('ai_A')::uuid, 'Suco Natural')).id, '{"price":"9,90"}');
select test.ok('preço informado pelo dono tira os avisos de preço',
  (test.ai_item(test.get('ai_A')::uuid, 'Suco Natural')).issues = '{}'::text[]
  and (test.ai_item(test.get('ai_A')::uuid, 'Suco Natural')).price = 9.90);
call test.login('ai.attendant@t.local');
select test.fails('atendente não aplica', format($$select public.apply_menu_import(%L)$$, test.get('ai_A')), '42501');
call test.login('ai.owner@t.local');
select test.ok('aplica: 4 criados, 1 com tamanhos, 1 categoria nova, 1 ignorado',
  public.apply_menu_import(test.get('ai_A')::uuid, false) @> '{"created":4,"with_sizes":1,"categories_created":1,"skipped":1,"activated":false}'::jsonb);
call test.su();
select test.ok('grupo "Tamanho" obrigatório com diferenças sobre o preço base (P +0, M +10, G +20)',
  (select string_agg(a.name || ':' || a.price::text, ',' order by a.sort_order)
     from public.product_addon_groups g join public.product_addons a on a.group_id = g.id
     join public.products p on p.id = g.product_id
    where p.tenant_id = test.get('ai_T')::uuid and p.name = 'Portuguesa' and g.name = 'Tamanho' and g.min_select = 1 and g.max_select = 1)
  = 'P:0.00,M:10.00,G:20.00');
select test.ok('criados inativos, como escolhido; Calabresa intacta',
  (select bool_and(not is_active) from public.products where tenant_id = test.get('ai_T')::uuid and name <> 'Calabresa')
  and (select price from public.products where tenant_id = test.get('ai_T')::uuid and name = 'Calabresa') = 40);
select test.ok('resultado mantém os dados da leitura',
  (test.ai_imp(test.get('ai_A')::uuid)).result @> '{"ai":true,"discarded":2,"created":4}'::jsonb);

-- ===========================================================================
-- 6. Falha da leitura, cancelamento e limpeza
-- ===========================================================================
call test.login('ai.owner@t.local');
insert into test.ctx select 'ai_B', x->>'id' from (select public.create_ai_menu_import(test.get('ai_T')::uuid, 'image', 'foto.jpg', 'image/jpeg', 5000) x) z;
insert into test.ctx select 'ai_B_call', x->>'call_id' from (select public.ai_import_begin(test.get('ai_B')::uuid) x) z;
call test.su();
select public.ai_import_finish(test.get('ai_B')::uuid, test.get('ai_B_call')::uuid,
  '{"ok":false,"error":"Este arquivo não parece ser uma imagem válida.","usage":{"billed":false},"file_deleted":true}');
select test.ok('falha antes do modelo: nada cobrado, reserva liberada, mensagem guardada',
  (test.ai_month()).spent_usd = 0.0053 and (test.ai_month()).reserved_usd = 0
  and (test.ai_imp(test.get('ai_B')::uuid)).status = 'failed'
  and (test.ai_imp(test.get('ai_B')::uuid)).error = 'Este arquivo não parece ser uma imagem válida.');
call test.login('ai.owner@t.local');
insert into test.ctx select 'ai_C', x->>'id' from (select public.create_ai_menu_import(test.get('ai_T')::uuid, 'image', 'f.png', 'image/png', 5000) x) z;
select test.ok('cancelar envio não lido devolve o caminho para apagar',
  public.cancel_menu_import(test.get('ai_C')::uuid)->>'storage_path' = (test.ai_imp(test.get('ai_C')::uuid)).storage_path);
call test.su();
select test.ok('limpeza lista arquivo de importação encerrada', exists (select 1 from public.ai_import_stale_files() where id = test.get('ai_C')::uuid)
  and not exists (select 1 from public.ai_import_stale_files() where id = test.get('ai_A')::uuid));
select test.ok('marca apagado', public.ai_import_files_deleted(array[test.get('ai_C')::uuid]) = 1
  and not exists (select 1 from public.ai_import_stale_files() where id = test.get('ai_C')::uuid));
call test.login('ai.owner@t.local');
select test.fails('usuário não chama a limpeza', 'select * from public.ai_import_stale_files()', '42501');
insert into test.ctx select 'ai_D', x->>'id' from (select public.create_ai_menu_import(test.get('ai_T')::uuid, 'pdf', 'd.pdf', 'application/pdf', 5000) x) z;
insert into test.ctx select 'ai_D_call', x->>'call_id' from (select public.ai_import_begin(test.get('ai_D')::uuid) x) z;
call test.su();
update private.ai_calls set created_at = now() - interval '20 minutes' where id = test.get('ai_D_call')::uuid;
update public.menu_imports set created_at = now() - interval '2 hours' where id = test.get('ai_C')::uuid;
select count(*) from public.ai_import_stale_files();
select test.ok('reserva esquecida é liberada em 15 min e a leitura vira falha',
  (select status from private.ai_calls where id = test.get('ai_D_call')::uuid) = 'released'
  and (test.ai_month()).reserved_usd = 0 and (test.ai_imp(test.get('ai_D')::uuid)).status = 'failed');

-- ===========================================================================
-- 7. Teto mensal: aviso em 80%, bloqueio em 100%; limites por loja
-- ===========================================================================
update private.ai_usage_months set spent_usd = 7.999 where month = private.ai_month();
call test.login('ai.owner@t.local');
insert into test.ctx select 'ai_E', x->>'id' from (select public.create_ai_menu_import(test.get('ai_T')::uuid, 'pdf', 'e.pdf', 'application/pdf', 5000) x) z;
insert into test.ctx select 'ai_E_call', x->>'call_id' from (select public.ai_import_begin(test.get('ai_E')::uuid) x) z;
call test.su();
select public.ai_import_finish(test.get('ai_E')::uuid, test.get('ai_E_call')::uuid,
  '{"ok":true,"usage":{"input_tokens":2000,"output_tokens":1000},"items":[{"name":"Pastel","price":8,"source_text":"Pastel 8,00"}]}');
select test.ok('ao passar de 80% (US$ 8,00) registra o aviso uma vez',
  (test.ai_month()).warned_at is not null
  and (select count(*) from public.audit_logs where action = 'ai_budget_warning' and tenant_id is null) = 1);
update private.ai_usage_months set spent_usd = 10.00 - test.ai_est() / 2 where month = private.ai_month();
call test.login('ai.owner@t.local');
select test.ok('perto de 100% a loja vê "indisponível" por orçamento',
  public.ai_import_status(test.get('ai_T')::uuid) @> '{"available":false,"reason":"budget"}'::jsonb);
select test.fails('bloqueio: não cria leitura (indica planilha ou cadastro manual)',
  format($$select public.create_ai_menu_import(%L, 'pdf', 'x.pdf', 'application/pdf', 100)$$, test.get('ai_T')), 'P0402');
do $$ begin
  perform public.create_ai_menu_import(test.get('ai_T')::uuid, 'pdf', 'x.pdf', 'application/pdf', 100);
  raise exception 'FALHA [bloqueio]: esperava P0402';
exception when sqlstate 'P0402' then
  if sqlerrm not like '%planilha (CSV ou Excel)%cadastre os produtos manualmente%' then raise exception 'FALHA [mensagem]: %', sqlerrm; end if;
  insert into test.results(name, ok) values ('mensagem do bloqueio indica planilha ou cadastro manual', true);
end $$;
call test.su();
update private.ai_usage_months set spent_usd = 0.0053 where month = private.ai_month();
call test.login('ai.owner@t.local');
insert into test.ctx select 'ai_F', x->>'id' from (select public.create_ai_menu_import(test.get('ai_T')::uuid, 'pdf', 'f.pdf', 'application/pdf', 5000) x) z;
call test.su();
update private.ai_usage_months set spent_usd = 9.99 where month = private.ai_month();
call test.login('ai.owner@t.local');
select test.ok('início bloqueado sem exceção (motivo: orçamento)',
  public.ai_import_begin(test.get('ai_F')::uuid) @> '{"ok":false,"reason":"budget"}'::jsonb);
select test.ok('a leitura bloqueada vira falha e nada é reservado',
  (test.ai_imp(test.get('ai_F')::uuid)).status = 'failed' and (test.ai_month()).reserved_usd = 0);
call test.su();
select test.ok('nenhuma leitura passa do teto (gasto + reservas <= US$ 10)',
  (test.ai_month()).spent_usd + (test.ai_month()).reserved_usd <= 10);
update private.ai_usage_months set spent_usd = 0.0053 where month = private.ai_month();
update private.ai_settings set tenant_daily_limit = 2;
call test.login('ai.owner@t.local');
select test.ok('limite diário por loja', public.ai_import_status(test.get('ai_T')::uuid) @> '{"available":false,"reason":"tenant_daily"}'::jsonb);
call test.login('ai.other@t.local');
select test.ok('limite de uma loja não afeta a outra', (public.ai_import_status(test.get('ai_O')::uuid)->>'available')::boolean);
call test.su();
update private.ai_settings set tenant_daily_limit = 50, tenant_monthly_usd = 0.05;
call test.login('ai.owner@t.local');
select test.ok('limite mensal de gasto por loja', public.ai_import_status(test.get('ai_T')::uuid) @> '{"available":false,"reason":"tenant_monthly"}'::jsonb);
call test.su();
update private.ai_settings set tenant_daily_limit = 5, tenant_monthly_usd = 2.00;

-- ===========================================================================
-- 8. Painel da plataforma, loja suspensa, isolamento, grants
-- ===========================================================================
call test.login('ai.owner@t.local');
select test.fails('dono de loja não vê o painel de gasto', 'select public.platform_ai_usage()', '42501');
call test.login('platform@t.local');
select test.ok('plataforma vê gasto, teto e aviso',
  public.platform_ai_usage() @> '{"cap_usd":10.00,"model":"gemini-3.5-flash-lite"}'::jsonb
  and (public.platform_ai_usage()->>'warned_at') is not null
  and jsonb_array_length(public.platform_ai_usage()->'top_tenants') = 1);
update public.tenants set status = 'suspended' where id = test.get('ai_T')::uuid;
call test.login('ai.owner@t.local');
select test.fails('loja suspensa não cria leitura',
  format($$select public.create_ai_menu_import(%L, 'pdf', 'x.pdf', 'application/pdf', 100)$$, test.get('ai_T')), 'P0403');
call test.login('platform@t.local');
update public.tenants set status = 'active' where id = test.get('ai_T')::uuid;
call test.login('ai.other@t.local');
select test.ok('outra loja não lê rascunhos nem itens desta',
  (select count(*) from public.menu_imports where tenant_id = test.get('ai_T')::uuid) = 0
  and (select count(*) from public.menu_import_items where tenant_id = test.get('ai_T')::uuid) = 0);
call test.su();
select test.ok('produtos de outras lojas intactos',
  (select md5(coalesce(string_agg(row_to_json(p)::text, ',' order by p.id), '')) from public.products p
    where p.tenant_id not in (test.get('ai_T')::uuid, test.get('ai_O')::uuid)) = test.get('ai_others'));
select test.ok('grants: visitante sem nada; usuário sem gravar resultado nem ler o consumo',
  not has_function_privilege('anon', 'public.create_ai_menu_import(uuid, text, text, text, int)', 'execute')
  and not has_function_privilege('anon', 'public.ai_import_begin(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.ai_import_finish(uuid, uuid, jsonb)', 'execute')
  and not has_function_privilege('authenticated', 'public.ai_import_files_deleted(uuid[])', 'execute')
  and has_function_privilege('service_role', 'public.ai_import_finish(uuid, uuid, jsonb)', 'execute')
  and not has_table_privilege('authenticated', 'private.ai_settings', 'select')
  and not has_function_privilege('authenticated', 'private.ai_settle(uuid, int, int)', 'execute'));

select count(*) from test.results;
