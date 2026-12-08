-- =============================================================================
-- ORDENA — Migration 0020: WhatsApp fase 1 (link wa.me estruturado)
-- * tenant_settings.whatsapp_mode: 'off' | 'link' (padrão) | 'cloud_api' (reservado para a
--   integração oficial da Meta; até lá funciona como 'link'). Nenhuma credencial é guardada aqui.
-- * WhatsApp da loja: só dígitos, DDI 55 + DDD + número (validado ao alterar).
-- * Mensagem pós-pedido no novo formato, com o texto do cliente sanitizado (sem quebras de
--   linha nem marcadores *, _, ~, `), para que ninguém forje linhas como "*Total: R$ 0,00*".
-- * Nada aqui registra telefone, nome ou endereço em logs (RAISE só com mensagens fixas).
-- =============================================================================

alter table public.tenant_settings
  add column if not exists whatsapp_mode text not null default 'link'
  check (whatsapp_mode in ('off', 'link', 'cloud_api'));
comment on column public.tenant_settings.whatsapp_mode is
  'off: sem envio; link: botão wa.me após o pedido; cloud_api: reservado (API oficial), hoje equivale a link';

-- Número de WhatsApp brasileiro válido para wa.me: 55 + DDD (11–99) + 8 dígitos (fixo) ou 9 + 8 dígitos (celular).
create or replace function private.valid_br_whatsapp(p text)
returns boolean language sql immutable set search_path = '' as $$
  select coalesce(p ~ '^55[1-9][1-9](9[0-9]{8}|[2-8][0-9]{7})$', false);
$$;

create or replace function private.tenants_normalize_phones()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.whatsapp := private.normalize_phone(new.whatsapp);
  new.phone := private.normalize_phone(new.phone);
  -- valida só quando o WhatsApp muda (registros antigos não bloqueiam outras alterações)
  if new.whatsapp is not null and (tg_op = 'INSERT' or new.whatsapp is distinct from old.whatsapp)
     and not private.valid_br_whatsapp(new.whatsapp) then
    raise exception 'WhatsApp inválido: informe DDD + número, ex.: (11) 91234-5678' using errcode = '22023';
  end if;
  return new;
end $$;
revoke execute on function private.tenants_normalize_phones() from public, anon, authenticated;

-- Número usado no link pós-pedido (null = botão não aparece).
create or replace function private.store_whatsapp(p_tenant public.tenants)
returns text language sql stable security definer set search_path = '' as $$
  select case when private.valid_br_whatsapp(p_tenant.whatsapp)
               and private.has_feature(p_tenant.id, 'whatsapp_orders')
               and coalesce((select s.whatsapp_mode from public.tenant_settings s where s.tenant_id = p_tenant.id), 'link') <> 'off'
              then p_tenant.whatsapp end;
$$;

-- Texto livre do cliente numa única linha, sem formatação do WhatsApp nem caracteres de controle.
create or replace function private.wa_text(p text, p_max int default 200)
returns text language sql immutable set search_path = '' as $$
  select nullif(left(btrim(regexp_replace(regexp_replace(coalesce(p, ''), '[[:cntrl:]*_~`]', ' ', 'g'), '\s+', ' ', 'g')), p_max), '');
$$;

-- R$ no formato brasileiro, independente do locale do servidor.
create or replace function private.brl(p numeric)
returns text language sql immutable set search_path = '' as $$
  select 'R$ ' || translate(to_char(coalesce(p, 0), 'FM999,999,990.00'), ',.', '.,');
$$;

create or replace function private.payment_label(p text)
returns text language sql immutable set search_path = '' as $$
  select case p when 'pix' then 'Pix' when 'cash' then 'Dinheiro' when 'credit_card' then 'Cartão de crédito'
                when 'debit_card' then 'Cartão de débito' when 'meal_voucher' then 'Vale-refeição'
                else private.wa_text(p, 40) end;
$$;

