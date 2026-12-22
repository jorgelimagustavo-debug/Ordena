-- =============================================================================
-- ORDENA NEXA — Onda 3 (migration 0049): Central de atendimento, pedido com confirmação explícita e agendamento da fila.
-- Pedido: valores só do motor da vitrine, resumo montado no banco, criado somente com o SIM do cliente e pelo mesmo
-- caminho da vitrine; nada muda com preço alterado, loja fechada, prazo vencido ou atendimento humano.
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
    raise exception 'ABORTADO: 99_nexa_wave3.sql só roda no banco local descartável (dados reais detectados)';
  end if;
end $$;

-- 0. Aditiva e fechada ----------------------------------------------------------------------------------------
select test.ok('rascunhos de pedido com RLS; cliente não grava; visitante não lê',
  (select relrowsecurity from pg_class where oid = 'public.nexa_order_drafts'::regclass)
  and not has_table_privilege('authenticated', 'public.nexa_order_drafts', 'insert')
  and not has_table_privilege('authenticated', 'public.nexa_order_drafts', 'update')
  and not has_table_privilege('anon', 'public.nexa_order_drafts', 'select'));
select test.ok('pedidos pelo WhatsApp desligados por padrão',
  (select column_default = 'false' from information_schema.columns where table_name = 'nexa_tenant_settings' and column_name = 'order_taking_enabled'));
select test.ok('funções de serviço da Onda 3 fora do alcance do cliente; Central fora do visitante',
  not has_function_privilege('authenticated', 'public.service_nexa_order_confirmation(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.service_nexa_claim_event_by_key(text, text)', 'execute')
  and not has_function_privilege('authenticated', 'public.service_nexa_queue_due(integer)', 'execute')
  and not has_function_privilege('authenticated', 'private.nexa_tick()', 'execute')
  and not has_function_privilege('authenticated', 'private.nexa_prepare_order(public.nexa_conversations, jsonb)', 'execute')
  and not has_function_privilege('anon', 'public.nexa_inbox(uuid, text, integer)', 'execute')
  and not has_function_privilege('anon', 'public.nexa_send_human_message(uuid, text)', 'execute')
  and not has_function_privilege('anon', 'public.nexa_conversation_thread(uuid, integer)', 'execute'));
select test.ok('nenhuma chave estrangeira nova para o plano principal',
  not exists (select 1 from pg_constraint where contype = 'f' and conrelid = 'public.nexa_order_drafts'::regclass
                and confrelid in ('public.subscriptions'::regclass, 'public.billing_checkouts'::regclass, 'public.plans'::regclass)));

create function test.n3_main_fp() returns text language sql stable security definer as $$
  select md5(coalesce((select string_agg(to_jsonb(s)::text, '' order by s.id) from public.subscriptions s), '')
          || coalesce((select string_agg(to_jsonb(c)::text, '' order by c.id) from public.billing_checkouts c), '')
          || coalesce((select string_agg(to_jsonb(v)::text, '' order by v.id) from public.plan_versions v), '')
          || coalesce((select string_agg(to_jsonb(p)::text, '' order by p.id) from public.plans p), '')) $$;
create function test.n3_conv(p_wa text) returns public.nexa_conversations language sql stable security definer as
  $$ select * from public.nexa_conversations where customer_wa_id = p_wa and tenant_id = test.get('n3_T')::uuid $$;
create function test.n3_in(p_wamid text, p_from text, p_text text, p_type text default 'text', p_pnid text default '5541000000031')
returns jsonb language sql security definer as $$
  select public.service_nexa_ingest_inbound(p_pnid, jsonb_build_object('wa_message_id', p_wamid, 'from', p_from, 'type', p_type,
           'text', p_text, 'profile_name', 'Cliente Três', 'timestamp', extract(epoch from now())::bigint::text,
           'media', case when p_type in ('audio', 'image') then jsonb_build_object('id', 'MEDIA' || p_wamid, 'mime_type', 'image/jpeg', 'caption', p_text) end)) $$;
