-- =============================================================================
-- ORDENA NEXA — Onda 3 (0049): Central de atendimento, montagem controlada de pedidos e agendamento da fila.
-- Só aditiva. Não toca em subscriptions, billing_checkouts, service_apply_checkout, planos nem no billing atual.
-- Não instala extensões: o agendamento usa o pg_cron (já existente) e só faz chamada HTTP se o pg_net existir.
--   * Pedido pelo WhatsApp: a IA só PREPARA um rascunho (ferramenta prepare_order). Itens, preços, taxa e total vêm de
--     private.price_order; o resumo enviado ao cliente é montado AQUI (texto fixo, nunca escrito pela IA). O pedido só é
--     criado quando o próprio cliente responde SIM ao resumo, pelo mesmo caminho da vitrine (public.place_order), e só se
--     o total recalculado for igual ao do resumo. Opção da loja, desligada por padrão.
--   * Central: lista de conversas, histórico, assumir/devolver, fila de atendimento humano (com tipo: comprovante de
--     pagamento, pedido do cliente, franquia, falha da IA) e resposta da equipe.
--   * Fila: rotina por minuto (manutenção + aciona o worker quando há eventos vencidos e o pg_net estiver ativo).
-- =============================================================================

-- 1. Colunas novas -------------------------------------------------------------------------------------------------
alter table public.nexa_tenant_settings
  add column if not exists order_taking_enabled boolean not null default false;
comment on column public.nexa_tenant_settings.order_taking_enabled is
  'NEXA: a IA pode preparar pedidos (resumo do banco + confirmação explícita do cliente). Desligado por padrão.';

alter table public.nexa_human_handoffs
  add column if not exists kind text not null default 'request'
    check (kind in ('request', 'payment_proof', 'quota', 'ai_error', 'order')),
  add column if not exists message_id uuid;
create index if not exists nexa_human_handoffs_message_ix on public.nexa_human_handoffs(message_id);

-- Tipo e mensagem de origem do transbordo (derivados no banco: a IA não escolhe o tipo)
create or replace function private.nexa_handoff_classify()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.kind = 'request' then
    new.kind := case
      when new.reason ~* '(comprovante|pagamento)' then 'payment_proof'
      when new.reason ~* 'franquia' then 'quota'
      when new.reason ~* '(falha da ia|ia sem resposta|limite de etapas)' then 'ai_error'
      when new.reason ~* 'pedido' then 'order'
      else 'request' end;
  end if;
  if new.message_id is null then
    select m.id into new.message_id from public.nexa_messages m
     where m.conversation_id = new.conversation_id and m.direction = 'in'
     order by m.created_at desc, m.id desc limit 1;
  end if;
  return new;
end $$;
drop trigger if exists nexa_handoff_classify on public.nexa_human_handoffs;
create trigger nexa_handoff_classify before insert on public.nexa_human_handoffs
  for each row execute function private.nexa_handoff_classify();

-- 2. Rascunhos de pedido --------------------------------------------------------------------------------------------
create table if not exists public.nexa_order_drafts (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references public.tenants(id) on delete cascade,
  conversation_id   uuid not null,
  status            text not null default 'awaiting_confirmation'
                    check (status in ('awaiting_confirmation', 'confirmed', 'canceled', 'expired', 'stale', 'failed', 'replaced')),
  items             jsonb not null check (jsonb_typeof(items) = 'array'),
  fulfillment       text not null check (fulfillment in ('delivery', 'pickup')),
  zone_id           uuid,
  address           jsonb check (address is null or jsonb_typeof(address) = 'object'),
  payment_method    text not null,
  change_for        numeric(10,2),
  customer_name     text not null check (char_length(customer_name) between 2 and 120),
  notes             text check (notes is null or char_length(notes) <= 300),
  quote             jsonb not null,
  total             numeric(10,2) not null check (total >= 0),
  summary           text not null check (char_length(summary) <= 3000),
  expires_at        timestamptz not null,
  order_id          uuid references public.orders(id) on delete set null,
  confirm_message_id uuid,
  error             text check (error is null or char_length(error) <= 300),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  foreign key (tenant_id, conversation_id) references public.nexa_conversations(tenant_id, id) on delete cascade
);
comment on table public.nexa_order_drafts is
  'NEXA: pedido preparado pela IA aguardando o SIM do cliente. Valores calculados pelo banco; o pedido real é criado por public.place_order.';
create unique index if not exists nexa_order_drafts_one_open on public.nexa_order_drafts(conversation_id) where status = 'awaiting_confirmation';
create index if not exists nexa_order_drafts_tenant_ix on public.nexa_order_drafts(tenant_id, created_at desc);
create index if not exists nexa_order_drafts_order_ix on public.nexa_order_drafts(order_id);

alter table public.nexa_order_drafts enable row level security;
create policy nexa_order_drafts_select on public.nexa_order_drafts for select to authenticated
  using (private.nexa_can(tenant_id, 'nexa.manage'));
