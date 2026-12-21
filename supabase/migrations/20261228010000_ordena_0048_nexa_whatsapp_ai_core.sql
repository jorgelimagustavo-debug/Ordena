-- =============================================================================
-- ORDENA — Migration 0048: ORDENA NEXA, Onda 2 (WhatsApp oficial, fila e NEXA AI CORE)
-- Aditiva sobre a 0047:
--   * conversas, mensagens (deduplicação por wamid), consumo de IA por modalidade e transferências para humano;
--   * fila da 0047: retirada por tipo de evento, "dead letter" com data, reaproveitamento de processamento esquecido;
--   * funções de serviço (só service_role) usadas pelas Edge Functions nexa-whatsapp-webhook, nexa-queue-worker e
--     nexa-whatsapp-send; o tenant vem SEMPRE do número (phone_number_id) ou da conversa, nunca do modelo de IA;
--   * ferramentas do agente SOMENTE de leitura (loja, cardápio real, status de pedido do próprio cliente) + pedido de
--     atendimento humano; nada aqui cria pedido, aprova pagamento ou altera cardápio;
--   * a IA só responde com assinatura do NEXA com acesso pago (private.nexa_has_access), resposta automática ligada,
--     WhatsApp conectado, conversa sem atendimento humano e dentro da franquia (service_nexa_record_usage da 0047);
--   * token do WhatsApp continua no Vault (só a referência na tabela); nenhuma coluna sensível é legível pelo cliente.
-- Não toca em subscriptions, billing_checkouts, planos, mercadopago-webhook, billing-checkout ou service_apply_checkout.
-- Erros: não encontrado PT404; validação 22023; permissão 42501; conflito PT409.
-- =============================================================================

-- 1. Regras novas (padrões conservadores; áudio e imagens de catálogo desligados) ------------------------------
alter table public.nexa_settings
  add column if not exists ai_debounce_seconds int not null default 4 check (ai_debounce_seconds between 0 and 30),
  add column if not exists human_lock_minutes int not null default 30 check (human_lock_minutes between 5 and 1440);
alter table public.nexa_tenant_settings
  add column if not exists catalog_images_enabled boolean not null default false,
  add column if not exists audio_reply_enabled boolean not null default false;
comment on column public.nexa_tenant_settings.audio_reply_enabled is 'NEXA: responder em áudio (desligado por padrão para proteger a margem).';
create unique index if not exists nexa_whatsapp_accounts_phone_number on public.nexa_whatsapp_accounts(phone_number_id)
  where phone_number_id is not null;

-- 2. Conversas ------------------------------------------------------------------------------------------------
create table if not exists public.nexa_conversations (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references public.tenants(id) on delete cascade,
  account_id       uuid not null references public.nexa_whatsapp_accounts(id) on delete cascade,
  channel          text not null default 'whatsapp' check (channel = 'whatsapp'),
  customer_wa_id   text not null check (customer_wa_id ~ '^[0-9]{8,15}$'),
  customer_name    text check (customer_name is null or char_length(customer_name) <= 80),
  status           text not null default 'ai_active' check (status in ('ai_active', 'human_active', 'closed')),
  locked_by        uuid references auth.users(id) on delete set null,
  lock_expires_at  timestamptz,
  ai_busy_until    timestamptz,
  ai_month         date,
  last_message_at  timestamptz not null default now(),
  last_inbound_at  timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (tenant_id, id),
  unique (account_id, customer_wa_id)
);
comment on table public.nexa_conversations is 'NEXA: uma conversa por cliente e número de WhatsApp da loja. ai_active = IA responde; human_active = IA pausada (atendimento humano); closed = encerrada (reabre na próxima mensagem).';
create index if not exists nexa_conversations_tenant_ix on public.nexa_conversations(tenant_id, last_message_at desc);
create index if not exists nexa_conversations_locked_by_ix on public.nexa_conversations(locked_by);
create trigger nexa_conversations_touch before update on public.nexa_conversations
  for each row execute function private.touch_updated_at();

-- 3. Mensagens (wamid único = deduplicação) ---------------------------------------------------------------------
create table if not exists public.nexa_messages (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references public.tenants(id) on delete cascade,
  conversation_id  uuid not null,
  direction        text not null check (direction in ('in', 'out')),
  sender_type      text not null check (sender_type in ('customer', 'ai', 'human', 'system')),
  sender_user_id   uuid references auth.users(id) on delete set null,
  wa_message_id    text check (wa_message_id is null or char_length(wa_message_id) between 8 and 200),
  message_type     text not null check (message_type in ('text', 'audio', 'image', 'unsupported')),
  body             text check (body is null or char_length(body) <= 4096),
  media            jsonb check (media is null or jsonb_typeof(media) = 'object'),
  status           text not null check (status in ('received', 'queued', 'sent', 'delivered', 'read', 'failed')),
  error            text check (error is null or char_length(error) <= 300),
  created_at       timestamptz not null default now(),
  status_at        timestamptz not null default now(),
  foreign key (tenant_id, conversation_id) references public.nexa_conversations(tenant_id, id) on delete cascade,
  check ((direction = 'in') = (sender_type = 'customer')),
  check (direction = 'out' or status = 'received')
);
comment on table public.nexa_messages is 'NEXA: mensagens do WhatsApp. Mídia só por referência (id da Meta, tipo, sha256); sem tokens.';
create unique index if not exists nexa_messages_wamid on public.nexa_messages(wa_message_id) where wa_message_id is not null;
create index if not exists nexa_messages_conv_ix on public.nexa_messages(tenant_id, conversation_id, created_at);
create index if not exists nexa_messages_sender_user_ix on public.nexa_messages(sender_user_id);

