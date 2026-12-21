-- =============================================================================
-- ORDENA NEXA — Onda 2 (migration 0048): WhatsApp oficial, fila e NEXA AI CORE.
-- Isolamento entre lojas, bloqueio de Garçom/Cozinha/Entregador, deduplicação por wamid, debounce, trava de atendimento
-- humano, franquia, ferramentas SOMENTE de leitura (cardápio real, pedido do próprio telefone), envio na janela de 24 h,
-- status de entrega monotônico e integridade da fila (retirada por tipo, skip locked, dead letter).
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
    raise exception 'ABORTADO: 99_nexa_wave2.sql só roda no banco local descartável (dados reais detectados)';
  end if;
end $$;

-- 0. Aditiva e fechada ----------------------------------------------------------------------------------------
select test.ok('4 tabelas novas com RLS ligada',
  (select count(*) = 4 and bool_and(relrowsecurity) from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r'
      and c.relname in ('nexa_conversations', 'nexa_messages', 'nexa_ai_usage', 'nexa_human_handoffs')));
select test.ok('cliente não grava nas tabelas novas; visitante não lê',
  (select bool_and(not has_table_privilege('authenticated', c.oid, 'insert') and not has_table_privilege('authenticated', c.oid, 'update')
                   and not has_table_privilege('authenticated', c.oid, 'delete') and not has_table_privilege('anon', c.oid, 'select'))
     from pg_class c where c.oid in ('public.nexa_conversations'::regclass, 'public.nexa_messages'::regclass,
                                     'public.nexa_ai_usage'::regclass, 'public.nexa_human_handoffs'::regclass)));
select test.ok('custo estimado da IA não é legível pela loja',
  not has_column_privilege('authenticated', 'public.nexa_ai_usage', 'estimated_cost_cents', 'select')
  and has_column_privilege('authenticated', 'public.nexa_ai_usage', 'modality', 'select'));
select test.ok('funções de serviço da Onda 2 fora do alcance do cliente',
  not has_function_privilege('authenticated', 'public.service_nexa_ingest_inbound(text, jsonb)', 'execute')
  and not has_function_privilege('authenticated', 'public.service_nexa_begin_ai_reply(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.service_nexa_finish_ai_reply(uuid, jsonb, jsonb)', 'execute')
  and not has_function_privilege('authenticated', 'public.service_nexa_outbound(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.service_nexa_mark_sent(uuid, text, text)', 'execute')
  and not has_function_privilege('authenticated', 'public.service_nexa_apply_status(text, text, text)', 'execute')
  and not has_function_privilege('authenticated', 'public.service_nexa_tool(uuid, text, jsonb)', 'execute')
  and not has_function_privilege('authenticated', 'public.service_nexa_media_access(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.service_nexa_claim_events_by_kind(text, text[], integer)', 'execute')
  and not has_function_privilege('anon', 'public.nexa_channel_overview(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.nexa_conversation_set_mode(uuid, text)', 'execute'));
select test.ok('nenhuma chave estrangeira nova para o plano principal; áudio e imagens do catálogo desligados por padrão',
  not exists (select 1 from pg_constraint where contype = 'f' and conrelid in ('public.nexa_conversations'::regclass,
                'public.nexa_messages'::regclass, 'public.nexa_ai_usage'::regclass, 'public.nexa_human_handoffs'::regclass)
                and confrelid in ('public.subscriptions'::regclass, 'public.billing_checkouts'::regclass, 'public.plans'::regclass))
  and (select column_default = 'false' from information_schema.columns where table_name = 'nexa_tenant_settings' and column_name = 'audio_reply_enabled')
  and (select column_default = 'false' from information_schema.columns where table_name = 'nexa_tenant_settings' and column_name = 'catalog_images_enabled'));

create function test.nw_main_fp() returns text language sql stable security definer as $$
  select md5(coalesce((select string_agg(to_jsonb(s)::text, '' order by s.id) from public.subscriptions s), '')
          || coalesce((select string_agg(to_jsonb(c)::text, '' order by c.id) from public.billing_checkouts c), '')
          || coalesce((select string_agg(to_jsonb(v)::text, '' order by v.id) from public.plan_versions v), '')
          || coalesce((select string_agg(to_jsonb(p)::text, '' order by p.id) from public.plans p), '')) $$;
create function test.nw_conv(p_wa text) returns public.nexa_conversations language sql stable security definer as
  $$ select * from public.nexa_conversations where customer_wa_id = p_wa and tenant_id = test.get('nw_T')::uuid $$;
create function test.nw_msg(p_id text) returns public.nexa_messages language sql stable security definer as
  $$ select * from public.nexa_messages where id = test.get(p_id)::uuid $$;