create function test.n3_prep(p_wa text, p_args jsonb) returns jsonb language sql security definer as
  $$ select public.service_nexa_tool((test.n3_conv(p_wa)).id, 'prepare_order', p_args) $$;
create function test.n3_draft(p_id text) returns public.nexa_order_drafts language sql stable security definer as
  $$ select * from public.nexa_order_drafts where id = test.get(p_id)::uuid $$;
-- Mensagem do cliente "um instante depois" do rascunho (o SIM precisa vir depois do resumo)
create function test.n3_reply(p_wamid text, p_from text, p_text text) returns uuid language plpgsql security definer as $$
declare v jsonb;
begin
  v := test.n3_in(p_wamid, p_from, p_text);
  update public.nexa_messages set created_at = clock_timestamp() + interval '1 second' where id = (v->>'message_id')::uuid;
  return (v->>'message_id')::uuid;
end $$;
grant execute on all functions in schema test to anon, authenticated;

insert into auth.users(email) values ('n3.owner@t.local'), ('n3.man@t.local'), ('n3.wai@t.local'), ('n3.other@t.local'), ('n3.powner@t.local');
insert into public.platform_admins(user_id, role) values (test.uid('n3.powner@t.local'), 'platform_owner');
call test.login('n3.owner@t.local');
insert into test.ctx values ('n3_T', public.create_tenant('Nexa Onda Tres', 'nexa-onda-tres-db', '41999997031', 'pro', 'pizzaria')::text);
insert into test.ctx values ('n3_m_man', public.add_member(test.get('n3_T')::uuid, 'n3.man@t.local', (select id from public.roles where tenant_id = test.get('n3_T')::uuid and key = 'manager'), 'Gerente Três')::text);
insert into test.ctx values ('n3_m_wai', public.add_member(test.get('n3_T')::uuid, 'n3.wai@t.local', (select id from public.roles where tenant_id = test.get('n3_T')::uuid and key = 'waiter'), 'Garçom Três')::text);
call test.login('n3.other@t.local');
insert into test.ctx values ('n3_U', public.create_tenant('Outra Onda Tres', 'outra-onda-tres-db', '41999997032', 'pro', 'pizzaria')::text);
call test.su();
insert into test.ctx values ('n3_main0', test.n3_main_fp());

call test.login('n3.powner@t.local');
select public.nexa_admin_publish_offer(99.90, 100, 100, 'Onda 3 (teste)');
call test.su();
update public.nexa_settings set accepting_new = true, ai_debounce_seconds = 0;
call test.login('n3.owner@t.local');
insert into test.ctx values ('n3_ck', public.nexa_request_checkout(test.get('n3_T')::uuid, 99.90)->>'checkout_id');
call test.su();
select public.service_nexa_apply_checkout(test.get('n3_ck')::uuid, 'approved', 'MP-N3-1', 99.90, '{}');
update public.nexa_settings set accepting_new = false;
insert into public.nexa_whatsapp_accounts(tenant_id, connection_mode, status, display_phone, phone_number_id, waba_id, verified_at)
values (test.get('n3_T')::uuid, 'direct_cloud_api', 'connected', '+5541999997031', '5541000000031', '900000000031', now()),
       (test.get('n3_U')::uuid, 'direct_cloud_api', 'connected', '+5541999997032', '5541000000032', '900000000032', now());
insert into public.nexa_tenant_settings(tenant_id, auto_reply_enabled, onboarding_done) values (test.get('n3_T')::uuid, true, true),
  (test.get('n3_U')::uuid, true, true);
update public.tenant_settings set is_open_override = true, storefront_published = true, payment_methods = array['pix', 'cash'],
       accepts_delivery = true, accepts_pickup = true, min_order_value = 0, default_delivery_fee = 7.00
 where tenant_id in (test.get('n3_T')::uuid, test.get('n3_U')::uuid);

