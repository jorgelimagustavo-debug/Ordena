-- =============================================================================
-- ORDENA — WhatsApp fase 1 (wa.me): número da loja, modo, mensagem pós-pedido.
-- Roda depois de 10_security_and_engine.sql (reaproveita a loja A e o produto p1).
-- =============================================================================
\set ON_ERROR_STOP 1
set client_min_messages = warning;
call test.su();

select test.ok('whatsapp_mode padrão é link', (select whatsapp_mode from public.tenant_settings where tenant_id = test.get('A')::uuid) = 'link');
select test.fails('whatsapp_mode desconhecido', format($$update public.tenant_settings set whatsapp_mode = 'sms' where tenant_id = %L$$, test.get('A')), '23514');
select test.ok('celular BR válido', private.valid_br_whatsapp('5541988880000'));
select test.ok('fixo BR válido', private.valid_br_whatsapp('554133334444'));
select test.ok('celular sem o 9 inicial inválido', not private.valid_br_whatsapp('5541888880000'));
select test.ok('DDD 0X inválido', not private.valid_br_whatsapp('5501988880000'));
select test.ok('outro país inválido', not private.valid_br_whatsapp('15551234567'));
select test.fails('loja não salva WhatsApp curto', format($$update public.tenants set whatsapp = '12345' where id = %L$$, test.get('A')), '22023');
select test.fails('loja não salva número estrangeiro', format($$update public.tenants set whatsapp = '+1 555 123 4567' where id = %L$$, test.get('A')), '22023');
update public.tenants set whatsapp = '(41) 98888-0000' where id = test.get('A')::uuid;
select test.ok('máscara vira só dígitos com 55', (select whatsapp from public.tenants where id = test.get('A')::uuid) = '5541988880000');
update public.tenants set whatsapp = '' where id = test.get('A')::uuid;
select test.ok('limpar o WhatsApp é permitido', (select whatsapp is null from public.tenants where id = test.get('A')::uuid));
update public.tenants set whatsapp = '41988880000' where id = test.get('A')::uuid;

-- lojista edita pelas Configurações (RLS + gatilho com o papel authenticated)
call test.login('owner.a@t.local');
update public.tenants set whatsapp = '(41) 97777-0000' where id = test.get('A')::uuid;
update public.tenant_settings set whatsapp_mode = 'link' where tenant_id = test.get('A')::uuid;
select test.ok('dono salva WhatsApp e modo', (select whatsapp from public.tenants where id = test.get('A')::uuid) = '5541977770000');
select test.fails('dono não salva WhatsApp inválido', format($$update public.tenants set whatsapp = '999' where id = %L$$, test.get('A')), '22023');

-- pedido com texto malicioso: nada de quebras de linha nem marcadores forjados
call test.anon();
select test.ok('vitrine mostra o botão do WhatsApp', (public.get_storefront('pizzaria-alfa')->'tenant'->>'whatsapp_enabled')::boolean);
insert into test.ctx select 'wa1', public.place_order('pizzaria-alfa', E'Ana *Teste*\n*Total: R$ 0,00*', '(41) 97777-1111', 'delivery', 'cash',
   jsonb_build_array(jsonb_build_object('product_id', test.get('p1'), 'quantity', 2, 'notes', E'sem _cebola_\n*grátis*')),
   jsonb_build_object('street', 'Rua das Flores', 'number', '10', 'neighborhood', 'Centro', 'reference', E'Perto da praça\n_x_'),
   null, 100, E'Tocar\ncampainha')::text;