create function test.nw_in(p_wamid text, p_from text, p_text text, p_type text default 'text', p_pnid text default '5541000000001')
returns jsonb language sql security definer as $$
  select public.service_nexa_ingest_inbound(p_pnid, jsonb_build_object('wa_message_id', p_wamid, 'from', p_from, 'type', p_type,
           'text', p_text, 'profile_name', 'Cliente Teste', 'timestamp', extract(epoch from now())::bigint::text,
           'media', case when p_type in ('audio', 'image') then jsonb_build_object('id', 'MEDIA' || p_wamid, 'mime_type', 'audio/ogg', 'caption', p_text) end)) $$;
grant execute on all functions in schema test to anon, authenticated;

insert into auth.users(email) values ('nw.owner@t.local'), ('nw.man@t.local'), ('nw.wai@t.local'), ('nw.kit@t.local'),
  ('nw.cou@t.local'), ('nw.other@t.local'), ('nw.powner@t.local');
insert into public.platform_admins(user_id, role) values (test.uid('nw.powner@t.local'), 'platform_owner');
call test.login('nw.owner@t.local');
insert into test.ctx values ('nw_T', public.create_tenant('Nexa Onda Dois', 'nexa-onda-dois-db', '41999997001', 'pro', 'pizzaria')::text);
insert into test.ctx values ('nw_m_man', public.add_member(test.get('nw_T')::uuid, 'nw.man@t.local', (select id from public.roles where tenant_id = test.get('nw_T')::uuid and key = 'manager'), 'Gerente')::text);
insert into test.ctx values ('nw_m_wai', public.add_member(test.get('nw_T')::uuid, 'nw.wai@t.local', (select id from public.roles where tenant_id = test.get('nw_T')::uuid and key = 'waiter'), 'Garçom')::text);
insert into test.ctx values ('nw_m_kit', public.add_member(test.get('nw_T')::uuid, 'nw.kit@t.local', (select id from public.roles where tenant_id = test.get('nw_T')::uuid and key = 'kitchen'), 'Cozinha')::text);
insert into test.ctx values ('nw_m_cou', public.add_member(test.get('nw_T')::uuid, 'nw.cou@t.local', (select id from public.roles where tenant_id = test.get('nw_T')::uuid and key = 'courier'), 'Entregador')::text);
call test.login('nw.other@t.local');
insert into test.ctx values ('nw_U', public.create_tenant('Outra Onda Dois', 'outra-onda-dois-db', '41999997002', 'pro', 'pizzaria')::text);
call test.su();
insert into test.ctx values ('nw_main0', test.nw_main_fp());

-- Oferta com franquias pequenas (para testar o limite), vendas abertas só neste banco descartável, sem debounce
call test.login('nw.powner@t.local');
select public.nexa_admin_publish_offer(99.90, 3, 4, 'Onda 2 (teste)');
call test.su();
update public.nexa_settings set accepting_new = true, ai_debounce_seconds = 0;
call test.login('nw.owner@t.local');
insert into test.ctx values ('nw_ck', public.nexa_request_checkout(test.get('nw_T')::uuid, 99.90)->>'checkout_id');
call test.su();
select public.service_nexa_apply_checkout(test.get('nw_ck')::uuid, 'approved', 'MP-NW-1', 99.90, '{}');
update public.nexa_settings set accepting_new = false;
insert into public.nexa_whatsapp_accounts(tenant_id, connection_mode, status, display_phone, phone_number_id, waba_id, verified_at)
values (test.get('nw_T')::uuid, 'direct_cloud_api', 'connected', '+5541999997001', '5541000000001', '900000000001', now()),
       (test.get('nw_U')::uuid, 'direct_cloud_api', 'connected', '+5541999997002', '5541000000002', '900000000002', now());
insert into public.nexa_tenant_settings(tenant_id, auto_reply_enabled, onboarding_done) values (test.get('nw_T')::uuid, true, true),
  (test.get('nw_U')::uuid, true, true);

-- Cardápio real (T) e um produto de outra loja (U) que nunca pode aparecer para T
insert into public.categories(tenant_id, name) values (test.get('nw_T')::uuid, 'Pizzas'), (test.get('nw_T')::uuid, 'Bebidas'),
  (test.get('nw_U')::uuid, 'Pizzas');