insert into public.categories(tenant_id, name) values (test.get('n3_T')::uuid, 'Pizzas'), (test.get('n3_U')::uuid, 'Pizzas');
insert into public.products(tenant_id, category_id, name, price) values
  (test.get('n3_T')::uuid, (select id from public.categories where tenant_id = test.get('n3_T')::uuid), 'Pizza Mussarela', 45.00),
  (test.get('n3_U')::uuid, (select id from public.categories where tenant_id = test.get('n3_U')::uuid), 'Pizza da Outra', 10.00);
insert into test.ctx values ('n3_p', (select id::text from public.products where name = 'Pizza Mussarela'));
insert into test.ctx values ('n3_pU', (select id::text from public.products where name = 'Pizza da Outra'));
insert into public.product_addon_groups(tenant_id, product_id, name, min_select, max_select)
values (test.get('n3_T')::uuid, test.get('n3_p')::uuid, 'Borda', 0, 1);
insert into public.product_addons(tenant_id, group_id, name, price)
values (test.get('n3_T')::uuid, (select id from public.product_addon_groups where product_id = test.get('n3_p')::uuid), 'Cheddar', 5.50);
insert into test.ctx values ('n3_add', (select id::text from public.product_addons where name = 'Cheddar'));

select test.n3_in('wamid.N3A00000001', '5541977770001', 'quero uma pizza');
insert into test.ctx values ('n3_items', format('[{"product_id":"%s","quantity":2,"addon_ids":["%s"]}]', test.get('n3_p'), test.get('n3_add')));

-- 1. Preparar pedido: só com a opção ligada; valores do motor da vitrine; resumo do banco --------------------------------
select test.ok('opção desligada: a ferramenta recusa e orienta o cardápio',
  test.n3_prep('5541977770001', jsonb_build_object('items', test.get('n3_items')::jsonb, 'fulfillment', 'pickup', 'payment_method', 'pix')) ? 'error'
  and not exists (select 1 from public.nexa_order_drafts where tenant_id = test.get('n3_T')::uuid));
call test.login('n3.owner@t.local');
select test.ok('dono liga pedidos pelo WhatsApp',
  (public.nexa_save_channel_options(test.get('n3_T')::uuid, '{"order_taking_enabled": true}')->>'order_taking_enabled')::boolean);
call test.login('n3.other@t.local');
select test.fails('dono de outra loja não altera as opções', format($$select public.nexa_save_channel_options(%L, '{"order_taking_enabled": false}')$$, test.get('n3_T')), '42501');
call test.su();
select test.ok('início da resposta da IA informa a opção de pedidos',
  (public.service_nexa_begin_ai_reply((select id from public.nexa_messages where wa_message_id = 'wamid.N3A00000001'))->'settings'->>'order_taking_enabled')::boolean);
select public.service_nexa_abort_ai_reply((test.n3_conv('5541977770001')).id, true);

select test.ok('produto de outra loja é recusado (mensagem para a IA, sem rascunho)',
  test.n3_prep('5541977770001', jsonb_build_object('items', jsonb_build_array(jsonb_build_object('product_id', test.get('n3_pU'))),
    'fulfillment', 'pickup', 'payment_method', 'pix'))->>'error' ilike '%indispon%');
select test.ok('id que não é UUID é recusado',
  test.n3_prep('5541977770001', '{"items":[{"product_id":"pizza"}],"fulfillment":"pickup","payment_method":"pix"}') ? 'error');
select test.ok('forma de pagamento não aceita é recusada',
  test.n3_prep('5541977770001', jsonb_build_object('items', test.get('n3_items')::jsonb, 'fulfillment', 'pickup', 'payment_method', 'credit_card'))->>'error' ilike '%pagamento%');
select test.ok('entrega sem endereço é recusada',
  test.n3_prep('5541977770001', jsonb_build_object('items', test.get('n3_items')::jsonb, 'fulfillment', 'delivery', 'payment_method', 'pix'))->>'error' ilike '%endere%');
select test.ok('nenhum rascunho criado pelas tentativas inválidas', not exists (select 1 from public.nexa_order_drafts where tenant_id = test.get('n3_T')::uuid));