revoke all on public.nexa_order_drafts from public, anon, authenticated;
grant select on public.nexa_order_drafts to authenticated;
grant all on public.nexa_order_drafts to service_role;

-- 3. Utilitários --------------------------------------------------------------------------------------------------
create or replace function private.nexa_brl(v numeric)
returns text language sql immutable set search_path = '' as $$
  select 'R$ ' || translate(to_char(coalesce(v, 0), 'FM999,999,990.00'), ',.', '.,');
$$;

create or replace function private.nexa_payment_label(p text)
returns text language sql immutable set search_path = '' as $$
  select case p when 'pix' then 'Pix' when 'cash' then 'Dinheiro' when 'credit_card' then 'Cartão de crédito'
                when 'debit_card' then 'Cartão de débito' else p end;
$$;

-- Mensagem de saída do sistema (texto fixo) + envio na fila
create or replace function private.nexa_system_reply(p_conversation uuid, p_text text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_c public.nexa_conversations; v_id uuid;
begin
  select * into v_c from public.nexa_conversations where id = p_conversation;
  insert into public.nexa_messages(tenant_id, conversation_id, direction, sender_type, message_type, body, status)
  values (v_c.tenant_id, v_c.id, 'out', 'system', 'text', left(p_text, 4096), 'queued')
  returning id into v_id;
  update public.nexa_conversations set last_message_at = now() where id = v_c.id;
  perform private.nexa_enqueue(v_c.tenant_id, 'whatsapp.send_requested', 'nexa:wa:out:' || v_id,
    jsonb_build_object('conversation_id', v_c.id, 'message_id', v_id));
  return v_id;
end $$;

-- 4. Preparar pedido (ferramenta da IA) -------------------------------------------------------------------------------
-- Valida e normaliza os argumentos, calcula pelo motor de preços da vitrine e grava o rascunho com o resumo do banco.
-- Erros de negócio (loja fechada, pedido mínimo, adicional inválido...) voltam como {error}, para a IA explicar.
create or replace function private.nexa_prepare_order(p_conv public.nexa_conversations, p_args jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_ts public.nexa_tenant_settings; v_s public.tenant_settings; v_items jsonb := '[]'::jsonb; v_it jsonb; v_addons jsonb;
        v_ful text := p_args->>'fulfillment'; v_pay text := p_args->>'payment_method'; v_zone uuid; v_addr jsonb; v_name text;
        v_quote jsonb; v_line jsonb; v_sum text := ''; v_change numeric; v_id uuid; v_notes text; v_zone_name text;
        uuid_re constant text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
begin
  select * into v_ts from public.nexa_tenant_settings where tenant_id = p_conv.tenant_id;
  if not coalesce(v_ts.order_taking_enabled, false) then
    return jsonb_build_object('error', 'Esta loja não recebe pedidos pelo WhatsApp. Oriente o cliente a pedir pelo cardápio online.');
  end if;
  select * into v_s from public.tenant_settings where tenant_id = p_conv.tenant_id;
  if jsonb_typeof(p_args->'items') <> 'array' or jsonb_array_length(p_args->'items') not between 1 and 20 then
    return jsonb_build_object('error', 'Informe de 1 a 20 itens.');
  end if;
  for v_it in select * from jsonb_array_elements(p_args->'items') loop
    if coalesce(v_it->>'product_id', '') !~ uuid_re then return jsonb_build_object('error', 'Produto inválido: use o id devolvido por search_menu.'); end if;
    v_addons := '[]'::jsonb;
    if jsonb_typeof(v_it->'addon_ids') = 'array' then
      if jsonb_array_length(v_it->'addon_ids') > 20 then return jsonb_build_object('error', 'Adicionais demais.'); end if;
      select coalesce(jsonb_agg(a), '[]'::jsonb) into v_addons from jsonb_array_elements_text(v_it->'addon_ids') a where a ~ uuid_re;
    end if;
    v_items := v_items || jsonb_build_object('product_id', v_it->>'product_id',
      'quantity', least(greatest(coalesce(nullif(regexp_replace(coalesce(v_it->>'quantity', '1'), '[^0-9]', '', 'g'), '')::int, 1), 1), 99),
      'addon_ids', v_addons, 'notes', nullif(left(btrim(coalesce(v_it->>'notes', '')), 140), ''));
  end loop;
  if v_ful not in ('delivery', 'pickup') then return jsonb_build_object('error', 'Informe se é entrega ou retirada.'); end if;
  if v_pay is null or not (v_pay = any(v_s.payment_methods)) then
    return jsonb_build_object('error', 'Forma de pagamento não aceita pela loja.', 'payment_methods', to_jsonb(v_s.payment_methods));
  end if;
  v_name := left(btrim(coalesce(nullif(btrim(p_args->>'customer_name'), ''), p_conv.customer_name, '')), 120);
  if char_length(v_name) < 2 then return jsonb_build_object('error', 'Pergunte o nome do cliente.'); end if;
  if v_ful = 'delivery' then
    v_addr := jsonb_strip_nulls(jsonb_build_object(
      'street', nullif(left(btrim(coalesce(p_args->'address'->>'street', '')), 120), ''),
      'number', nullif(left(btrim(coalesce(p_args->'address'->>'number', '')), 20), ''),
      'complement', nullif(left(btrim(coalesce(p_args->'address'->>'complement', '')), 80), ''),
      'neighborhood', nullif(left(btrim(coalesce(p_args->'address'->>'neighborhood', '')), 80), ''),
      'city', nullif(left(btrim(coalesce(p_args->'address'->>'city', '')), 80), ''),
      'reference', nullif(left(btrim(coalesce(p_args->'address'->>'reference', '')), 120), '')));
    if v_addr->>'street' is null then return jsonb_build_object('error', 'Pergunte o endereço de entrega (rua e número).'); end if;
    if coalesce(p_args->>'zone_id', '') ~ uuid_re then v_zone := (p_args->>'zone_id')::uuid; end if;
    if v_zone is null and v_addr->>'neighborhood' is not null then
      select id into v_zone from public.delivery_zones
       where tenant_id = p_conv.tenant_id and is_active and private.nexa_fold(name) = private.nexa_fold(v_addr->>'neighborhood') limit 1;
    end if;
  end if;
  if v_pay = 'cash' and coalesce(p_args->>'change_for', '') ~ '^[0-9]{1,5}([.,][0-9]{1,2})?$' then
    v_change := replace(p_args->>'change_for', ',', '.')::numeric;
  end if;
  v_notes := nullif(left(btrim(coalesce(p_args->>'notes', '')), 200), '');

  begin
    v_quote := private.price_order(p_conv.tenant_id, v_items, v_ful, v_zone, null, false);
  exception when sqlstate '22023' or sqlstate 'P0002' or sqlstate 'P0403' or sqlstate '22P02' then
    return jsonb_build_object('error', left(sqlerrm, 200));
  end;
  if v_change is not null and v_change < (v_quote->>'total')::numeric then
    return jsonb_build_object('error', 'O troco precisa ser para um valor maior que o total.');
  end if;
  if v_zone is not null then select name into v_zone_name from public.delivery_zones where id = v_zone; end if;

  -- Resumo: SOMENTE valores do cálculo do banco
  for v_line in select * from jsonb_array_elements(v_quote->'lines') loop
    v_sum := v_sum || format(E'%sx %s%s — %s\n', v_line->>'quantity', v_line->>'name',
      coalesce(' (' || nullif((select string_agg(a->>'name', ', ') from jsonb_array_elements(v_line->'addons') a), '') || ')', ''),
      private.nexa_brl((v_line->>'total')::numeric));
  end loop;
  v_sum := E'*Resumo do seu pedido*\n' || v_sum
        || E'\nSubtotal: ' || private.nexa_brl((v_quote->>'subtotal')::numeric)
        || case when v_ful = 'delivery' then E'\nEntrega: ' || private.nexa_brl((v_quote->>'delivery_fee')::numeric) else '' end
        || E'\n*Total: ' || private.nexa_brl((v_quote->>'total')::numeric) || '*'
        || case when v_ful = 'delivery'
             then E'\nEntregar em: ' || concat_ws(', ', v_addr->>'street', v_addr->>'number', v_addr->>'complement', coalesce(v_zone_name, v_addr->>'neighborhood'))
             else E'\nRetirada na loja' end
        || E'\nPagamento: ' || private.nexa_payment_label(v_pay)
        || case when v_change is not null then ' (troco para ' || private.nexa_brl(v_change) || ')' else '' end
        || E'\nNome: ' || v_name
        || E'\n\nResponda *SIM* para confirmar ou *NÃO* para cancelar.';

  update public.nexa_order_drafts set status = 'replaced', updated_at = now()
   where conversation_id = p_conv.id and status = 'awaiting_confirmation';
  insert into public.nexa_order_drafts(tenant_id, conversation_id, items, fulfillment, zone_id, address, payment_method, change_for,
                                       customer_name, notes, quote, total, summary, expires_at)
  values (p_conv.tenant_id, p_conv.id, v_items, v_ful, v_zone, v_addr, v_pay, v_change, v_name, v_notes, v_quote,
          (v_quote->>'total')::numeric, v_sum, now() + interval '30 minutes')
  returning id into v_id;
  perform private.nexa_audit(p_conv.tenant_id, 'order_draft_prepared', 'nexa_order_draft', v_id::text,
    jsonb_build_object('total', (v_quote->>'total')::numeric, 'items', jsonb_array_length(v_items)));
  return jsonb_build_object('draft_id', v_id, 'summary', v_sum, 'total', (v_quote->>'total')::numeric, 'awaiting_confirmation', true);
end $$;

-- Ferramentas: a mesma lista fechada da 0048 + prepare_order (delegado acima)
do $$
declare d text; n text;
begin
  d := pg_get_functiondef('public.service_nexa_tool(uuid, text, jsonb)'::regprocedure);
  n := replace(d, $r$  elsif p_tool = 'request_human_handoff' then$r$,
                  $r$  elsif p_tool = 'prepare_order' then
    return private.nexa_prepare_order(v_c, p_args);

  elsif p_tool = 'request_human_handoff' then$r$);
  if n = d then raise exception 'service_nexa_tool: trecho esperado não encontrado'; end if;
  execute n;

  -- A IA precisa saber se a loja aceita pedidos pelo WhatsApp (só para oferecer a ferramenta; o banco confere de novo)
  d := pg_get_functiondef('public.service_nexa_begin_ai_reply(uuid)'::regprocedure);
  n := replace(d, $r$'audio_reply_enabled', coalesce(v_ts.audio_reply_enabled, false)),$r$,
                  $r$'audio_reply_enabled', coalesce(v_ts.audio_reply_enabled, false),
      'order_taking_enabled', coalesce(v_ts.order_taking_enabled, false)),$r$);
  if n = d then raise exception 'service_nexa_begin_ai_reply: trecho esperado não encontrado'; end if;
  execute n;