insert into public.products(tenant_id, category_id, name, description, price, image_path) values
  (test.get('nw_T')::uuid, (select id from public.categories where tenant_id = test.get('nw_T')::uuid and name = 'Pizzas'),
   'Pizza Calabresa', 'Calabresa com cebola', 49.90, 'x/calabresa.jpg'),
  (test.get('nw_T')::uuid, (select id from public.categories where tenant_id = test.get('nw_T')::uuid and name = 'Pizzas'),
   'Pizza Portuguesa', 'Presunto, ovo e cebola', 54.00, null),
  (test.get('nw_T')::uuid, (select id from public.categories where tenant_id = test.get('nw_T')::uuid and name = 'Bebidas'),
   'Refrigerante Lata', null, 6.50, null),
  (test.get('nw_U')::uuid, (select id from public.categories where tenant_id = test.get('nw_U')::uuid), 'Pizza Secreta da Outra', null, 99.00, 'y/s.jpg');
update public.products set is_active = false where name = 'Pizza Portuguesa' and tenant_id = test.get('nw_T')::uuid;
insert into test.ctx values ('nw_p_cal', (select id::text from public.products where name = 'Pizza Calabresa' and tenant_id = test.get('nw_T')::uuid));
insert into test.ctx values ('nw_p_ref', (select id::text from public.products where name = 'Refrigerante Lata' and tenant_id = test.get('nw_T')::uuid));
insert into test.ctx values ('nw_p_sec', (select id::text from public.products where name = 'Pizza Secreta da Outra' and tenant_id = test.get('nw_U')::uuid));
insert into public.product_addon_groups(tenant_id, product_id, name, min_select, max_select)
values (test.get('nw_T')::uuid, test.get('nw_p_cal')::uuid, 'Borda', 0, 1);
insert into public.product_addons(tenant_id, group_id, name, price)
values (test.get('nw_T')::uuid, (select id from public.product_addon_groups where product_id = test.get('nw_p_cal')::uuid), 'Catupiry', 8.00);

-- 1. Entrada: número desconhecido, deduplicação por wamid, isolamento --------------------------------------------------
select test.ok('número de WhatsApp desconhecido é ignorado',
  (test.nw_in('wamid.UNKNOWN0001', '5541988887777', 'oi', 'text', '999999999') ->> 'status') = 'unknown_account');
insert into test.ctx values ('nw_in1', test.nw_in('wamid.T0000000001', '5541988887777', 'Oi, quanto custa a calabresa?')->>'message_id');
select test.ok('primeira entrega registrada: conversa da loja T, mensagem recebida, evento na fila',
  (test.nw_conv('5541988887777')).tenant_id = test.get('nw_T')::uuid
  and (test.nw_conv('5541988887777')).status = 'ai_active'
  and (test.nw_msg('nw_in1')).status = 'received'
  and (select count(*) = 1 from public.nexa_event_queue where idempotency_key = 'nexa:wa:in:wamid.T0000000001'
         and kind = 'whatsapp.message_received' and conversation_id = (test.nw_conv('5541988887777')).id));
select test.ok('reentrega do mesmo wamid não duplica mensagem nem evento',
  (test.nw_in('wamid.T0000000001', '5541988887777', 'Oi, quanto custa a calabresa?')->>'status') = 'duplicate'
  and (select count(*) = 1 from public.nexa_messages where wa_message_id = 'wamid.T0000000001')
  and (select count(*) = 1 from public.nexa_event_queue where idempotency_key = 'nexa:wa:in:wamid.T0000000001'));
select test.fails('wamid inválido', $$select test.nw_in('x', '5541988887777', 'oi')$$, '22023');
select test.fails('remetente inválido', $$select test.nw_in('wamid.BAD0000001', 'abc', 'oi')$$, '22023');
insert into test.ctx values ('nw_stk', test.nw_in('wamid.STICK000001', '5541977776666', 'x', 'sticker')->>'message_id');
select test.ok('tipo desconhecido vira unsupported (sem quebrar)', (test.nw_msg('nw_stk')).message_type = 'unsupported');
select test.nw_in('wamid.U0000000001', '5541988887777', 'oi U', 'text', '5541000000002');
select test.ok('mesmo cliente no número da loja U abre conversa separada, da loja U',
  (select count(*) = 2 and count(distinct tenant_id) = 2 from public.nexa_conversations where customer_wa_id = '5541988887777'));

-- 2. Permissões e isolamento na leitura -----------------------------------------------------------------------------
call test.login('nw.owner@t.local');
select test.ok('dono lê só as conversas e mensagens da própria loja',
  (select count(*) >= 2 and bool_and(tenant_id = test.get('nw_T')::uuid) from public.nexa_conversations)
  and (select bool_and(tenant_id = test.get('nw_T')::uuid) from public.nexa_messages));
select test.ok('indicadores da Onda 2: conexão e consumo por modalidade',
  (select r->'connection'->>'status' = 'connected' and (r->'ai_usage'->>'text')::int = 0 and (r->'messages_month'->>'received')::int >= 2
     from (select public.nexa_channel_overview(test.get('nw_T')::uuid) r) x));