insert into test.ctx values ('n3_d1', test.n3_prep('5541977770001', jsonb_build_object('items', test.get('n3_items')::jsonb,
  'fulfillment', 'delivery', 'payment_method', 'cash', 'change_for', '150', 'total', 1, 'price', 1,
  'address', jsonb_build_object('street', 'Rua das Flores', 'number', '10', 'neighborhood', 'Centro')))->>'draft_id');
select test.ok('rascunho com total do banco (2 x (45,00 + 5,50) + entrega 7,00), ignorando valores enviados pela IA',
  (test.n3_draft('n3_d1')).total = 108.00 and (test.n3_draft('n3_d1')).status = 'awaiting_confirmation');
select test.ok('resumo montado no banco com itens, entrega, total, troco e pedido de SIM',
  (test.n3_draft('n3_d1')).summary like '%2x Pizza Mussarela (Cheddar) — R$ 101,00%'
  and (test.n3_draft('n3_d1')).summary like '%Entrega: R$ 7,00%'
  and (test.n3_draft('n3_d1')).summary like '%*Total: R$ 108,00*%'
  and (test.n3_draft('n3_d1')).summary like '%troco para R$ 150,00%'
  and (test.n3_draft('n3_d1')).summary like '%Responda *SIM* para confirmar%');
select test.ok('o nome vem do perfil do WhatsApp quando a IA não informa', (test.n3_draft('n3_d1')).customer_name = 'Cliente Três');
insert into test.ctx values ('n3_d2', test.n3_prep('5541977770001', jsonb_build_object('items', test.get('n3_items')::jsonb,
  'fulfillment', 'pickup', 'payment_method', 'pix', 'customer_name', 'Ana'))->>'draft_id');
select test.ok('novo resumo substitui o anterior (só um aguardando por conversa)',
  (test.n3_draft('n3_d1')).status = 'replaced' and (test.n3_draft('n3_d2')).total = 101.00
  and (select count(*) = 1 from public.nexa_order_drafts where conversation_id = (test.n3_conv('5541977770001')).id and status = 'awaiting_confirmation'));
select test.ok('Pix e retirada: resumo sem linha de troco', (test.n3_draft('n3_d2')).summary like '%Pagamento: Pix%'
  and (test.n3_draft('n3_d2')).summary not like '%troco%' and (test.n3_draft('n3_d2')).summary like '%Retirada na loja%');
select test.ok('preparar não cria pedido', not exists (select 1 from public.orders where tenant_id = test.get('n3_T')::uuid));

-- 2. Confirmação explícita ------------------------------------------------------------------------------------------
insert into test.ctx values ('n3_r1', test.n3_reply('wamid.N3A00000002', '5541977770001', 'tem refri?')::text);
select test.ok('mensagem que não é SIM/NÃO não confirma nada', public.service_nexa_order_confirmation(test.get('n3_r1')::uuid)->>'action' = 'none'
  and (test.n3_draft('n3_d2')).status = 'awaiting_confirmation');
insert into test.ctx values ('n3_r2', test.n3_reply('wamid.N3A00000003', '5541977770001', 'Sim!')::text);
insert into test.ctx values ('n3_c1', public.service_nexa_order_confirmation(test.get('n3_r2')::uuid)::text);
select test.ok('SIM confirma: pedido criado pelo caminho da vitrine',
  test.get('n3_c1')::jsonb->>'action' = 'confirmed'
  and (select count(*) = 1 from public.orders where tenant_id = test.get('n3_T')::uuid));
select test.ok('pedido com o total do resumo, origem vitrine, telefone da conversa e marcação NEXA',
  (select o.total = 101.00 and o.source = 'storefront' and o.status = 'pending' and o.customer_name = 'Ana'
          and o.notes like 'Pedido via WhatsApp (NEXA)%' and o.fulfillment = 'pickup' and o.payment_method = 'pix'
          and private.normalize_phone(o.customer_phone) = any(private.nexa_phone_variants('5541977770001'))
     from public.orders o where o.id = (test.get('n3_c1')::jsonb->>'order_id')::uuid));