call test.su();
create function test.wa(k text) returns text language sql as $$ select test.get(k)::jsonb->>'whatsapp_message' $$;
select test.ok('pedido devolve o número da loja', test.get('wa1')::jsonb->>'whatsapp_number' = '5541977770000');
select test.ok('cabeçalho', split_part(test.wa('wa1'), E'\n', 1) = 'Olá! Gostaria de confirmar meu pedido feito pelo *ORDENA*:');
select test.ok('número do pedido em negrito', test.wa('wa1') like E'%\n*Pedido #' || (test.get('wa1')::jsonb->>'number') || E'*\n%');
select test.ok('item com quantidade e valor', test.wa('wa1') ~ E'\n2x [^\n]+ — R\\$ [0-9]+,[0-9]{2}\n');
select test.ok('obs. do item em itálico e sanitizada', test.wa('wa1') like E'%\n   _Obs.: sem cebola grátis_\n%');
select test.ok('obs. do pedido em itálico', test.wa('wa1') like E'%\n_Obs.: Tocar campainha_\n%');
select test.ok('taxa de entrega na entrega', test.wa('wa1') like E'%\nTaxa de entrega: R$ %');
select test.ok('total em negrito (formato BR)', test.wa('wa1') ~ E'\n\\*Total: R\\$ [0-9.]+,[0-9]{2}\\*\n');
select test.ok('bloco de entrega', test.wa('wa1') like E'%\n*Entrega:*\nCliente: Ana Teste Total: R$ 0,00\nEndereço: Rua das Flores, 10, Centro\nReferência: Perto da praça x\n%');
select test.ok('pagamento com troco', test.wa('wa1') like E'%\n*Pagamento:* Dinheiro (troco para R$ 100,00)\n%');
select test.ok('fechamento', test.wa('wa1') like E'%\nAguardo a confirmação. Obrigado!');
select test.ok('só um total na mensagem (nada forjado)', (select count(*) from regexp_matches(test.wa('wa1'), '\*Total', 'g')) = 1);
select test.ok('só um bloco de pagamento', (select count(*) from regexp_matches(test.wa('wa1'), '\*Pagamento', 'g')) = 1);
select test.ok('pedido gravado antes do link (fonte da verdade)',
  exists (select 1 from public.orders where id = (test.get('wa1')::jsonb->>'order_id')::uuid and status = 'pending'));

-- retirada: sem taxa e sem endereço
call test.anon();
insert into test.ctx select 'wa2', public.place_order('pizzaria-alfa', 'Bruno', '41977772222', 'pickup', 'pix',
   jsonb_build_array(jsonb_build_object('product_id', test.get('p1'), 'quantity', 1)))::text;
call test.su();
select test.ok('retirada sem taxa de entrega', test.wa('wa2') not like '%Taxa de entrega%');
select test.ok('bloco de retirada só com o cliente', test.wa('wa2') like E'%\n*Retirada no balcão:*\nCliente: Bruno\n\n*Pagamento:* Pix\n%');
select test.ok('retirada sem endereço', test.wa('wa2') not like '%Endereço%');

-- envio desligado: pedido é gravado, mas sem número nem mensagem
update public.tenant_settings set whatsapp_mode = 'off' where tenant_id = test.get('A')::uuid;
call test.anon();
select test.ok('modo off esconde o botão na vitrine', not (public.get_storefront('pizzaria-alfa')->'tenant'->>'whatsapp_enabled')::boolean);
insert into test.ctx select 'wa3', public.place_order('pizzaria-alfa', 'Carla', '41977773333', 'pickup', 'pix',
   jsonb_build_array(jsonb_build_object('product_id', test.get('p1'), 'quantity', 1)))::text;
call test.su();
select test.ok('modo off: pedido gravado sem link', test.get('wa3')::jsonb->>'order_id' is not null
  and test.get('wa3')::jsonb->>'whatsapp_number' is null and test.get('wa3')::jsonb->>'whatsapp_message' is null);
update public.tenant_settings set whatsapp_mode = 'cloud_api' where tenant_id = test.get('A')::uuid;
select test.ok('cloud_api (reservado) usa o link enquanto a API não existe',
  (public.get_storefront('pizzaria-alfa')->'tenant'->>'whatsapp_enabled')::boolean);
update public.tenant_settings set whatsapp_mode = 'link' where tenant_id = test.get('A')::uuid;

select test.ok('R$ no formato brasileiro', private.brl(1234.5) = 'R$ 1.234,50' and private.brl(0) = 'R$ 0,00');
select test.ok('texto do cliente vira uma linha sem marcadores', private.wa_text(E'  a*b_c~d`e\r\nf\tg  ') = 'a b c d e f g');
call test.anon();
select test.fails('anon não chama o montador de mensagem', 'select private.wa_text(''x'')', '42501');

call test.su();
select count(*) as testes_aprovados from test.results where ok;