select test.fails('dono não chama o serviço de entrada', $$select public.service_nexa_ingest_inbound('5541000000001', '{}')$$, '42501');
select test.fails('dono não chama as ferramentas do agente direto',
  format($$select public.service_nexa_tool(%L, 'get_store_info', '{}')$$, (test.nw_conv('5541988887777')).id), '42501');
call test.login('nw.man@t.local');
select test.ok('gerente sem nexa.manage não lê conversas', (select count(*) = 0 from public.nexa_conversations));
select test.fails('gerente sem permissão não vê indicadores', format($$select public.nexa_channel_overview(%L)$$, test.get('nw_T')), '42501');
call test.su();
insert into public.role_permissions(role_id, tenant_id, permission_key)
select r.id, r.tenant_id, k from public.roles r, unnest(array['nexa.view', 'nexa.manage', 'nexa.contract']) k
 where r.tenant_id = test.get('nw_T')::uuid and r.key in ('waiter', 'kitchen', 'courier');
call test.login('nw.wai@t.local');
select test.ok('Garçom não lê conversas, mensagens nem consumo (mesmo com a permissão marcada)',
  (select count(*) = 0 from public.nexa_conversations) and (select count(*) = 0 from public.nexa_messages)
  and (select count(*) = 0 from public.nexa_ai_usage) and (select count(*) = 0 from public.nexa_human_handoffs));
select test.fails('Garçom não vê indicadores', format($$select public.nexa_channel_overview(%L)$$, test.get('nw_T')), '42501');
select test.fails('Garçom não assume conversa', format($$select public.nexa_conversation_set_mode(%L, 'human')$$, (test.nw_conv('5541988887777')).id), '42501');
call test.login('nw.kit@t.local');
select test.ok('Cozinha não lê conversas', (select count(*) = 0 from public.nexa_conversations));
select test.fails('Cozinha não vê indicadores', format($$select public.nexa_channel_overview(%L)$$, test.get('nw_T')), '42501');
call test.login('nw.cou@t.local');
select test.ok('Entregador não lê mensagens', (select count(*) = 0 from public.nexa_messages));
select test.fails('Entregador não assume conversa', format($$select public.nexa_conversation_set_mode(%L, 'human')$$, (test.nw_conv('5541988887777')).id), '42501');
call test.login('nw.other@t.local');
select test.ok('dono da loja U não vê nada da loja T',
  (select bool_and(tenant_id = test.get('nw_U')::uuid) from public.nexa_conversations)
  and not exists (select 1 from public.nexa_messages where tenant_id = test.get('nw_T')::uuid));
select test.fails('dono de outra loja não assume conversa da T',
  format($$select public.nexa_conversation_set_mode(%L, 'human')$$, (test.nw_conv('5541988887777')).id), '42501');
call test.login('nw.powner@t.local');
select test.ok('gestão NEXA não lê o conteúdo das conversas das lojas', (select count(*) = 0 from public.nexa_messages));
call test.anon();
select test.fails('visitante não executa', format($$select public.nexa_channel_overview(%L)$$, test.get('nw_T')), '42501');
call test.su();

-- 3. Ferramentas SOMENTE de leitura (tenant e telefone vêm da conversa) -------------------------------------------------
insert into test.ctx values ('nw_cT', (test.nw_conv('5541988887777')).id::text);
select test.ok('get_store_info: dados reais da loja T',
  (select r->>'name' = 'Nexa Onda Dois' and r ? 'is_open' and r ? 'payment_methods' from (select public.service_nexa_tool(test.get('nw_cT')::uuid, 'get_store_info') r) x));
select test.ok('get_menu_categories: só categorias com produto ativo da loja T',
  (select jsonb_array_length(r->'categories') = 2 and not (r::text like '%Secreta%')
     from (select public.service_nexa_tool(test.get('nw_cT')::uuid, 'get_menu_categories') r) x));
select test.ok('search_menu sem acento acha o produto com preço e adicionais reais',
  (select (r->>'count')::int = 1 and (r->'products'->0->>'price')::numeric = 49.90
          and r->'products'->0->'addon_groups'->0->'addons'->0->>'name' = 'Catupiry'
          and (r->'products'->0->'addon_groups'->0->'addons'->0->>'price')::numeric = 8.00
     from (select public.service_nexa_tool(test.get('nw_cT')::uuid, 'search_menu', '{"query":"CALABRÉSA"}') r) x));