select test.ok('itens do pedido iguais ao cálculo do banco',
  (select count(*) = 1 and sum(quantity) = 2 and sum(total) = 101.00 from public.order_items where order_id = (test.get('n3_c1')::jsonb->>'order_id')::uuid));
select test.ok('rascunho confirmado e ligado ao pedido',
  (test.n3_draft('n3_d2')).status = 'confirmed' and (test.n3_draft('n3_d2')).order_id = (test.get('n3_c1')::jsonb->>'order_id')::uuid);
select test.ok('resposta fixa do sistema com número e total, na fila de envio',
  (select m.sender_type = 'system' and m.status = 'queued' and m.body like 'Pedido nº % confirmado! ✅ Total: R$ 101,00.%'
     from public.nexa_messages m where m.id = (test.get('n3_c1')::jsonb->>'message_id')::uuid)
  and exists (select 1 from public.nexa_event_queue where idempotency_key = 'nexa:wa:out:' || (test.get('n3_c1')::jsonb->>'message_id')));
select test.ok('SIM repetido não cria outro pedido',
  public.service_nexa_order_confirmation(test.get('n3_r2')::uuid)->>'action' = 'none'
  and (select count(*) = 1 from public.orders where tenant_id = test.get('n3_T')::uuid));

-- NÃO cancela
insert into test.ctx values ('n3_d3', test.n3_prep('5541977770001', jsonb_build_object('items', test.get('n3_items')::jsonb, 'fulfillment', 'pickup', 'payment_method', 'pix'))->>'draft_id');
insert into test.ctx values ('n3_r3', test.n3_reply('wamid.N3A00000004', '5541977770001', 'não')::text);
insert into test.ctx values ('n3_r3x', public.service_nexa_order_confirmation(test.get('n3_r3')::uuid)->>'action');
select test.ok('NÃO cancela o rascunho sem criar pedido',
  test.get('n3_r3x') = 'canceled'
  and (test.n3_draft('n3_d3')).status = 'canceled' and (select count(*) = 1 from public.orders where tenant_id = test.get('n3_T')::uuid));

-- Preço mudou depois do resumo
insert into test.ctx values ('n3_d4', test.n3_prep('5541977770001', jsonb_build_object('items', test.get('n3_items')::jsonb, 'fulfillment', 'pickup', 'payment_method', 'pix'))->>'draft_id');
update public.products set price = 47.00 where id = test.get('n3_p')::uuid;
insert into test.ctx values ('n3_r4', test.n3_reply('wamid.N3A00000005', '5541977770001', 'confirmo')::text);
insert into test.ctx values ('n3_r4x', public.service_nexa_order_confirmation(test.get('n3_r4')::uuid)->>'action');
select test.ok('preço mudou: não registra, marca desatualizado e avisa',
  test.get('n3_r4x') = 'stale'
  and (test.n3_draft('n3_d4')).status = 'stale' and (select count(*) = 1 from public.orders where tenant_id = test.get('n3_T')::uuid));
update public.products set price = 45.00 where id = test.get('n3_p')::uuid;

-- Loja fechou depois do resumo
insert into test.ctx values ('n3_d5', test.n3_prep('5541977770001', jsonb_build_object('items', test.get('n3_items')::jsonb, 'fulfillment', 'pickup', 'payment_method', 'pix'))->>'draft_id');
update public.tenant_settings set is_open_override = false where tenant_id = test.get('n3_T')::uuid;
insert into test.ctx values ('n3_r5', test.n3_reply('wamid.N3A00000006', '5541977770001', 'sim')::text);
insert into test.ctx values ('n3_c5', public.service_nexa_order_confirmation(test.get('n3_r5')::uuid)::text);
select test.ok('loja fechada: falha explicada ao cliente, sem pedido',
  test.get('n3_c5')::jsonb->>'action' = 'failed' and test.get('n3_c5')::jsonb->>'error' ilike '%fechada%'
  and (test.n3_draft('n3_d5')).status = 'failed' and (select count(*) = 1 from public.orders where tenant_id = test.get('n3_T')::uuid));