end $$;

-- 5. Confirmação explícita do cliente (antes da IA; determinística) --------------------------------------------------
-- Só vale: rascunho aberto e no prazo, criado antes da mensagem, mensagem de texto mais recente do cliente, IA não pausada.
create or replace function public.service_nexa_order_confirmation(p_message uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_m public.nexa_messages; v_c public.nexa_conversations; v_d public.nexa_order_drafts; v_word text; v_t public.tenants;
        v_quote jsonb; v_res jsonb; v_reply uuid; v_err text;
begin
  select * into v_m from public.nexa_messages where id = p_message and direction = 'in';
  if v_m.id is null then raise exception 'Mensagem não encontrada' using errcode = 'PT404'; end if;
  if v_m.message_type <> 'text' or v_m.body is null then return jsonb_build_object('action', 'none'); end if;
  select * into v_c from public.nexa_conversations where id = v_m.conversation_id for update;
  if private.nexa_conv_ai_paused(v_c) then return jsonb_build_object('action', 'none', 'reason', 'human_or_closed'); end if;
  select * into v_d from public.nexa_order_drafts
   where conversation_id = v_c.id and status = 'awaiting_confirmation' for update;
  if v_d.id is null or v_d.created_at >= v_m.created_at then return jsonb_build_object('action', 'none'); end if;
  if exists (select 1 from public.nexa_messages n where n.conversation_id = v_c.id and n.direction = 'in'
               and (n.created_at, n.id) > (v_m.created_at, v_m.id)) then
    return jsonb_build_object('action', 'none', 'reason', 'debounced');
  end if;
  if v_d.expires_at <= now() then
    update public.nexa_order_drafts set status = 'expired', updated_at = now() where id = v_d.id;
    return jsonb_build_object('action', 'none', 'reason', 'expired');
  end if;
  if not private.nexa_has_access(v_c.tenant_id)
     or not exists (select 1 from public.nexa_whatsapp_accounts a where a.id = v_c.account_id and a.status = 'connected') then
    return jsonb_build_object('action', 'none', 'reason', 'no_access');
  end if;

  v_word := btrim(regexp_replace(private.nexa_fold(v_m.body), '[^a-z ]', ' ', 'g'));
  v_word := regexp_replace(v_word, '\s+', ' ', 'g');
  if v_word in ('nao', 'n', 'cancela', 'cancelar', 'cancelo', 'nao quero', 'desisto') then
    update public.nexa_order_drafts set status = 'canceled', confirm_message_id = v_m.id, updated_at = now() where id = v_d.id;
    v_reply := private.nexa_system_reply(v_c.id, 'Tudo bem, não registrei o pedido. Se quiser mudar algo, é só me dizer.');
    return jsonb_build_object('action', 'canceled', 'draft_id', v_d.id, 'message_id', v_reply);
  end if;
  if v_word not in ('sim', 's', 'confirmo', 'confirmar', 'confirma', 'sim confirmo', 'pode confirmar', 'confirmado', 'sim pode',
                    'pode', 'ok', 'fechado', 'isso', 'sim por favor') then
    return jsonb_build_object('action', 'none');
  end if;

  select * into v_t from public.tenants where id = v_c.tenant_id;
  begin
    -- Mesmo caminho da vitrine (horário, pausa, recursos do plano, estoque, limite por telefone, preços, impressão...)
    v_res := public.place_order(v_t.slug, v_d.customer_name, v_c.customer_wa_id, v_d.fulfillment, v_d.payment_method, v_d.items,
                                v_d.address, v_d.zone_id, v_d.change_for,
                                'Pedido via WhatsApp (NEXA)' || coalesce(' — ' || v_d.notes, ''), null);
    if (v_res->>'total')::numeric is distinct from v_d.total then
      raise exception 'total mudou' using errcode = 'NX409';
    end if;
  exception
    when sqlstate 'NX409' then
      update public.nexa_order_drafts set status = 'stale', confirm_message_id = v_m.id, updated_at = now() where id = v_d.id;
      v_reply := private.nexa_system_reply(v_c.id, 'Os valores mudaram desde o resumo, então ainda não registrei o pedido. Me peça de novo que eu envio um resumo atualizado.');
      return jsonb_build_object('action', 'stale', 'draft_id', v_d.id, 'message_id', v_reply);
    when sqlstate '22023' or sqlstate 'P0002' or sqlstate 'P0403' or sqlstate '54000' or sqlstate '23514' then
      v_err := left(sqlerrm, 200);
      update public.nexa_order_drafts set status = 'failed', confirm_message_id = v_m.id, error = v_err, updated_at = now() where id = v_d.id;
      v_reply := private.nexa_system_reply(v_c.id, 'Não consegui registrar o pedido: ' || v_err || '. Se quiser, chamo alguém da equipe para te ajudar.');
      return jsonb_build_object('action', 'failed', 'draft_id', v_d.id, 'message_id', v_reply, 'error', v_err);
  end;

  update public.nexa_order_drafts set status = 'confirmed', order_id = (v_res->>'order_id')::uuid, confirm_message_id = v_m.id,
         updated_at = now() where id = v_d.id;
  perform private.nexa_audit(v_c.tenant_id, 'order_confirmed_by_customer', 'order', v_res->>'order_id',
    jsonb_build_object('draft_id', v_d.id, 'total', v_d.total));
  v_reply := private.nexa_system_reply(v_c.id, format('Pedido nº %s confirmado! ✅ Total: %s. A loja já recebeu. Você pode me perguntar o status quando quiser.',
                                                      v_res->>'number', private.nexa_brl(v_d.total)));
  return jsonb_build_object('action', 'confirmed', 'draft_id', v_d.id, 'order_id', v_res->>'order_id', 'number', v_res->>'number',
                            'message_id', v_reply);
end $$;

-- 6. Fila: reservar um evento pela chave (envio imediato pedido pela Central) e rotina por minuto ----------------------
create or replace function public.service_nexa_claim_event_by_key(p_worker text, p_key text)
returns setof public.nexa_event_queue language plpgsql security definer set search_path = '' as $$
begin
  return query
  update public.nexa_event_queue q
     set status = 'processing', attempts = q.attempts + 1, locked_at = now(), locked_by = left(coalesce(p_worker, 'worker'), 60)
   where q.id = (select e.id from public.nexa_event_queue e
                  where e.idempotency_key = p_key and e.status in ('pending', 'failed') and e.attempts < e.max_attempts
                  for update skip locked)
  returning q.*;
end $$;

-- Eventos do WhatsApp vencidos (para o worker decidir se reagenda a si mesmo)
create or replace function public.service_nexa_queue_due(p_within_seconds int default 0)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'due', (select count(*) from public.nexa_event_queue e where e.kind like 'whatsapp.%' and e.status in ('pending', 'failed')
              and e.attempts < e.max_attempts and e.available_at <= now() + make_interval(secs => greatest(coalesce(p_within_seconds, 0), 0))),
    'next_at', (select min(e.available_at) from public.nexa_event_queue e where e.kind like 'whatsapp.%'
                  and e.status in ('pending', 'failed') and e.attempts < e.max_attempts));