select test.ok('search_menu não traz produto inativo nem de outra loja',
  (select (public.service_nexa_tool(test.get('nw_cT')::uuid, 'search_menu', '{"query":"portuguesa"}')->>'count')::int = 0)
  and (select (public.service_nexa_tool(test.get('nw_cT')::uuid, 'search_menu', '{"query":"secreta"}')->>'count')::int = 0));
update public.products set sold_out_until = now() + interval '3 hours' where id = test.get('nw_p_ref')::uuid;
select test.ok('search_menu informa indisponível de hoje',
  (select (public.service_nexa_tool(test.get('nw_cT')::uuid, 'search_menu', '{"query":"refrigerante"}')->'products'->0->>'available')::boolean = false));
select test.fails('search_menu vazio', format($$select public.service_nexa_tool(%L, 'search_menu', '{}')$$, test.get('nw_cT')), '22023');
select test.fails('ferramenta fora da lista (escrita) é recusada',
  format($$select public.service_nexa_tool(%L, 'create_order', '{"items":[]}')$$, test.get('nw_cT')), '42501');
select test.fails('ferramenta fora da lista: aprovar pagamento',
  format($$select public.service_nexa_tool(%L, 'approve_payment', '{}')$$, test.get('nw_cT')), '42501');

insert into public.orders(tenant_id, number, customer_name, customer_phone, fulfillment, subtotal, total, payment_method, status, source)
values (test.get('nw_T')::uuid, 9001, 'Cliente Teste', '(41) 98888-7777', 'pickup', 49.90, 49.90, 'pix', 'preparing', 'manual'),
       (test.get('nw_T')::uuid, 9002, 'Outro Cliente', '(41) 97777-1111', 'pickup', 10, 10, 'pix', 'pending', 'manual'),
       (test.get('nw_U')::uuid, 9003, 'Cliente Teste', '(41) 98888-7777', 'pickup', 10, 10, 'pix', 'pending', 'manual');
select test.ok('get_order_status: só pedidos do telefone da conversa e da loja T',
  (select (r->>'count')::int = 1 and (r->'orders'->0->>'number')::int = 9001 and r->'orders'->0->>'status' = 'preparing'
          and not (r::text like '%address%')
     from (select public.service_nexa_tool(test.get('nw_cT')::uuid, 'get_order_status', '{}') r) x));
select test.ok('get_order_status com número de pedido de outro cliente não vaza nada',
  (select (public.service_nexa_tool(test.get('nw_cT')::uuid, 'get_order_status', '{"order_number":"9002"}')->>'count')::int = 0));
insert into test.ctx values ('nw_c8', test.nw_in('wamid.T8DIGIT0001', '554188887777', 'meu pedido?')->>'conversation_id');
select test.ok('celular sem o nono dígito (formato antigo do WhatsApp) encontra o mesmo pedido',
  (select (public.service_nexa_tool(test.get('nw_c8')::uuid, 'get_order_status', '{}')->>'count')::int = 1));

-- 4. Worker: debounce, assinatura, resposta automática, franquia, trava humana ----------------------------------------------
-- Duas mensagens seguidas: a primeira é absorvida pela segunda (uma resposta só)
insert into test.ctx values ('nw_in2', test.nw_in('wamid.T0000000002', '5541988887777', 'e a de portuguesa?')->>'message_id');
select test.ok('debounce: a mensagem anterior não gera resposta própria',
  (public.service_nexa_begin_ai_reply(test.get('nw_in1')::uuid)->>'reason') = 'debounced');
insert into test.ctx values ('nw_b1', public.service_nexa_begin_ai_reply(test.get('nw_in2')::uuid)::text);
select test.ok('a mais recente responde: contexto sem telefone do cliente, franquia reservada',
  (select r->>'action' = 'reply' and r->>'tenant_id' = test.get('nw_T') and (r->>'counted_conversation')::boolean
          and not (r::text like '%5541988887777%') and jsonb_array_length(r->'history') >= 2
          and r->'settings'->>'audio_reply_enabled' = 'false'
     from (select test.get('nw_b1')::jsonb r) x)
  and (select conversations_used = 1 and ai_replies_used = 1 from public.nexa_usage_months where tenant_id = test.get('nw_T')::uuid));
select test.ok('conversa ocupada: segundo worker espera (sem resposta duplicada)',
  (public.service_nexa_begin_ai_reply(test.get('nw_in2')::uuid)->>'action') = 'retry');
select test.fails('resposta vazia é recusada', format($$select public.service_nexa_finish_ai_reply(%L, '{"text":""}')$$, test.get('nw_cT')), '22023');
insert into test.ctx values ('nw_f1', public.service_nexa_finish_ai_reply(test.get('nw_cT')::uuid,
  jsonb_build_object('text', 'A Pizza Calabresa custa R$ 49,90.', 'audio', true,
                     'images', jsonb_build_array(jsonb_build_object('product_id', test.get('nw_p_cal')))),
  '[{"provider":"gemini","model":"m-1","modality":"text","input_tokens":120,"output_tokens":30}]')::text);