update public.tenant_settings set is_open_override = true where tenant_id = test.get('n3_T')::uuid;

-- Prazo vencido
insert into test.ctx values ('n3_d6', test.n3_prep('5541977770001', jsonb_build_object('items', test.get('n3_items')::jsonb, 'fulfillment', 'pickup', 'payment_method', 'pix'))->>'draft_id');
update public.nexa_order_drafts set expires_at = now() - interval '1 minute' where id = test.get('n3_d6')::uuid;
insert into test.ctx values ('n3_r6', test.n3_reply('wamid.N3A00000007', '5541977770001', 'sim')::text);
insert into test.ctx values ('n3_r6x', public.service_nexa_order_confirmation(test.get('n3_r6')::uuid)->>'action');
select test.ok('resumo vencido: SIM não confirma', test.get('n3_r6x') = 'none'
  and (test.n3_draft('n3_d6')).status = 'expired' and (select count(*) = 1 from public.orders where tenant_id = test.get('n3_T')::uuid));

-- SIM antes do resumo e SIM com atendimento humano
insert into test.ctx values ('n3_early', test.n3_in('wamid.N3A00000008', '5541977770001', 'sim')->>'message_id');
update public.nexa_messages set created_at = now() - interval '1 minute' where id = test.get('n3_early')::uuid;
insert into test.ctx values ('n3_d7', test.n3_prep('5541977770001', jsonb_build_object('items', test.get('n3_items')::jsonb, 'fulfillment', 'pickup', 'payment_method', 'pix'))->>'draft_id');
select test.ok('SIM enviado antes do resumo não vale', public.service_nexa_order_confirmation(test.get('n3_early')::uuid)->>'action' = 'none'
  and (test.n3_draft('n3_d7')).status = 'awaiting_confirmation');
update public.nexa_conversations set status = 'human_active', lock_expires_at = now() + interval '10 minutes' where id = (test.n3_conv('5541977770001')).id;
insert into test.ctx values ('n3_r7', test.n3_reply('wamid.N3A00000009', '5541977770001', 'sim')::text);
select test.ok('com a equipe atendendo, SIM não confirma automaticamente', public.service_nexa_order_confirmation(test.get('n3_r7')::uuid)->>'action' = 'none'
  and (test.n3_draft('n3_d7')).status = 'awaiting_confirmation' and (select count(*) = 1 from public.orders where tenant_id = test.get('n3_T')::uuid));
update public.nexa_conversations set status = 'ai_active', lock_expires_at = null where id = (test.n3_conv('5541977770001')).id;

-- 3. Transbordo com tipo e mensagem de origem (comprovante) -------------------------------------------------------------
select test.n3_in('wamid.N3B00000001', '5541977770002', 'segue o comprovante', 'image');
select private.nexa_open_handoff((test.n3_conv('5541977770002')).id, 'Cliente enviou comprovante de pagamento', 'ai');
select test.ok('transbordo de comprovante classificado e ligado à foto',
  (select h.kind = 'payment_proof' and h.message_id = (select id from public.nexa_messages where wa_message_id = 'wamid.N3B00000001')
     from public.nexa_human_handoffs h where h.conversation_id = (test.n3_conv('5541977770002')).id and h.status = 'open'));
select test.n3_in('wamid.N3C00000001', '5541977770003', 'quero falar com alguém');
select private.nexa_open_handoff((test.n3_conv('5541977770003')).id, 'cliente pediu atendimento humano', 'ai');
select test.ok('pedido de pessoa classificado como request',
  (select kind = 'request' from public.nexa_human_handoffs where conversation_id = (test.n3_conv('5541977770003')).id));