-- 4. Consumo de IA (custo estimado só para a gestão NEXA) ----------------------------------------------------------
create table if not exists public.nexa_ai_usage (
  id                    bigint generated always as identity primary key,
  tenant_id             uuid not null references public.tenants(id) on delete cascade,
  conversation_id       uuid,
  message_id            uuid references public.nexa_messages(id) on delete set null,
  subscription_id       uuid references public.nexa_subscriptions(id) on delete set null,
  provider              text not null check (provider ~ '^[a-z0-9_.-]{2,40}$'),
  model                 text not null check (char_length(model) between 1 and 80),
  modality              text not null check (modality in ('text', 'audio', 'image')),
  input_tokens          int not null default 0 check (input_tokens between 0 and 10000000),
  output_tokens         int not null default 0 check (output_tokens between 0 and 10000000),
  estimated_cost_cents  numeric(12,4) check (estimated_cost_cents is null or estimated_cost_cents >= 0),
  cycle_month           date not null check (extract(day from cycle_month) = 1),
  created_at            timestamptz not null default now(),
  foreign key (tenant_id, conversation_id) references public.nexa_conversations(tenant_id, id) on delete cascade
);
comment on table public.nexa_ai_usage is 'NEXA: chamadas de IA por modalidade (texto, áudio, imagem), tokens e custo estimado (null quando não há tabela de preços configurada).';
create index if not exists nexa_ai_usage_tenant_ix on public.nexa_ai_usage(tenant_id, cycle_month);
create index if not exists nexa_ai_usage_conv_ix on public.nexa_ai_usage(tenant_id, conversation_id);
create index if not exists nexa_ai_usage_message_ix on public.nexa_ai_usage(message_id);
create index if not exists nexa_ai_usage_sub_ix on public.nexa_ai_usage(subscription_id);

-- 5. Transferências para atendimento humano ----------------------------------------------------------------------
create table if not exists public.nexa_human_handoffs (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references public.tenants(id) on delete cascade,
  conversation_id  uuid not null,
  reason           text not null check (char_length(reason) between 2 and 200),
  requested_by     text not null check (requested_by in ('ai', 'customer', 'staff', 'system')),
  status           text not null default 'open' check (status in ('open', 'assigned', 'resolved', 'canceled')),
  assigned_to      uuid references auth.users(id) on delete set null,
  created_at       timestamptz not null default now(),
  resolved_at      timestamptz,
  foreign key (tenant_id, conversation_id) references public.nexa_conversations(tenant_id, id) on delete cascade
);
comment on table public.nexa_human_handoffs is 'NEXA: pedidos de atendimento humano. Enquanto houver um aberto, a IA fica pausada na conversa.';
create unique index if not exists nexa_human_handoffs_one_open on public.nexa_human_handoffs(conversation_id) where status in ('open', 'assigned');
create index if not exists nexa_human_handoffs_tenant_ix on public.nexa_human_handoffs(tenant_id, status, created_at desc);
create index if not exists nexa_human_handoffs_assigned_ix on public.nexa_human_handoffs(assigned_to);

-- 6. Fila da 0047: dead letter, conversa e índices de retirada ------------------------------------------------------
-- available_at é o "next_retry_at" (próxima tentativa); status 'dead' é a dead letter (dead_lettered_at registra quando).
alter table public.nexa_event_queue
  add column if not exists conversation_id uuid references public.nexa_conversations(id) on delete cascade,
  add column if not exists dead_lettered_at timestamptz;
create index if not exists nexa_event_queue_kind_ready_ix on public.nexa_event_queue(kind, available_at, id) where status in ('pending', 'failed');
create index if not exists nexa_event_queue_stale_ix on public.nexa_event_queue(locked_at) where status = 'processing';
create index if not exists nexa_event_queue_conv_ix on public.nexa_event_queue(conversation_id);
create index if not exists nexa_event_queue_dead_ix on public.nexa_event_queue(dead_lettered_at) where status = 'dead';

-- Retirada por tipo: cada worker pega só os eventos que sabe tratar; "processing" esquecido há mais de 10 min volta
-- para a fila, ou vai para a dead letter se já esgotou as tentativas
create or replace function public.service_nexa_claim_events_by_kind(p_worker text, p_kinds text[], p_limit int default 10)
returns setof public.nexa_event_queue language plpgsql security definer set search_path = '' as $$
begin
  if p_limit is null or p_limit not between 1 and 100 then raise exception 'Limite inválido' using errcode = '22023'; end if;
  if p_kinds is null or cardinality(p_kinds) = 0 then raise exception 'Informe os tipos de evento' using errcode = '22023'; end if;
  update public.nexa_event_queue
     set status = 'dead', dead_lettered_at = now(), locked_at = null, last_error = coalesce(last_error, 'processamento esquecido')
   where status = 'processing' and locked_at < now() - interval '10 minutes' and attempts >= max_attempts and kind = any(p_kinds);
  return query
  update public.nexa_event_queue q
     set status = 'processing', attempts = q.attempts + 1, locked_at = now(), locked_by = left(coalesce(p_worker, 'worker'), 60)
   where q.id in (select e.id from public.nexa_event_queue e
                   where e.kind = any(p_kinds)
                     and ((e.status in ('pending', 'failed') and e.available_at <= now())
                          or (e.status = 'processing' and e.locked_at < now() - interval '10 minutes'))
                     and e.attempts < e.max_attempts
                   order by e.available_at, e.id
                   for update skip locked
                   limit p_limit)
  returning q.*;
end $$;