select test.ok('resposta gravada como pendente de envio; imagens e áudio ignorados com as opções desligadas',
  (select jsonb_array_length(test.get('nw_f1')::jsonb->'message_ids') = 1)
  and (select status = 'queued' and sender_type = 'ai' and media is null from public.nexa_messages
        where id = (test.get('nw_f1')::jsonb->'message_ids'->>0)::uuid)
  and (select count(*) = 1 from public.nexa_event_queue where kind = 'whatsapp.send_requested'
        and idempotency_key = 'nexa:wa:out:' || (test.get('nw_f1')::jsonb->'message_ids'->>0)));
select test.ok('consumo de IA registrado por modalidade, sem custo quando não há tabela de preços',
  (select count(*) = 1 and bool_and(modality = 'text' and estimated_cost_cents is null and input_tokens = 120)
     from public.nexa_ai_usage where tenant_id = test.get('nw_T')::uuid));
select test.ok('depois de respondida, a mesma mensagem não gera outra resposta',
  (public.service_nexa_begin_ai_reply(test.get('nw_in2')::uuid)->>'reason') = 'already_answered');

-- Imagens do catálogo: só com a opção ligada e só produto ativo da própria loja com foto
update public.nexa_tenant_settings set catalog_images_enabled = true where tenant_id = test.get('nw_T')::uuid;
insert into test.ctx values ('nw_in3', test.nw_in('wamid.T0000000003', '5541988887777', 'manda foto')->>'message_id');
select public.service_nexa_begin_ai_reply(test.get('nw_in3')::uuid);
insert into test.ctx values ('nw_f3', public.service_nexa_finish_ai_reply(test.get('nw_cT')::uuid,
     jsonb_build_object('text', 'Segue a foto.', 'images', jsonb_build_array(
       jsonb_build_object('product_id', test.get('nw_p_cal')), jsonb_build_object('product_id', test.get('nw_p_sec')),
       jsonb_build_object('product_id', test.get('nw_p_ref')))))::text);
select test.ok('imagem do catálogo validada pelo banco (produto de outra loja e sem foto são descartados)',
  jsonb_array_length(test.get('nw_f3')::jsonb->'message_ids') = 2
  and (select count(*) = 1 from public.nexa_messages where tenant_id = test.get('nw_T')::uuid and message_type = 'image'
         and media->>'product_id' = test.get('nw_p_cal')));

-- Trava de atendimento humano
call test.login('nw.owner@t.local');
select test.ok('dono assume a conversa: IA pausada', (public.nexa_conversation_set_mode(test.get('nw_cT')::uuid, 'human')->>'status') = 'human_active');
call test.su();
insert into test.ctx values ('nw_in4', test.nw_in('wamid.T0000000004', '5541988887777', 'ainda aí?')->>'message_id');
select test.ok('com humano na conversa a IA não responde',
  (public.service_nexa_begin_ai_reply(test.get('nw_in4')::uuid)->>'reason') = 'human_or_closed'
  and (test.nw_conv('5541988887777')).status = 'human_active');
update public.nexa_conversations set lock_expires_at = now() - interval '1 minute' where id = test.get('nw_cT')::uuid;
select test.ok('trava humana vencida e sem transferência aberta: IA volta a poder responder',
  (public.service_nexa_begin_ai_reply(test.get('nw_in4')::uuid)->>'action') = 'reply');
select public.service_nexa_abort_ai_reply(test.get('nw_cT')::uuid, true);
select test.ok('desistência libera a conversa e devolve a franquia reservada',
  (test.nw_conv('5541988887777')).ai_busy_until is null
  and (select ai_replies_used = 2 from public.nexa_usage_months where tenant_id = test.get('nw_T')::uuid));
select test.ok('ferramenta request_human_handoff responde human_active',
  (public.service_nexa_tool(test.get('nw_cT')::uuid, 'request_human_handoff', '{"reason":"cliente quer falar com o dono"}')->>'status') = 'human_active');
select test.ok('ferramenta request_human_handoff pausa a IA e registra a transferência', (select count(*) = 1 from public.nexa_human_handoffs where conversation_id = test.get('nw_cT')::uuid and status = 'open' and requested_by = 'ai')
  and (public.service_nexa_begin_ai_reply(test.get('nw_in4')::uuid)->>'reason') = 'human_or_closed');