-- 4. Central de atendimento ---------------------------------------------------------------------------------------------
call test.login('n3.owner@t.local');
insert into test.ctx values ('n3_inbox', public.nexa_inbox(test.get('n3_T')::uuid)::text);
select test.ok('Central: conversas, contadores e fila com comprovante primeiro',
  jsonb_array_length(test.get('n3_inbox')::jsonb->'conversations') = 3
  and (test.get('n3_inbox')::jsonb->'counts'->>'handoffs')::int = 2
  and (test.get('n3_inbox')::jsonb->'counts'->>'payment_proofs')::int = 1
  and test.get('n3_inbox')::jsonb->'handoffs'->0->>'kind' = 'payment_proof');
select test.ok('Central mostra o rascunho aguardando confirmação',
  exists (select 1 from jsonb_array_elements(test.get('n3_inbox')::jsonb->'conversations') c
           where c->>'customer_wa_id' = '5541977770001' and (c->'draft'->>'total')::numeric = 101.00));
select test.ok('filtro de transbordos', jsonb_array_length(public.nexa_inbox(test.get('n3_T')::uuid, 'handoffs')->'conversations') = 2);
select test.fails('filtro inválido', format($$select public.nexa_inbox(%L, 'tudo')$$, test.get('n3_T')), '22023');
insert into test.ctx values ('n3_thread', public.nexa_conversation_thread((test.n3_conv('5541977770001')).id)::text);
select test.ok('histórico com as mensagens do cliente e as respostas do sistema',
  (select count(*) >= 9 from jsonb_array_elements(test.get('n3_thread')::jsonb->'messages'))
  and exists (select 1 from jsonb_array_elements(test.get('n3_thread')::jsonb->'messages') m where m->>'sender_type' = 'system'));
select test.ok('histórico traz os últimos resumos (até 5)', jsonb_array_length(test.get('n3_thread')::jsonb->'drafts') = 5);
select test.ok('referência da foto do comprovante para a Central (sem token)',
  (select r->>'media_id' = 'MEDIAwamid.N3B00000001' and not (r ? 'token')
     from (select public.nexa_message_media_ref((select id from public.nexa_messages where wa_message_id = 'wamid.N3B00000001')) r) x));
select test.fails('mensagem sem mídia', format($$select public.nexa_message_media_ref(%L)$$,
  (select id from public.nexa_messages where wa_message_id = 'wamid.N3C00000001')), '22023');

insert into test.ctx values ('n3_h1', public.nexa_send_human_message((test.n3_conv('5541977770003')).id, 'Oi! Aqui é a Ana, da loja.')->>'message_id');
call test.su();
select test.ok('resposta da equipe: conversa assumida, transbordo atribuído, mensagem na fila',
  (test.n3_conv('5541977770003')).status = 'human_active' and (test.n3_conv('5541977770003')).locked_by = test.uid('n3.owner@t.local')
  and (select status = 'assigned' and assigned_to = test.uid('n3.owner@t.local') from public.nexa_human_handoffs where conversation_id = (test.n3_conv('5541977770003')).id)
  and (select sender_type = 'human' and status = 'queued' and sender_user_id = test.uid('n3.owner@t.local') from public.nexa_messages where id = test.get('n3_h1')::uuid)
  and exists (select 1 from public.nexa_event_queue where idempotency_key = 'nexa:wa:out:' || test.get('n3_h1')));
update public.nexa_conversations set last_inbound_at = now() - interval '25 hours' where id = (test.n3_conv('5541977770002')).id;
call test.login('n3.owner@t.local');
select test.fails('fora da janela de 24 h a equipe não envia texto livre',
  format($$select public.nexa_send_human_message(%L, 'oi')$$, (test.n3_conv('5541977770002')).id), '22023');
select test.fails('mensagem vazia', format($$select public.nexa_send_human_message(%L, '  ')$$, (test.n3_conv('5541977770003')).id), '22023');

-- Papéis e isolamento
call test.login('n3.man@t.local');
select test.fails('gerente sem nexa.manage não abre a Central', format($$select public.nexa_inbox(%L)$$, test.get('n3_T')), '42501');
call test.su();
insert into public.role_permissions(role_id, tenant_id, permission_key)
select r.id, r.tenant_id, k from public.roles r, unnest(array['nexa.view', 'nexa.manage']) k
 where r.tenant_id = test.get('n3_T')::uuid and r.key in ('manager', 'waiter');