$$;

-- Rotina por minuto (pg_cron): manutenção + aciona o worker se houver evento vencido e o pg_net estiver instalado.
-- A URL do worker e o segredo interno ficam no Vault (nomes nexa_worker_url e nexa_internal_secret), nunca no código.
create or replace function private.nexa_tick()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_expired int; v_dead int; v_due int; v_url text; v_secret text; v_called boolean := false;
begin
  update public.nexa_order_drafts set status = 'expired', updated_at = now()
   where status = 'awaiting_confirmation' and expires_at <= now();
  get diagnostics v_expired = row_count;
  update public.nexa_event_queue
     set status = 'dead', dead_lettered_at = now(), locked_at = null, last_error = coalesce(last_error, 'processamento esquecido')
   where status = 'processing' and locked_at < now() - interval '10 minutes' and attempts >= max_attempts;
  get diagnostics v_dead = row_count;
  -- Respostas que ninguém processou: a IA não responde tarde demais (mais de 30 min); vão para a dead letter
  update public.nexa_event_queue
     set status = 'dead', dead_lettered_at = now(), last_error = 'resposta vencida'
   where kind = 'whatsapp.message_received' and status in ('pending', 'failed') and created_at < now() - interval '30 minutes';
  select count(*) into v_due from public.nexa_event_queue e
   where e.kind like 'whatsapp.%' and e.status in ('pending', 'failed') and e.attempts < e.max_attempts and e.available_at <= now();
  if v_due > 0 and to_regprocedure('net.http_post(text, jsonb, jsonb, jsonb, integer)') is not null
     and to_regclass('vault.decrypted_secrets') is not null then
    execute 'select max(decrypted_secret) filter (where name = ''nexa_worker_url''), max(decrypted_secret) filter (where name = ''nexa_internal_secret'')
               from vault.decrypted_secrets where name in (''nexa_worker_url'', ''nexa_internal_secret'')' into v_url, v_secret;
    if v_url like 'https://%' and char_length(coalesce(v_secret, '')) >= 24 then
      execute 'select net.http_post(url := $1, body := ''{}''::jsonb, params := ''{}''::jsonb, headers := jsonb_build_object(''x-nexa-internal'', $2, ''content-type'', ''application/json''), timeout_milliseconds := 5000)'
        using v_url, v_secret;
      v_called := true;
    end if;
  end if;
  return jsonb_build_object('drafts_expired', v_expired, 'dead_lettered', v_dead, 'due', v_due, 'worker_called', v_called);