select public.service_nexa_tool(test.get('nw_cT')::uuid, 'request_human_handoff', '{}');
select test.ok('pedir humano de novo não abre outra transferência', (select count(*) = 1 from public.nexa_human_handoffs where conversation_id = test.get('nw_cT')::uuid and status in ('open', 'assigned')));
call test.login('nw.owner@t.local');
select test.ok('dono devolve para a IA: transferência resolvida', (public.nexa_conversation_set_mode(test.get('nw_cT')::uuid, 'ai')->>'status') = 'ai_active');
call test.su();
select test.ok('transferência resolvida e IA volta a responder',
  (select status = 'resolved' and resolved_at is not null from public.nexa_human_handoffs where conversation_id = test.get('nw_cT')::uuid)
  and (public.service_nexa_begin_ai_reply(test.get('nw_in4')::uuid)->>'action') = 'reply');
select public.service_nexa_finish_ai_reply(test.get('nw_cT')::uuid, '{"text":"Estou aqui!"}');

-- Franquia: 4 respostas no mês (já usadas 3) -> a 5ª vai para humano, sem IA
insert into test.ctx values ('nw_in5', test.nw_in('wamid.T0000000005', '5541988887777', 'obrigado')->>'message_id');
select test.ok('última resposta da franquia ainda sai', (public.service_nexa_begin_ai_reply(test.get('nw_in5')::uuid)->>'action') = 'reply');
select public.service_nexa_finish_ai_reply(test.get('nw_cT')::uuid, '{"text":"De nada!"}');
insert into test.ctx values ('nw_in6', test.nw_in('wamid.T0000000006', '5541988887777', 'mais uma')->>'message_id');
select test.ok('franquia atingida: sem IA (política block)',
  (public.service_nexa_begin_ai_reply(test.get('nw_in6')::uuid)->>'reason') = 'quota_reached');
select test.ok('franquia atingida: conversa vai para humano, uso não passa do limite', (test.nw_conv('5541988887777')).status = 'human_active'
  and (select ai_replies_used = 4 from public.nexa_usage_months where tenant_id = test.get('nw_T')::uuid));

-- Loja sem assinatura (U) e resposta automática desligada
select test.ok('loja sem NEXA ativo: IA nunca responde',
  (public.service_nexa_begin_ai_reply((select id from public.nexa_messages where wa_message_id = 'wamid.U0000000001'))->>'reason') = 'no_access');
update public.nexa_tenant_settings set auto_reply_enabled = false where tenant_id = test.get('nw_T')::uuid;
insert into test.ctx values ('nw_in7', test.nw_in('wamid.T0000000007', '5541966665555', 'oi')->>'message_id');
select test.ok('resposta automática desligada: IA não responde',
  (public.service_nexa_begin_ai_reply(test.get('nw_in7')::uuid)->>'reason') = 'auto_reply_off');
update public.nexa_tenant_settings set auto_reply_enabled = true where tenant_id = test.get('nw_T')::uuid;
update public.nexa_whatsapp_accounts set status = 'disconnected' where tenant_id = test.get('nw_T')::uuid;
select test.ok('WhatsApp desconectado: entrada recusada e IA não responde',
  (test.nw_in('wamid.T0000000008', '5541966665555', 'oi')->>'status') = 'account_inactive'
  and (public.service_nexa_begin_ai_reply(test.get('nw_in7')::uuid)->>'reason') = 'whatsapp_not_connected');
update public.nexa_whatsapp_accounts set status = 'connected' where tenant_id = test.get('nw_T')::uuid;

-- 5. Envio e status de entrega -----------------------------------------------------------------------------------------
insert into test.ctx values ('nw_out1', test.get('nw_f1')::jsonb->'message_ids'->>0);
select test.ok('dados de envio: destino da conversa, número da loja; sem token fora do Vault',
  (select r->>'action' = 'send' and r->>'to' = '5541988887777' and r->>'phone_number_id' = '5541000000001' and r->>'token' is null
     from (select public.service_nexa_outbound(test.get('nw_out1')::uuid) r) x));
select test.ok('envio confirmado grava o wamid', public.service_nexa_mark_sent(test.get('nw_out1')::uuid, 'wamid.OUT000000001') = 'sent');
select test.ok('envio repetido devolve o status atual', public.service_nexa_mark_sent(test.get('nw_out1')::uuid, 'wamid.OUT000000099') = 'sent');
select test.ok('envio repetido não muda nada', (test.nw_msg('nw_out1')).wa_message_id = 'wamid.OUT000000001'
  and (public.service_nexa_outbound(test.get('nw_out1')::uuid)->>'action') = 'skip');