call test.login('n3.man@t.local');
select test.ok('gerente com nexa.manage abre a Central', jsonb_array_length(public.nexa_inbox(test.get('n3_T')::uuid)->'conversations') = 3);
select test.ok('gerente lê os rascunhos da própria loja', (select count(*) >= 6 from public.nexa_order_drafts));
call test.login('n3.wai@t.local');
select test.fails('Garçom não abre a Central (mesmo com a permissão marcada)', format($$select public.nexa_inbox(%L)$$, test.get('n3_T')), '42501');
select test.fails('Garçom não responde clientes', format($$select public.nexa_send_human_message(%L, 'oi')$$, (test.n3_conv('5541977770003')).id), '42501');
select test.fails('Garçom não vê o histórico', format($$select public.nexa_conversation_thread(%L)$$, (test.n3_conv('5541977770001')).id), '42501');
select test.ok('Garçom não lê rascunhos', (select count(*) = 0 from public.nexa_order_drafts));
call test.login('n3.other@t.local');
select test.fails('dono de outra loja não abre a Central da loja T', format($$select public.nexa_inbox(%L)$$, test.get('n3_T')), '42501');
select test.fails('dono de outra loja não vê conversa da loja T', format($$select public.nexa_conversation_thread(%L)$$, (test.n3_conv('5541977770001')).id), '42501');
select test.fails('dono de outra loja não responde cliente da loja T', format($$select public.nexa_send_human_message(%L, 'oi')$$, (test.n3_conv('5541977770003')).id), '42501');
select test.ok('outra loja não lê rascunhos da loja T', (select count(*) = 0 from public.nexa_order_drafts));
call test.su();

-- 5. Fila: envio imediato por chave e rotina por minuto -------------------------------------------------------------------
create temp table n3_k1 as select * from public.service_nexa_claim_event_by_key('central', 'nexa:wa:out:' || test.get('n3_h1'));
select test.ok('envio pedido pela Central reserva o próprio evento', (select count(*) = 1 and bool_and(status = 'processing') from n3_k1));
select test.ok('o mesmo envio não é reservado duas vezes',
  (select count(*) = 0 from public.service_nexa_claim_event_by_key('central2', 'nexa:wa:out:' || test.get('n3_h1'))));
select test.ok('fila informa eventos vencidos', (public.service_nexa_queue_due(0)->>'due')::int >= 1);
update public.nexa_order_drafts set expires_at = now() - interval '1 minute' where id = test.get('n3_d7')::uuid;
insert into test.ctx values ('n3_old', private.nexa_enqueue(test.get('n3_T')::uuid, 'whatsapp.message_received', 'nexa:test:old', '{}')::text);
update public.nexa_event_queue set created_at = now() - interval '31 minutes' where id = test.get('n3_old')::bigint;
insert into test.ctx values ('n3_tick', private.nexa_tick()::text);
select test.ok('rotina: vence rascunhos, manda respostas velhas para a dead letter e não chama nada sem pg_net',
  (test.get('n3_tick')::jsonb->>'drafts_expired')::int >= 1 and (test.n3_draft('n3_d7')).status = 'expired'
  and (select status = 'dead' and last_error = 'resposta vencida' from public.nexa_event_queue where id = test.get('n3_old')::bigint)
  and not (test.get('n3_tick')::jsonb->>'worker_called')::boolean);

-- 6. Integridade --------------------------------------------------------------------------------------------------------
select test.ok('a outra loja não recebeu pedido nem rascunho', not exists (select 1 from public.orders where tenant_id = test.get('n3_U')::uuid)
  and not exists (select 1 from public.nexa_order_drafts where tenant_id = test.get('n3_U')::uuid));
select test.ok('plano principal, planos e preços intactos', test.n3_main_fp() = test.get('n3_main0'));
select test.ok('vendas do NEXA continuam fechadas', (select not accepting_new from public.nexa_settings));

select count(*) from test.results;