end $$;

-- 7. Central de atendimento (nexa.manage) -----------------------------------------------------------------------------
create or replace function private.nexa_preview(p_type text, p_body text)
returns text language sql immutable set search_path = '' as $$
  select case p_type when 'audio' then '🎤 Áudio' when 'image' then '📷 Foto' || coalesce(': ' || left(p_body, 80), '')
                     when 'unsupported' then 'Mensagem não suportada' else left(coalesce(p_body, ''), 120) end;
$$;

create or replace function public.nexa_inbox(p_tenant uuid, p_filter text default 'all', p_limit int default 50)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_lim int := least(greatest(coalesce(p_limit, 50), 1), 100);
begin
  perform private.require_nexa(p_tenant, 'nexa.manage');
  if coalesce(p_filter, 'all') not in ('all', 'ai', 'human', 'handoffs', 'closed') then
    raise exception 'Filtro inválido' using errcode = '22023';
  end if;
  return jsonb_build_object(
    'counts', jsonb_build_object(
      'ai', (select count(*) from public.nexa_conversations where tenant_id = p_tenant and status = 'ai_active'),
      'human', (select count(*) from public.nexa_conversations where tenant_id = p_tenant and status = 'human_active'),
      'closed', (select count(*) from public.nexa_conversations where tenant_id = p_tenant and status = 'closed'),
      'handoffs', (select count(*) from public.nexa_human_handoffs where tenant_id = p_tenant and status in ('open', 'assigned')),
      'payment_proofs', (select count(*) from public.nexa_human_handoffs where tenant_id = p_tenant and status in ('open', 'assigned') and kind = 'payment_proof')),
    'handoffs', coalesce((select jsonb_agg(jsonb_build_object('id', h.id, 'conversation_id', h.conversation_id, 'kind', h.kind,
                  'reason', h.reason, 'status', h.status, 'created_at', h.created_at, 'message_id', h.message_id,
                  'assigned_to_me', h.assigned_to = auth.uid(), 'customer_name', c.customer_name, 'customer_wa_id', c.customer_wa_id)
                  order by (h.kind = 'payment_proof') desc, h.created_at)
                from public.nexa_human_handoffs h join public.nexa_conversations c on c.id = h.conversation_id
               where h.tenant_id = p_tenant and h.status in ('open', 'assigned')), '[]'::jsonb),
    'conversations', coalesce((select jsonb_agg(x.j order by x.last_message_at desc) from (
        select c.last_message_at, jsonb_build_object('id', c.id, 'customer_name', c.customer_name, 'customer_wa_id', c.customer_wa_id,
          'status', c.status, 'ai_paused', private.nexa_conv_ai_paused(c), 'lock_expires_at', c.lock_expires_at,
          'locked_by_me', c.locked_by = auth.uid(), 'last_message_at', c.last_message_at, 'last_inbound_at', c.last_inbound_at,
          'window_open', c.last_inbound_at > now() - interval '24 hours',
          'last_message', (select jsonb_build_object('direction', m.direction, 'sender_type', m.sender_type,
                             'preview', private.nexa_preview(m.message_type, m.body), 'created_at', m.created_at)
                             from public.nexa_messages m where m.conversation_id = c.id order by m.created_at desc, m.id desc limit 1),
          'handoff', (select jsonb_build_object('id', h.id, 'kind', h.kind, 'reason', h.reason, 'status', h.status)
                        from public.nexa_human_handoffs h where h.conversation_id = c.id and h.status in ('open', 'assigned')),
          'draft', (select jsonb_build_object('id', d.id, 'total', d.total, 'expires_at', d.expires_at)
                      from public.nexa_order_drafts d where d.conversation_id = c.id and d.status = 'awaiting_confirmation')) j
          from public.nexa_conversations c
         where c.tenant_id = p_tenant
           and case coalesce(p_filter, 'all')
                 when 'ai' then c.status = 'ai_active'
                 when 'human' then c.status = 'human_active'
                 when 'closed' then c.status = 'closed'
                 when 'handoffs' then exists (select 1 from public.nexa_human_handoffs h where h.conversation_id = c.id and h.status in ('open', 'assigned'))
                 else c.status <> 'closed' end
         order by c.last_message_at desc limit v_lim) x), '[]'::jsonb));