create or replace function private.whatsapp_message(p_order public.orders, p_tenant_name text)
returns text language sql stable security definer set search_path = '' as $$
  select concat_ws(E'\n',
    'Olá! Gostaria de confirmar meu pedido feito pelo *ORDENA*:',
    '',
    '*Pedido #' || p_order.number || '*',
    '',
    (select string_agg(
              oi.quantity || 'x ' || coalesce(private.wa_text(oi.name, 120), 'Item') || ' — ' || private.brl(oi.total)
              || case when jsonb_typeof(oi.addons) = 'array' and jsonb_array_length(oi.addons) > 0 then E'\n   + ' ||
                   (select string_agg(coalesce(private.wa_text(a->>'name', 60), '?'), ', ') from jsonb_array_elements(oi.addons) a)
                 else '' end
              || case when private.wa_text(oi.notes) is not null then E'\n   _Obs.: ' || private.wa_text(oi.notes) || '_' else '' end,
              E'\n' order by oi.name, oi.id)
       from public.order_items oi where oi.order_id = p_order.id),
    case when private.wa_text(p_order.notes, 500) is not null then E'\n_Obs.: ' || private.wa_text(p_order.notes, 500) || '_' end,
    '',
    'Subtotal: ' || private.brl(p_order.subtotal),
    case when p_order.discount > 0 then 'Desconto: -' || private.brl(p_order.discount) end,
    case when p_order.fulfillment = 'delivery' then 'Taxa de entrega: ' || private.brl(p_order.delivery_fee) end,
    '*Total: ' || private.brl(p_order.total) || '*',
    '',
    case p_order.fulfillment when 'delivery' then '*Entrega:*' when 'pickup' then '*Retirada no balcão:*' else '*Consumo no local:*' end,
    'Cliente: ' || coalesce(private.wa_text(p_order.customer_name, 120), '-'),
    case when p_order.fulfillment = 'delivery' then 'Endereço: ' || coalesce(nullif(concat_ws(', ',
            private.wa_text(p_order.address->>'street', 120), private.wa_text(p_order.address->>'number', 20),
            private.wa_text(p_order.address->>'complement', 80), private.wa_text(p_order.address->>'neighborhood', 80)), ''), '-') end,
    case when p_order.fulfillment = 'delivery' and private.wa_text(p_order.address->>'reference', 120) is not null
         then 'Referência: ' || private.wa_text(p_order.address->>'reference', 120) end,
    '',
    '*Pagamento:* ' || private.payment_label(p_order.payment_method)
       || case when p_order.change_for is not null and p_order.change_for > 0 then ' (troco para ' || private.brl(p_order.change_for) || ')' else '' end,
    '',
    'Aguardo a confirmação. Obrigado!'
  );
$$;

do $$
declare d text; n text;
begin
  -- vitrine: botão só quando o link está ativo e o número é válido
  d := pg_get_functiondef('public.get_storefront(text)'::regprocedure);
  n := replace(d, $r$'whatsapp_enabled', v_t.whatsapp is not null and private.has_feature(v_t.id, 'whatsapp_orders')$r$,
                  $r$'whatsapp_enabled', private.store_whatsapp(v_t) is not null$r$);
  if n = d then raise exception 'get_storefront: trecho do WhatsApp não encontrado'; end if;
  execute n;

  -- pedido: o número e a mensagem só voltam quando o link está ativo
  d := pg_get_functiondef('public.place_order(text, text, text, text, text, jsonb, jsonb, uuid, numeric, text, text)'::regprocedure);
  n := replace(d, $r$'whatsapp_number', case when private.has_feature(v_t.id, 'whatsapp_orders') then v_t.whatsapp end,
    'whatsapp_message', private.whatsapp_message(v_order, v_t.name));$r$,
                  $r$'whatsapp_number', private.store_whatsapp(v_t),
    'whatsapp_message', case when private.store_whatsapp(v_t) is not null then private.whatsapp_message(v_order, v_t.name) end);$r$);
  if n = d then raise exception 'place_order: trecho do WhatsApp não encontrado'; end if;
  execute n;
end $$;

-- valid_br_whatsapp fica executável: o gatilho de normalização roda com o papel de quem salva as Configurações.
-- As demais são internas (chamadas só por funções SECURITY DEFINER).
revoke execute on function private.store_whatsapp(public.tenants), private.wa_text(text, int), private.brl(numeric),
  private.payment_label(text), private.whatsapp_message(public.orders, text) from public, anon, authenticated;
grant execute on function private.valid_br_whatsapp(text) to authenticated, service_role;