-- Mesma regra da 0047, registrando quando o evento foi para a dead letter
create or replace function public.service_nexa_finish_event(p_id bigint, p_ok boolean, p_error text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare v_e public.nexa_event_queue; v_status text;
begin
  select * into v_e from public.nexa_event_queue where id = p_id for update;
  if v_e.id is null then raise exception 'Evento não encontrado' using errcode = 'PT404'; end if;
  if v_e.status <> 'processing' then return v_e.status; end if;
  if p_ok then
    update public.nexa_event_queue set status = 'done', processed_at = now(), locked_at = null, last_error = null where id = p_id;
    return 'done';
  end if;
  update public.nexa_event_queue
     set status = case when attempts >= max_attempts then 'dead' else 'failed' end,
         dead_lettered_at = case when attempts >= max_attempts then now() end,
         available_at = now() + make_interval(mins => least(60, power(2, attempts)::int)),
         locked_at = null, last_error = left(coalesce(p_error, 'erro'), 300)
   where id = p_id
  returning status into v_status;
  return v_status;
end $$;

-- 7. Regras internas ---------------------------------------------------------------------------------------------
-- Variantes do número brasileiro (o WhatsApp às vezes entrega o celular sem o nono dígito)
create or replace function private.nexa_phone_variants(p text)
returns text[] language sql immutable set search_path = '' as $$
  select array_remove(array[d,
           case when d ~ '^55[0-9]{2}[6-9][0-9]{7}$' then substr(d, 1, 4) || '9' || substr(d, 5) end,
           case when d ~ '^55[0-9]{2}9[6-9][0-9]{7}$' then substr(d, 1, 4) || substr(d, 6) end], null)
    from (select private.normalize_phone(p) d) x;
$$;

-- Texto sem acento e em minúsculas, para busca no cardápio
create or replace function private.nexa_fold(p text)
returns text language sql immutable set search_path = '' as $$
  select lower(translate(coalesce(p, ''), 'ÁÀÂÃÄáàâãäÉÈÊËéèêëÍÌÎÏíìîïÓÒÔÕÖóòôõöÚÙÛÜúùûüÇçÑñ',
                                          'AAAAAaaaaaEEEEeeeeIIIIiiiiOOOOOoooooUUUUuuuuCcNn'));
$$;

-- IA pausada: conversa com humano (trava vigente, ou transferência aberta) ou encerrada
create or replace function private.nexa_conv_ai_paused(c public.nexa_conversations)
returns boolean language sql stable security definer set search_path = '' as $$
  select c.status = 'closed'
      or (c.status = 'human_active'
          and (c.lock_expires_at is null or c.lock_expires_at > now()
               or exists (select 1 from public.nexa_human_handoffs h where h.conversation_id = c.id and h.status in ('open', 'assigned'))));
$$;

create or replace function private.nexa_open_handoff(p_conversation uuid, p_reason text, p_by text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_c public.nexa_conversations; v_id uuid;
begin
  select * into v_c from public.nexa_conversations where id = p_conversation for update;
  if v_c.id is null then raise exception 'Conversa não encontrada' using errcode = 'PT404'; end if;
  select id into v_id from public.nexa_human_handoffs where conversation_id = v_c.id and status in ('open', 'assigned');
  if v_id is null then
    insert into public.nexa_human_handoffs(tenant_id, conversation_id, reason, requested_by)
    values (v_c.tenant_id, v_c.id, left(btrim(coalesce(nullif(p_reason, ''), 'atendimento humano')), 200), p_by)
    returning id into v_id;
    perform private.nexa_audit(v_c.tenant_id, 'handoff_requested', 'nexa_conversation', v_c.id::text, jsonb_build_object('by', p_by));
    perform private.nexa_enqueue(v_c.tenant_id, 'conversation.handoff_requested', 'nexa:handoff:' || v_id,
      jsonb_build_object('conversation_id', v_c.id, 'handoff_id', v_id));
  end if;
  update public.nexa_conversations set status = 'human_active', lock_expires_at = null, ai_busy_until = null where id = v_c.id;
  return v_id;
end $$;

-- 8. Entrada (webhook) -------------------------------------------------------------------------------------------
create or replace function public.service_nexa_ingest_inbound(p_phone_number_id text, p_message jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_a public.nexa_whatsapp_accounts; v_c public.nexa_conversations; v_st public.nexa_settings;
        v_wamid text := p_message->>'wa_message_id'; v_from text := regexp_replace(coalesce(p_message->>'from', ''), '[^0-9]', '', 'g');
        v_type text := coalesce(p_message->>'type', 'unsupported'); v_body text; v_media jsonb; v_msg uuid; v_ev bigint; v_at timestamptz;
begin
  if v_wamid is null or char_length(v_wamid) not between 8 and 200 then raise exception 'wamid inválido' using errcode = '22023'; end if;
  if v_from !~ '^[0-9]{8,15}$' then raise exception 'Remetente inválido' using errcode = '22023'; end if;
  if v_type not in ('text', 'audio', 'image') then v_type := 'unsupported'; end if;
  select * into v_a from public.nexa_whatsapp_accounts where phone_number_id = p_phone_number_id and tenant_id is not null;
  if v_a.id is null then return jsonb_build_object('status', 'unknown_account'); end if;
  if v_a.status <> 'connected' then return jsonb_build_object('status', 'account_inactive'); end if;
  -- Deduplicação: a Meta reenvia o mesmo wamid; só a primeira entrega é registrada
  if exists (select 1 from public.nexa_messages where wa_message_id = v_wamid) then
    return jsonb_build_object('status', 'duplicate');
  end if;
  v_body := case when v_type = 'text' then left(p_message->>'text', 4096)
                 when v_type = 'image' then left(p_message->'media'->>'caption', 1024) end;
  v_media := case when v_type in ('audio', 'image') then jsonb_strip_nulls(jsonb_build_object(
               'media_id', left(p_message->'media'->>'id', 100), 'mime_type', left(p_message->'media'->>'mime_type', 80),
               'sha256', left(p_message->'media'->>'sha256', 100), 'voice', (p_message->'media'->>'voice')::boolean)) end;
  v_at := case when coalesce(p_message->>'timestamp', '') ~ '^[0-9]{9,11}$' then to_timestamp((p_message->>'timestamp')::bigint) else now() end;
  if v_at > now() + interval '5 minutes' then v_at := now(); end if;

  insert into public.nexa_conversations as c(tenant_id, account_id, customer_wa_id, customer_name, last_message_at, last_inbound_at)
  values (v_a.tenant_id, v_a.id, v_from, left(nullif(btrim(p_message->>'profile_name'), ''), 80), now(), v_at)
  on conflict (account_id, customer_wa_id) do update
    set last_message_at = now(), last_inbound_at = greatest(c.last_inbound_at, excluded.last_inbound_at),
        customer_name = coalesce(excluded.customer_name, c.customer_name),
        status = case when c.status = 'closed' then 'ai_active' else c.status end
  returning * into v_c;

  insert into public.nexa_messages(tenant_id, conversation_id, direction, sender_type, wa_message_id, message_type, body, media, status, created_at)
  values (v_a.tenant_id, v_c.id, 'in', 'customer', v_wamid, v_type, v_body, v_media, 'received', now())
  on conflict (wa_message_id) where wa_message_id is not null do nothing
  returning id into v_msg;
  if v_msg is null then return jsonb_build_object('status', 'duplicate'); end if;

  -- Debounce: a resposta espera alguns segundos; mensagens seguidas do cliente viram uma resposta só
  select * into v_st from public.nexa_settings where id;
  v_ev := private.nexa_enqueue(v_a.tenant_id, 'whatsapp.message_received', 'nexa:wa:in:' || v_wamid,
            jsonb_build_object('conversation_id', v_c.id, 'message_id', v_msg));
  update public.nexa_event_queue set conversation_id = v_c.id, available_at = now() + make_interval(secs => v_st.ai_debounce_seconds)
   where id = v_ev and status = 'pending';
  return jsonb_build_object('status', 'stored', 'conversation_id', v_c.id, 'message_id', v_msg, 'event_id', v_ev,
                            'debounce_seconds', v_st.ai_debounce_seconds);
end $$;

-- Status de entrega vindos da Meta: só avança (queued < sent < delivered < read); falha não desfaz entregue/lido
create or replace function public.service_nexa_apply_status(p_wa_message_id text, p_status text, p_error text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare v_m public.nexa_messages; v_rank int; v_new int;
begin
  if p_status not in ('sent', 'delivered', 'read', 'failed') then return 'ignored'; end if;
  select * into v_m from public.nexa_messages where wa_message_id = p_wa_message_id and direction = 'out' for update;
  if v_m.id is null then return 'unknown'; end if;
  v_rank := case v_m.status when 'queued' then 0 when 'sent' then 1 when 'delivered' then 2 when 'read' then 3 when 'failed' then 1 else 0 end;
  v_new := case p_status when 'sent' then 1 when 'delivered' then 2 when 'read' then 3 else -1 end;
  if p_status = 'failed' then
    if v_m.status in ('delivered', 'read') then return v_m.status; end if;
    update public.nexa_messages set status = 'failed', error = left(coalesce(p_error, 'falha no envio'), 300), status_at = now() where id = v_m.id;
    return 'failed';
  end if;
  if v_new <= v_rank and v_m.status <> 'failed' then return v_m.status; end if;
  update public.nexa_messages set status = p_status, error = null, status_at = now() where id = v_m.id;
  return p_status;
end $$;

-- 9. Worker: decidir se a IA responde (e reservar a franquia) ----------------------------------------------------------
create or replace function public.service_nexa_begin_ai_reply(p_message uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_m public.nexa_messages; v_c public.nexa_conversations; v_a public.nexa_whatsapp_accounts; v_ts public.nexa_tenant_settings;
        v_t public.tenants; v_month date; v_new_conv boolean; v_sub uuid;
begin
  select * into v_m from public.nexa_messages where id = p_message and direction = 'in';
  if v_m.id is null then raise exception 'Mensagem não encontrada' using errcode = 'PT404'; end if;
  select * into v_c from public.nexa_conversations where id = v_m.conversation_id for update;
  if private.nexa_conv_ai_paused(v_c) then return jsonb_build_object('action', 'skip', 'reason', 'human_or_closed'); end if;
  -- Debounce: se o cliente mandou outra mensagem depois desta, o evento da mais recente responde por todas
  if exists (select 1 from public.nexa_messages n where n.conversation_id = v_c.id and n.direction = 'in'
               and (n.created_at, n.id) > (v_m.created_at, v_m.id)) then
    return jsonb_build_object('action', 'skip', 'reason', 'debounced');
  end if;
  if exists (select 1 from public.nexa_messages n where n.conversation_id = v_c.id and n.direction = 'out'
               and n.sender_type in ('ai', 'human') and n.created_at >= v_m.created_at) then
    return jsonb_build_object('action', 'skip', 'reason', 'already_answered');
  end if;
  if not private.nexa_has_access(v_c.tenant_id) then return jsonb_build_object('action', 'skip', 'reason', 'no_access'); end if;
  select * into v_a from public.nexa_whatsapp_accounts where id = v_c.account_id;
  if v_a.status <> 'connected' then return jsonb_build_object('action', 'skip', 'reason', 'whatsapp_not_connected'); end if;
  select * into v_ts from public.nexa_tenant_settings where tenant_id = v_c.tenant_id;
  if not coalesce(v_ts.auto_reply_enabled, false) then return jsonb_build_object('action', 'skip', 'reason', 'auto_reply_off'); end if;
  if v_c.ai_busy_until > now() then return jsonb_build_object('action', 'retry', 'reason', 'busy'); end if;

  -- Franquia (política da 0047): uma "conversa" por cliente por mês + uma resposta automática por resposta
  v_month := date_trunc('month', private.tenant_today(v_c.tenant_id))::date;
  v_new_conv := v_c.ai_month is distinct from v_month;
  begin
    if v_new_conv then perform public.service_nexa_record_usage(v_c.tenant_id, 'conversation', 1); end if;
    perform public.service_nexa_record_usage(v_c.tenant_id, 'ai_reply', 1);
  exception when sqlstate 'P0402' then
    perform private.nexa_open_handoff(v_c.id, 'Franquia mensal do NEXA atingida', 'system');
    return jsonb_build_object('action', 'skip', 'reason', 'quota_reached');
  end;
  update public.nexa_conversations set ai_busy_until = now() + interval '2 minutes', ai_month = v_month where id = v_c.id;
  select * into v_t from public.tenants where id = v_c.tenant_id;
  select id into v_sub from public.nexa_subscriptions where tenant_id = v_c.tenant_id and is_current;

  return jsonb_build_object(
    'action', 'reply', 'tenant_id', v_c.tenant_id, 'conversation_id', v_c.id, 'message_id', v_m.id, 'subscription_id', v_sub,
    'cycle_month', v_month, 'counted_conversation', v_new_conv,
    'store', jsonb_build_object('name', v_t.name, 'slug', v_t.slug, 'is_open', private.is_open(v_t.id)),
    'settings', jsonb_build_object('assistant_name', coalesce(v_ts.assistant_name, 'Assistente'), 'tone', coalesce(v_ts.tone, 'friendly'),
      'greeting', v_ts.greeting, 'away_message', v_ts.away_message, 'handoff_enabled', coalesce(v_ts.handoff_enabled, true),
      'catalog_images_enabled', coalesce(v_ts.catalog_images_enabled, false), 'audio_reply_enabled', coalesce(v_ts.audio_reply_enabled, false)),
    'customer_name', v_c.customer_name,
    -- Histórico curto (sem telefone do cliente): o modelo não precisa dele; as ferramentas usam o da conversa
    'history', coalesce((select jsonb_agg(jsonb_build_object('id', h.id, 'direction', h.direction, 'sender_type', h.sender_type,
                                  'type', h.message_type, 'body', h.body, 'media', h.media, 'created_at', h.created_at) order by h.created_at, h.id)
                           from (select * from public.nexa_messages where conversation_id = v_c.id
                                  order by created_at desc, id desc limit 20) h), '[]'::jsonb));
end $$;

-- Desiste da resposta (erro antes de responder): libera a conversa e devolve a franquia reservada
create or replace function public.service_nexa_abort_ai_reply(p_conversation uuid, p_refund boolean default true)
returns void language plpgsql security definer set search_path = '' as $$
declare v_c public.nexa_conversations;
begin
  select * into v_c from public.nexa_conversations where id = p_conversation for update;
  if v_c.id is null then return; end if;
  update public.nexa_conversations set ai_busy_until = null where id = v_c.id;
  if p_refund then
    update public.nexa_usage_months set ai_replies_used = greatest(0, ai_replies_used - 1), updated_at = now()
     where tenant_id = v_c.tenant_id and month = v_c.ai_month;
  end if;
end $$;

-- Grava a resposta da IA (texto, imagens do catálogo validadas pelo banco), o consumo e enfileira o envio
create or replace function public.service_nexa_finish_ai_reply(p_conversation uuid, p_reply jsonb, p_usage jsonb default '[]'::jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_c public.nexa_conversations; v_ts public.nexa_tenant_settings; v_text text := btrim(coalesce(p_reply->>'text', ''));
        v_ids uuid[] := '{}'; v_id uuid; v_img jsonb; v_p public.products; v_u jsonb; v_first uuid; v_n int := 0; v_sub uuid;
begin
  select * into v_c from public.nexa_conversations where id = p_conversation for update;
  if v_c.id is null then raise exception 'Conversa não encontrada' using errcode = 'PT404'; end if;
  if jsonb_typeof(p_reply) <> 'object' then raise exception 'Resposta inválida' using errcode = '22023'; end if;
  if char_length(v_text) not between 1 and 4096 then raise exception 'Texto da resposta inválido' using errcode = '22023'; end if;
  if jsonb_typeof(coalesce(p_usage, '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_usage, '[]'::jsonb)) > 20 then
    raise exception 'Consumo inválido' using errcode = '22023';
  end if;
  select * into v_ts from public.nexa_tenant_settings where tenant_id = v_c.tenant_id;

  insert into public.nexa_messages(tenant_id, conversation_id, direction, sender_type, message_type, body, media, status)
  values (v_c.tenant_id, v_c.id, 'out', 'ai', 'text', v_text,
          case when coalesce((p_reply->>'audio')::boolean, false) and coalesce(v_ts.audio_reply_enabled, false)
               then jsonb_build_object('audio_requested', true) end, 'queued')
  returning id into v_first;
  v_ids := v_ids || v_first;

  -- Imagens do catálogo: só com a opção ligada, no máximo 3, produto ativo da própria loja e com foto (nada inventado)
  if coalesce(v_ts.catalog_images_enabled, false) and jsonb_typeof(p_reply->'images') = 'array' then
    for v_img in select * from jsonb_array_elements(p_reply->'images') limit 3 loop
      select * into v_p from public.products
       where tenant_id = v_c.tenant_id and id::text = v_img->>'product_id' and is_active and image_path is not null;
      if v_p.id is not null then
        insert into public.nexa_messages(tenant_id, conversation_id, direction, sender_type, message_type, body, media, status)
        values (v_c.tenant_id, v_c.id, 'out', 'ai', 'image', left(v_p.name, 200),
                jsonb_build_object('product_id', v_p.id, 'image_path', v_p.image_path), 'queued')
        returning id into v_id;
        v_ids := v_ids || v_id;
      end if;
    end loop;
  end if;

  select id into v_sub from public.nexa_subscriptions where tenant_id = v_c.tenant_id and is_current;
  for v_u in select * from jsonb_array_elements(coalesce(p_usage, '[]'::jsonb)) loop
    insert into public.nexa_ai_usage(tenant_id, conversation_id, message_id, subscription_id, provider, model, modality,
                                     input_tokens, output_tokens, estimated_cost_cents, cycle_month)
    values (v_c.tenant_id, v_c.id, v_first, v_sub, v_u->>'provider', v_u->>'model', v_u->>'modality',
            coalesce((v_u->>'input_tokens')::int, 0), coalesce((v_u->>'output_tokens')::int, 0),
            (v_u->>'estimated_cost_cents')::numeric,
            coalesce(v_c.ai_month, date_trunc('month', private.tenant_today(v_c.tenant_id))::date));
    v_n := v_n + 1;
  end loop;

  update public.nexa_conversations set ai_busy_until = null, last_message_at = now() where id = v_c.id;
  if jsonb_typeof(p_reply->'handoff') = 'object' then
    perform private.nexa_open_handoff(v_c.id, p_reply->'handoff'->>'reason', 'ai');
  end if;
  foreach v_id in array v_ids loop
    perform private.nexa_enqueue(v_c.tenant_id, 'whatsapp.send_requested', 'nexa:wa:out:' || v_id,
      jsonb_build_object('conversation_id', v_c.id, 'message_id', v_id));
  end loop;
  return jsonb_build_object('message_ids', to_jsonb(v_ids), 'usage_rows', v_n);
end $$;

-- 10. Envio (nexa-whatsapp-send) -------------------------------------------------------------------------------------
-- Dados para enviar UMA mensagem de saída. O token sai do Vault só aqui (service_role); nunca vai para o cliente.
create or replace function public.service_nexa_outbound(p_message uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_m public.nexa_messages; v_c public.nexa_conversations; v_a public.nexa_whatsapp_accounts; v_token text;
begin
  select * into v_m from public.nexa_messages where id = p_message and direction = 'out';
  if v_m.id is null then raise exception 'Mensagem não encontrada' using errcode = 'PT404'; end if;
  if v_m.status <> 'queued' then return jsonb_build_object('action', 'skip', 'reason', 'already_' || v_m.status); end if;
  select * into v_c from public.nexa_conversations where id = v_m.conversation_id;
  select * into v_a from public.nexa_whatsapp_accounts where id = v_c.account_id;
  if v_a.status <> 'connected' or v_a.phone_number_id is null then
    return jsonb_build_object('action', 'fail', 'reason', 'whatsapp_not_connected');
  end if;
  -- Mensagem livre só dentro da janela de 24 h desde a última mensagem do cliente (fora dela, só modelo aprovado: Onda 3)
  if v_c.last_inbound_at is null or v_c.last_inbound_at < now() - interval '24 hours' then
    return jsonb_build_object('action', 'fail', 'reason', 'outside_24h_window');
  end if;
  -- A IA nunca fala por cima de um humano: mensagem da IA presa na fila não sai se a conversa passou para humano
  if v_m.sender_type = 'ai' and v_c.status = 'human_active'
     and exists (select 1 from public.nexa_messages h where h.conversation_id = v_c.id and h.sender_type = 'human' and h.created_at > v_m.created_at) then
    return jsonb_build_object('action', 'fail', 'reason', 'human_took_over');
  end if;
  if v_a.token_secret_id is not null and to_regclass('vault.decrypted_secrets') is not null then
    execute 'select decrypted_secret from vault.decrypted_secrets where id = $1' into v_token using v_a.token_secret_id;
  end if;
  return jsonb_build_object('action', 'send', 'message_id', v_m.id, 'to', v_c.customer_wa_id, 'phone_number_id', v_a.phone_number_id,
    'type', v_m.message_type, 'body', v_m.body, 'media', v_m.media, 'token', v_token);
end $$;

create or replace function public.service_nexa_mark_sent(p_message uuid, p_wa_message_id text, p_error text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare v_m public.nexa_messages;
begin
  select * into v_m from public.nexa_messages where id = p_message and direction = 'out' for update;
  if v_m.id is null then raise exception 'Mensagem não encontrada' using errcode = 'PT404'; end if;
  if v_m.status <> 'queued' then return v_m.status; end if;
  if p_error is not null or p_wa_message_id is null then
    update public.nexa_messages set status = 'failed', error = left(coalesce(p_error, 'falha no envio'), 300), status_at = now() where id = v_m.id;
    return 'failed';
  end if;
  update public.nexa_messages set status = 'sent', wa_message_id = p_wa_message_id, status_at = now(), error = null where id = v_m.id;
  return 'sent';
end $$;

-- Acesso à mídia recebida (áudio/imagem) da conversa: número da loja e token do Vault, só para o worker (service_role)
create or replace function public.service_nexa_media_access(p_conversation uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_c public.nexa_conversations; v_a public.nexa_whatsapp_accounts; v_token text;
begin
  select * into v_c from public.nexa_conversations where id = p_conversation;
  if v_c.id is null then raise exception 'Conversa não encontrada' using errcode = 'PT404'; end if;
  select * into v_a from public.nexa_whatsapp_accounts where id = v_c.account_id;
  if v_a.status <> 'connected' then return jsonb_build_object('ok', false, 'reason', 'whatsapp_not_connected'); end if;
  if v_a.token_secret_id is not null and to_regclass('vault.decrypted_secrets') is not null then
    execute 'select decrypted_secret from vault.decrypted_secrets where id = $1' into v_token using v_a.token_secret_id;
  end if;
  return jsonb_build_object('ok', v_token is not null, 'reason', case when v_token is null then 'token_not_configured' end,
                            'phone_number_id', v_a.phone_number_id, 'token', v_token);
end $$;

-- 11. Ferramentas do agente (SOMENTE leitura + pedido de humano). O tenant e o telefone vêm da conversa. -----------------
create or replace function public.service_nexa_tool(p_conversation uuid, p_tool text, p_args jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_c public.nexa_conversations; v_sf jsonb; v_q text; v_words text[]; v_cat text; v_limit int; v_num bigint; v_res jsonb;
begin
  select * into v_c from public.nexa_conversations where id = p_conversation;
  if v_c.id is null then raise exception 'Conversa não encontrada' using errcode = 'PT404'; end if;
  p_args := coalesce(p_args, '{}'::jsonb);
  if jsonb_typeof(p_args) <> 'object' then raise exception 'Argumentos inválidos' using errcode = '22023'; end if;

  if p_tool = 'get_store_info' then
    v_sf := private.storefront_payload(v_c.tenant_id);
    return jsonb_build_object('name', v_sf->'tenant'->>'name', 'slug', v_sf->'tenant'->>'slug', 'is_open', v_sf->'is_open',
      'paused', v_sf->'paused', 'opening_hours', v_sf->'settings'->'opening_hours',
      'address', jsonb_build_object('line', v_sf->'settings'->>'address_line', 'neighborhood', v_sf->'settings'->>'neighborhood',
                                    'city', v_sf->'settings'->>'city', 'state', v_sf->'settings'->>'state'),
      'accepts_delivery', v_sf->'settings'->'accepts_delivery', 'accepts_pickup', v_sf->'settings'->'accepts_pickup',
      'min_order_value', v_sf->'settings'->'min_order_value', 'default_delivery_fee', v_sf->'settings'->'default_delivery_fee',
      'estimated_minutes', v_sf->'settings'->'estimated_minutes', 'payment_methods', v_sf->'settings'->'payment_methods',
      'delivery_zones', v_sf->'delivery_zones',
      'storefront_published', coalesce((select storefront_published from public.tenant_settings where tenant_id = v_c.tenant_id), false));

  elsif p_tool = 'get_menu_categories' then
    v_sf := private.storefront_payload(v_c.tenant_id);
    return jsonb_build_object('categories', coalesce((select jsonb_agg(jsonb_build_object('id', c->>'id', 'name', c->>'name',
             'products', (select count(*) from jsonb_array_elements(v_sf->'products') p where p->>'category_id' = c->>'id')))
             from jsonb_array_elements(v_sf->'categories') c), '[]'::jsonb));

  elsif p_tool = 'search_menu' then
    v_q := left(btrim(coalesce(p_args->>'query', '')), 80);
    v_cat := nullif(p_args->>'category_id', '');
    v_limit := least(greatest(coalesce((p_args->>'limit')::int, 8), 1), 15);
    if v_q = '' and v_cat is null then raise exception 'Informe o que procurar' using errcode = '22023'; end if;
    v_words := array_remove(regexp_split_to_array(private.nexa_fold(v_q), '\s+'), '');
    v_sf := private.storefront_payload(v_c.tenant_id);
    select coalesce(jsonb_agg(jsonb_build_object('id', p->>'id', 'name', p->>'name', 'description', p->>'description',
             'category', (select c->>'name' from jsonb_array_elements(v_sf->'categories') c where c->>'id' = p->>'category_id'),
             'price', (p->>'final_price')::numeric, 'regular_price', (p->>'price')::numeric,
             'available', not coalesce((p->>'out_of_stock')::boolean, false), 'has_image', p->>'image_path' is not null,
             'addon_groups', p->'addon_groups')), '[]'::jsonb)
      into v_res
      from (select p from jsonb_array_elements(v_sf->'products') p
             where (v_cat is null or p->>'category_id' = v_cat)
               and (cardinality(v_words) = 0 or not exists (
                     select 1 from unnest(v_words) w
                      where position(w in private.nexa_fold(concat_ws(' ', p->>'name', p->>'description',
                              (select c->>'name' from jsonb_array_elements(v_sf->'categories') c where c->>'id' = p->>'category_id')))) = 0))
             limit v_limit) x;
    return jsonb_build_object('products', v_res, 'count', jsonb_array_length(v_res));

  elsif p_tool = 'get_order_status' then
    v_num := nullif(regexp_replace(coalesce(p_args->>'order_number', ''), '[^0-9]', '', 'g'), '')::bigint;
    -- Só pedidos do MESMO telefone da conversa (o modelo não escolhe o telefone), últimos 30 dias, sem endereço
    select coalesce(jsonb_agg(jsonb_build_object('number', o.number, 'status', o.status, 'fulfillment', o.fulfillment,
             'total', o.total, 'payment_status', o.payment_status, 'created_at', o.created_at) order by o.created_at desc), '[]'::jsonb)
      into v_res
      from (select * from public.orders o
             where o.tenant_id = v_c.tenant_id and o.created_at > now() - interval '30 days'
               and private.normalize_phone(o.customer_phone) = any(private.nexa_phone_variants(v_c.customer_wa_id))
               and (v_num is null or o.number = v_num)
             order by o.created_at desc limit 3) o;
    return jsonb_build_object('orders', v_res, 'count', jsonb_array_length(v_res));

  elsif p_tool = 'request_human_handoff' then
    return jsonb_build_object('handoff_id', private.nexa_open_handoff(v_c.id, left(coalesce(p_args->>'reason', 'cliente pediu atendimento humano'), 200), 'ai'),
                              'status', 'human_active');
  end if;
  raise exception 'Ferramenta não permitida' using errcode = '42501';
end $$;

-- 12. Funções da loja (com permissão) ---------------------------------------------------------------------------------
-- Indicadores da Onda 2: conexão do WhatsApp e consumo real do mês por modalidade (sem custo: margem é da gestão NEXA)
create or replace function public.nexa_channel_overview(p_tenant uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_month date; v_wa public.nexa_whatsapp_accounts;
begin
  perform private.require_nexa(p_tenant, 'nexa.view');
  v_month := date_trunc('month', private.tenant_today(p_tenant))::date;
  select * into v_wa from public.nexa_whatsapp_accounts where tenant_id = p_tenant;
  return jsonb_build_object(
    'month', v_month,
    'connection', case when v_wa.id is null then null else jsonb_build_object('status', v_wa.status, 'mode', v_wa.connection_mode,
        'display_phone', v_wa.display_phone, 'verified_at', v_wa.verified_at, 'last_error', v_wa.last_error,
        'last_inbound_at', (select max(last_inbound_at) from public.nexa_conversations where tenant_id = p_tenant)) end,
    'ai_usage', jsonb_build_object(
        'text', (select count(*) from public.nexa_ai_usage where tenant_id = p_tenant and cycle_month = v_month and modality = 'text'),
        'audio', (select count(*) from public.nexa_ai_usage where tenant_id = p_tenant and cycle_month = v_month and modality = 'audio'),
        'image', (select count(*) from public.nexa_ai_usage where tenant_id = p_tenant and cycle_month = v_month and modality = 'image')),
    'conversations', jsonb_build_object(
        'ai_active', (select count(*) from public.nexa_conversations where tenant_id = p_tenant and status = 'ai_active'),
        'human_active', (select count(*) from public.nexa_conversations where tenant_id = p_tenant and status = 'human_active'),
        'open_handoffs', (select count(*) from public.nexa_human_handoffs where tenant_id = p_tenant and status in ('open', 'assigned'))),
    'messages_month', jsonb_build_object(
        'received', (select count(*) from public.nexa_messages m where m.tenant_id = p_tenant and m.direction = 'in'
                       and m.created_at >= (v_month::timestamp at time zone coalesce((select timezone from public.tenants where id = p_tenant), 'America/Sao_Paulo'))),
        'sent_by_ai', (select count(*) from public.nexa_messages m where m.tenant_id = p_tenant and m.sender_type = 'ai' and m.status in ('sent', 'delivered', 'read')
                       and m.created_at >= (v_month::timestamp at time zone coalesce((select timezone from public.tenants where id = p_tenant), 'America/Sao_Paulo'))),
        'failed', (select count(*) from public.nexa_messages m where m.tenant_id = p_tenant and m.direction = 'out' and m.status = 'failed'
                       and m.created_at >= (v_month::timestamp at time zone coalesce((select timezone from public.tenants where id = p_tenant), 'America/Sao_Paulo')))));
end $$;

-- Atendimento humano: assumir (pausa a IA por um tempo), devolver para a IA ou encerrar
create or replace function public.nexa_conversation_set_mode(p_conversation uuid, p_mode text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_c public.nexa_conversations; v_min int;
begin
  select * into v_c from public.nexa_conversations where id = p_conversation for update;
  if v_c.id is null then raise exception 'Conversa não encontrada' using errcode = 'PT404'; end if;
  perform private.require_nexa(v_c.tenant_id, 'nexa.manage');
  if p_mode = 'human' then
    select human_lock_minutes into v_min from public.nexa_settings where id;
    update public.nexa_conversations set status = 'human_active', locked_by = auth.uid(),
           lock_expires_at = now() + make_interval(mins => v_min), ai_busy_until = null where id = v_c.id;
    update public.nexa_human_handoffs set status = 'assigned', assigned_to = auth.uid()
     where conversation_id = v_c.id and status = 'open';
  elsif p_mode in ('ai', 'close') then
    update public.nexa_human_handoffs set status = 'resolved', resolved_at = now()
     where conversation_id = v_c.id and status in ('open', 'assigned');
    update public.nexa_conversations set status = case when p_mode = 'ai' then 'ai_active' else 'closed' end,
           locked_by = null, lock_expires_at = null where id = v_c.id;
  else
    raise exception 'Modo inválido' using errcode = '22023';
  end if;
  perform private.nexa_audit(v_c.tenant_id, 'conversation_mode', 'nexa_conversation', v_c.id::text, jsonb_build_object('mode', p_mode));
  return jsonb_build_object('status', (select status from public.nexa_conversations where id = v_c.id));
end $$;

-- GESTÃO NEXA: consumo e custo estimado de IA por loja no mês (só a gestão vê custo)
create or replace function public.nexa_admin_ai_usage(p_month date default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_month date := coalesce(date_trunc('month', p_month)::date, date_trunc('month', now() at time zone 'America/Sao_Paulo')::date);
begin
  perform private.require_nexa_viewer();
  return jsonb_build_object('month', v_month, 'tenants', coalesce((
    select jsonb_agg(jsonb_build_object('tenant_id', t.id, 'tenant_name', t.name, 'is_test', t.is_test, 'calls', x.calls,
             'text', x.text_calls, 'audio', x.audio_calls, 'image', x.image_calls, 'input_tokens', x.inp, 'output_tokens', x.outp,
             'estimated_cost_cents', x.cost) order by x.cost desc nulls last, t.name)
      from (select tenant_id, count(*) calls, count(*) filter (where modality = 'text') text_calls,
                   count(*) filter (where modality = 'audio') audio_calls, count(*) filter (where modality = 'image') image_calls,
                   sum(input_tokens) inp, sum(output_tokens) outp, sum(estimated_cost_cents) cost
              from public.nexa_ai_usage where cycle_month = v_month group by tenant_id) x
      join public.tenants t on t.id = x.tenant_id), '[]'::jsonb));
end $$;

-- 13. RLS e permissões ------------------------------------------------------------------------------------------------
alter table public.nexa_conversations enable row level security;
alter table public.nexa_messages enable row level security;
alter table public.nexa_ai_usage enable row level security;
alter table public.nexa_human_handoffs enable row level security;

-- Conteúdo das conversas (dados de clientes): só quem configura o NEXA na loja (nexa.manage). A gestão NEXA não lê.
create policy nexa_conversations_select on public.nexa_conversations for select to authenticated
  using (private.nexa_can(tenant_id, 'nexa.manage'));
create policy nexa_messages_select on public.nexa_messages for select to authenticated
  using (private.nexa_can(tenant_id, 'nexa.manage'));
create policy nexa_human_handoffs_select on public.nexa_human_handoffs for select to authenticated
  using (private.nexa_can(tenant_id, 'nexa.manage'));
create policy nexa_ai_usage_select on public.nexa_ai_usage for select to authenticated
  using (private.nexa_can(tenant_id, 'nexa.view') or private.is_nexa_viewer());

revoke all on public.nexa_conversations, public.nexa_messages, public.nexa_ai_usage, public.nexa_human_handoffs
  from public, anon, authenticated;
grant select on public.nexa_conversations, public.nexa_messages, public.nexa_human_handoffs to authenticated;
-- Consumo: a loja vê contagens e tokens; o custo estimado fica só para a gestão (nexa_admin_ai_usage)
grant select (id, tenant_id, conversation_id, message_id, subscription_id, provider, model, modality, input_tokens, output_tokens,
              cycle_month, created_at) on public.nexa_ai_usage to authenticated;
grant all on public.nexa_conversations, public.nexa_messages, public.nexa_ai_usage, public.nexa_human_handoffs to service_role;

revoke all on function private.nexa_phone_variants(text), private.nexa_fold(text), private.nexa_conv_ai_paused(public.nexa_conversations),
  private.nexa_open_handoff(uuid, text, text) from public, anon, authenticated;
grant execute on function private.nexa_phone_variants(text), private.nexa_fold(text), private.nexa_conv_ai_paused(public.nexa_conversations),
  private.nexa_open_handoff(uuid, text, text) to service_role;

revoke all on function public.service_nexa_claim_events_by_kind(text, text[], int), public.service_nexa_ingest_inbound(text, jsonb),
  public.service_nexa_apply_status(text, text, text), public.service_nexa_begin_ai_reply(uuid), public.service_nexa_abort_ai_reply(uuid, boolean),
  public.service_nexa_finish_ai_reply(uuid, jsonb, jsonb), public.service_nexa_outbound(uuid), public.service_nexa_mark_sent(uuid, text, text),
  public.service_nexa_tool(uuid, text, jsonb), public.service_nexa_finish_event(bigint, boolean, text), public.service_nexa_media_access(uuid)
  from public, anon, authenticated;
grant execute on function public.service_nexa_claim_events_by_kind(text, text[], int), public.service_nexa_ingest_inbound(text, jsonb),
  public.service_nexa_apply_status(text, text, text), public.service_nexa_begin_ai_reply(uuid), public.service_nexa_abort_ai_reply(uuid, boolean),
  public.service_nexa_finish_ai_reply(uuid, jsonb, jsonb), public.service_nexa_outbound(uuid), public.service_nexa_mark_sent(uuid, text, text),
  public.service_nexa_tool(uuid, text, jsonb), public.service_nexa_finish_event(bigint, boolean, text), public.service_nexa_media_access(uuid)
  to service_role;

revoke all on function public.nexa_channel_overview(uuid), public.nexa_conversation_set_mode(uuid, text), public.nexa_admin_ai_usage(date)
  from public, anon;
grant execute on function public.nexa_channel_overview(uuid), public.nexa_conversation_set_mode(uuid, text), public.nexa_admin_ai_usage(date)
  to authenticated, service_role;