end $$;

create or replace function public.nexa_conversation_thread(p_conversation uuid, p_limit int default 80)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_c public.nexa_conversations; v_lim int := least(greatest(coalesce(p_limit, 80), 1), 200);
begin
  select * into v_c from public.nexa_conversations where id = p_conversation;
  if v_c.id is null then raise exception 'Conversa não encontrada' using errcode = 'PT404'; end if;
  perform private.require_nexa(v_c.tenant_id, 'nexa.manage');
  return jsonb_build_object(
    'conversation', jsonb_build_object('id', v_c.id, 'customer_name', v_c.customer_name, 'customer_wa_id', v_c.customer_wa_id,
       'status', v_c.status, 'ai_paused', private.nexa_conv_ai_paused(v_c), 'lock_expires_at', v_c.lock_expires_at,
       'locked_by_me', v_c.locked_by = auth.uid(), 'last_inbound_at', v_c.last_inbound_at,
       'window_open', v_c.last_inbound_at > now() - interval '24 hours'),
    'messages', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'direction', m.direction, 'sender_type', m.sender_type,
                   'type', m.message_type, 'body', m.body, 'status', m.status, 'error', m.error, 'created_at', m.created_at,
                   'has_media', m.media ? 'media_id', 'product_id', m.media->>'product_id',
                   'sender_name', (select tu.display_name from public.tenant_users tu where tu.tenant_id = v_c.tenant_id and tu.user_id = m.sender_user_id limit 1))
                   order by m.created_at, m.id)
                 from (select * from public.nexa_messages where conversation_id = v_c.id order by created_at desc, id desc limit v_lim) m), '[]'::jsonb),
    'handoff', (select jsonb_build_object('id', h.id, 'kind', h.kind, 'reason', h.reason, 'status', h.status, 'created_at', h.created_at,
                  'message_id', h.message_id)
                  from public.nexa_human_handoffs h where h.conversation_id = v_c.id and h.status in ('open', 'assigned')),
    'drafts', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'status', d.status, 'total', d.total, 'summary', d.summary,
                  'created_at', d.created_at, 'expires_at', d.expires_at, 'error', d.error,
                  'order_number', (select o.number from public.orders o where o.id = d.order_id)) order by d.created_at desc)
                 from (select * from public.nexa_order_drafts where conversation_id = v_c.id order by created_at desc limit 5) d), '[]'::jsonb));