select test.ok('status avança para entregue', public.service_nexa_apply_status('wamid.OUT000000001', 'delivered') = 'delivered');
select test.ok('status avança para lido', public.service_nexa_apply_status('wamid.OUT000000001', 'read') = 'read');
select test.ok('entregue atrasado não volta', public.service_nexa_apply_status('wamid.OUT000000001', 'delivered') = 'read');
select test.ok('falha não desfaz lido', public.service_nexa_apply_status('wamid.OUT000000001', 'failed', 'x') = 'read');
select test.ok('mensagem continua lida', (test.nw_msg('nw_out1')).status = 'read');
select test.ok('status de wamid desconhecido e status estranho são ignorados',
  public.service_nexa_apply_status('wamid.NAOEXISTE001', 'read') = 'unknown'
  and public.service_nexa_apply_status('wamid.OUT000000001', 'deleted') = 'ignored');
insert into test.ctx values ('nw_out2', (select id::text from public.nexa_messages where tenant_id = test.get('nw_T')::uuid and body = 'De nada!'));
update public.nexa_conversations set last_inbound_at = now() - interval '25 hours' where id = test.get('nw_cT')::uuid;
select test.ok('fora da janela de 24 h não envia mensagem livre',
  (public.service_nexa_outbound(test.get('nw_out2')::uuid)->>'reason') = 'outside_24h_window');
select test.ok('acesso à mídia sem token configurado não libera nada',
  (select (r->>'ok')::boolean = false and r->>'reason' = 'token_not_configured' and r->>'token' is null
     from (select public.service_nexa_media_access(test.get('nw_cT')::uuid) r) x));
select test.ok('falha de envio registrada', public.service_nexa_mark_sent(test.get('nw_out2')::uuid, null, 'outside_24h_window') = 'failed');

-- 6. Fila: retirada por tipo, skip locked, dead letter --------------------------------------------------------------------
update public.nexa_event_queue set available_at = now() - interval '1 second' where kind like 'whatsapp.%' and status = 'pending';
create temp table nw_claim1 as select * from public.service_nexa_claim_events_by_kind('w1', array['whatsapp.message_received'], 100);
select test.ok('worker de entrada só pega eventos de entrada',
  (select count(*) >= 5 and bool_and(kind = 'whatsapp.message_received' and status = 'processing') from nw_claim1));
select test.ok('outro worker não pega o que está em processamento (skip locked)',
  (select count(*) = 0 from public.service_nexa_claim_events_by_kind('w2', array['whatsapp.message_received'], 100)));
select test.ok('worker de envio pega só os envios',
  (select count(*) >= 1 and bool_and(kind = 'whatsapp.send_requested') from public.service_nexa_claim_events_by_kind('s1', array['whatsapp.send_requested'], 100)));
select test.fails('tipos obrigatórios', $$select * from public.service_nexa_claim_events_by_kind('w', '{}', 10)$$, '22023');
update public.nexa_event_queue set attempts = max_attempts where id = (select min(id) from nw_claim1);
select test.ok('falha na última tentativa vai para a dead letter',
  public.service_nexa_finish_event((select min(id) from nw_claim1), false, 'erro') = 'dead');
select test.ok('dead letter com data', (select dead_lettered_at is not null from public.nexa_event_queue where id = (select min(id) from nw_claim1)));
update public.nexa_event_queue set locked_at = now() - interval '11 minutes', attempts = max_attempts
 where id = (select max(id) from nw_claim1);
select test.ok('processamento esquecido sem tentativas restantes não é pego de novo',
  (select count(*) = 0 from public.service_nexa_claim_events_by_kind('w3', array['whatsapp.message_received'], 100) e where e.id = (select max(id) from nw_claim1)));
select test.ok('processamento esquecido sem tentativas restantes vai para a dead letter', (select status = 'dead' and dead_lettered_at is not null from public.nexa_event_queue where id = (select max(id) from nw_claim1)));

-- 7. Integridade ----------------------------------------------------------------------------------------------------------
select test.ok('nenhum pedido, produto ou pagamento foi criado/alterado pelas ferramentas',
  (select count(*) = 3 from public.orders where number in (9001, 9002, 9003))
  and (select price = 49.90 and is_active from public.products where id = test.get('nw_p_cal')::uuid));
select test.ok('plano principal, planos e preços intactos', test.nw_main_fp() = test.get('nw_main0'));
select test.ok('nenhuma permissão nexa.* concedida fora da loja T',
  not exists (select 1 from public.role_permissions where permission_key like 'nexa.%'
                and tenant_id not in (test.get('nw_T')::uuid, coalesce(test.get('nx_T')::uuid, test.get('nw_T')::uuid))));
select test.ok('vendas continuam fechadas', (select not accepting_new from public.nexa_settings));

select count(*) from test.results;