end $$;

-- Resposta da equipe: assume a conversa (a IA pausa) e enfileira o envio. Só dentro da janela de 24 h.
create or replace function public.nexa_send_human_message(p_conversation uuid, p_text text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_c public.nexa_conversations; v_text text := btrim(coalesce(p_text, '')); v_id uuid; v_min int;
begin
  select * into v_c from public.nexa_conversations where id = p_conversation for update;
  if v_c.id is null then raise exception 'Conversa não encontrada' using errcode = 'PT404'; end if;
  perform private.require_nexa(v_c.tenant_id, 'nexa.manage');
  if char_length(v_text) not between 1 and 4096 then raise exception 'Escreva a mensagem (até 4096 caracteres)' using errcode = '22023'; end if;
  if not private.nexa_has_access(v_c.tenant_id) then raise exception 'O NEXA está sem acesso nesta loja' using errcode = 'P0403'; end if;
  if v_c.last_inbound_at is null or v_c.last_inbound_at < now() - interval '24 hours' then
    raise exception 'Fora da janela de 24 horas do WhatsApp: só é possível responder até 24 h após a última mensagem do cliente'
      using errcode = '22023';
  end if;
  select human_lock_minutes into v_min from public.nexa_settings where id;
  update public.nexa_conversations set status = 'human_active', locked_by = auth.uid(),
         lock_expires_at = now() + make_interval(mins => v_min), ai_busy_until = null, last_message_at = now() where id = v_c.id;
  update public.nexa_human_handoffs set status = 'assigned', assigned_to = auth.uid() where conversation_id = v_c.id and status = 'open';
  insert into public.nexa_messages(tenant_id, conversation_id, direction, sender_type, sender_user_id, message_type, body, status)
  values (v_c.tenant_id, v_c.id, 'out', 'human', auth.uid(), 'text', v_text, 'queued')
  returning id into v_id;
  perform private.nexa_enqueue(v_c.tenant_id, 'whatsapp.send_requested', 'nexa:wa:out:' || v_id,
    jsonb_build_object('conversation_id', v_c.id, 'message_id', v_id));
  perform private.nexa_audit(v_c.tenant_id, 'human_message_sent', 'nexa_conversation', v_c.id::text, '{}'::jsonb);
  return jsonb_build_object('message_id', v_id, 'status', 'queued');
end $$;

-- Referência da mídia (para a Central ver foto/áudio, ex.: comprovante). O token nunca sai do servidor.
create or replace function public.nexa_message_media_ref(p_message uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_m public.nexa_messages;
begin
  select * into v_m from public.nexa_messages where id = p_message;
  if v_m.id is null then raise exception 'Mensagem não encontrada' using errcode = 'PT404'; end if;
  perform private.require_nexa(v_m.tenant_id, 'nexa.manage');
  if v_m.media is null or not (v_m.media ? 'media_id') then raise exception 'Mensagem sem mídia' using errcode = '22023'; end if;
  return jsonb_build_object('message_id', v_m.id, 'conversation_id', v_m.conversation_id, 'type', v_m.message_type,
                            'media_id', v_m.media->>'media_id', 'mime_type', v_m.media->>'mime_type');
end $$;

-- Opções do canal (fotos do catálogo, resposta em áudio, pedidos pelo WhatsApp)
create or replace function public.nexa_save_channel_options(p_tenant uuid, p_options jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_ts public.nexa_tenant_settings;
begin
  perform private.require_nexa(p_tenant, 'nexa.manage');
  if jsonb_typeof(p_options) <> 'object' then raise exception 'Opções inválidas' using errcode = '22023'; end if;
  insert into public.nexa_tenant_settings(tenant_id) values (p_tenant) on conflict (tenant_id) do nothing;
  update public.nexa_tenant_settings set
    catalog_images_enabled = coalesce((p_options->>'catalog_images_enabled')::boolean, catalog_images_enabled),
    audio_reply_enabled = coalesce((p_options->>'audio_reply_enabled')::boolean, audio_reply_enabled),
    order_taking_enabled = coalesce((p_options->>'order_taking_enabled')::boolean, order_taking_enabled),
    updated_at = now(), updated_by = auth.uid()
   where tenant_id = p_tenant returning * into v_ts;
  perform private.nexa_audit(p_tenant, 'channel_options_saved', 'nexa_tenant_settings', p_tenant::text,
    jsonb_build_object('catalog_images', v_ts.catalog_images_enabled, 'audio_reply', v_ts.audio_reply_enabled, 'order_taking', v_ts.order_taking_enabled));
  return jsonb_build_object('catalog_images_enabled', v_ts.catalog_images_enabled, 'audio_reply_enabled', v_ts.audio_reply_enabled,
                            'order_taking_enabled', v_ts.order_taking_enabled);
end $$;

create or replace function public.nexa_channel_options(p_tenant uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_ts public.nexa_tenant_settings;
begin
  perform private.require_nexa(p_tenant, 'nexa.view');
  select * into v_ts from public.nexa_tenant_settings where tenant_id = p_tenant;
  return jsonb_build_object('catalog_images_enabled', coalesce(v_ts.catalog_images_enabled, false),
                            'audio_reply_enabled', coalesce(v_ts.audio_reply_enabled, false),
                            'order_taking_enabled', coalesce(v_ts.order_taking_enabled, false),
                            'can_manage', private.nexa_can(p_tenant, 'nexa.manage'));
end $$;

-- 8. Permissões ---------------------------------------------------------------------------------------------------
revoke all on function private.nexa_handoff_classify(), private.nexa_brl(numeric), private.nexa_payment_label(text),
  private.nexa_system_reply(uuid, text), private.nexa_prepare_order(public.nexa_conversations, jsonb), private.nexa_tick(),
  private.nexa_preview(text, text) from public, anon, authenticated;
grant execute on function private.nexa_system_reply(uuid, text), private.nexa_prepare_order(public.nexa_conversations, jsonb),
  private.nexa_tick() to service_role;

revoke all on function public.service_nexa_order_confirmation(uuid), public.service_nexa_claim_event_by_key(text, text),
  public.service_nexa_queue_due(int) from public, anon, authenticated;
grant execute on function public.service_nexa_order_confirmation(uuid), public.service_nexa_claim_event_by_key(text, text),
  public.service_nexa_queue_due(int) to service_role;

revoke all on function public.nexa_inbox(uuid, text, int), public.nexa_conversation_thread(uuid, int),
  public.nexa_send_human_message(uuid, text), public.nexa_message_media_ref(uuid), public.nexa_save_channel_options(uuid, jsonb),
  public.nexa_channel_options(uuid) from public, anon;
grant execute on function public.nexa_inbox(uuid, text, int), public.nexa_conversation_thread(uuid, int),
  public.nexa_send_human_message(uuid, text), public.nexa_message_media_ref(uuid), public.nexa_save_channel_options(uuid, jsonb),
  public.nexa_channel_options(uuid) to authenticated, service_role;

-- 9. Rotina por minuto (pg_cron, quando disponível) ------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'cron') then
    begin
      perform cron.schedule('ordena_nexa_tick', '* * * * *', 'select private.nexa_tick()');
    exception when others then
      raise notice 'pg_cron indisponível: %', sqlerrm;
    end;
  end if;
end $$;
