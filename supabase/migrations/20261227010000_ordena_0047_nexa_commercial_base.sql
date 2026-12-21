-- =============================================================================
-- ORDENA — Migration 0047: ORDENA NEXA, Onda 1 (base comercial, configuração, franquias, WhatsApp, auditoria e fila)
-- O NEXA é um ADICIONAL contratado à parte do plano principal (BASIC/PRO/MASTER):
--   * nada aqui altera subscriptions, billing_checkouts, plans, plan_versions, plan_entitlements, feature_catalog,
--     service_apply_checkout nem o webhook atual do Mercado Pago; as tabelas nexa_* não têm chave estrangeira para a
--     assinatura principal: cancelar uma não mexe na outra, e nenhum dado é apagado em cancelamento ou suspensão;
--   * preço versionado (nexa_offer_versions), começa em R$ 99,90/mês; o MASTER publica uma versão nova e ela vale para
--     novas contratações e para as renovações a partir do ciclo seguinte; o ciclo já pago fica com o preço que foi pago;
--   * estados: not_contracted (sem assinatura vigente), pending_payment, active, payment_pending (carência),
--     past_due, cancel_scheduled, canceled, suspended;
--   * o acesso só existe com pagamento CONFIRMADO: active/payment_pending/past_due/cancel_scheduled exigem
--     last_payment_at e current_period_end (restrição na tabela), e só private.nexa_apply_payment preenche esses campos
--     (chamada pelo webhook próprio, nexa-billing-webhook, via service_nexa_apply_checkout, ou pelo simulador em loja
--     de teste). Clicar em "Contratar" só cria uma cobrança pendente;
--   * permissões do módulo nexa (nexa.view, nexa.manage, nexa.contract) sem recurso de plano e sem concessão
--     automática a nenhum papel: só o dono tem acesso de saída e pode liberar a outros cargos; Garçom, Cozinha e
--     Entregador nunca têm acesso, mesmo que alguém marque a permissão;
--   * administração independente (NEXA MASTER): nexa_master_admins; o dono da plataforma é admin implícito;
--   * fila de eventos em tabela (nexa_event_queue) com chave de idempotência única e consumo com
--     "for update skip locked" (sem pgmq e sem pg_net);
--   * contas de WhatsApp sem token: o segredo fica no Vault e a tabela guarda só a referência (coluna sem leitura
--     pelo cliente). Modos: direct_cloud_api (número próprio da loja, conexão assistida), embedded_signup (fase 2) e
--     master_admin (número administrativo do NEXA MASTER).
-- Erros: não encontrado PT404; validação 22023; permissão 42501; conflito PT409; franquia P0402.
-- =============================================================================

-- 1. Administração independente (NEXA MASTER) ---------------------------------------------------------
create table if not exists public.nexa_master_admins (
  user_id     uuid primary key references auth.users(id) on delete cascade,
  role        text not null check (role in ('nexa_admin', 'nexa_viewer')),
  created_at  timestamptz not null default now(),
  created_by  uuid references auth.users(id) on delete set null default auth.uid()
);
comment on table public.nexa_master_admins is 'NEXA MASTER: quem administra (nexa_admin) ou só acompanha (nexa_viewer) o adicional NEXA. Independente de platform_admins; o dono da plataforma é admin implícito.';
create index if not exists nexa_master_admins_created_by_ix on public.nexa_master_admins(created_by);

create or replace function private.is_nexa_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select private.is_platform_owner()
      or exists (select 1 from public.nexa_master_admins where user_id = auth.uid() and role = 'nexa_admin');
$$;

create or replace function private.is_nexa_viewer()
returns boolean language sql stable security definer set search_path = '' as $$
  select private.is_nexa_admin()
      or exists (select 1 from public.nexa_master_admins where user_id = auth.uid() and role = 'nexa_viewer');
$$;

create or replace function private.require_nexa_admin()
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_nexa_admin() then
    raise exception using errcode = '42501', message = 'Acesso restrito à gestão do ORDENA NEXA.';
  end if;
end $$;

create or replace function private.require_nexa_viewer()
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_nexa_viewer() then
    raise exception using errcode = '42501', message = 'Acesso restrito à gestão do ORDENA NEXA.';
  end if;
end $$;

-- 2. Oferta comercial versionada e regras globais ---------------------------------------------------------
create table if not exists public.nexa_offer_versions (
  id                  uuid primary key default gen_random_uuid(),
  version             int not null unique check (version > 0),
  price_monthly       numeric(10,2) not null check (price_monthly > 0 and price_monthly <= 10000),
  currency            text not null default 'BRL' check (currency = 'BRL'),
  conversation_quota  int check (conversation_quota is null or conversation_quota between 1 and 10000000),
  ai_reply_quota      int check (ai_reply_quota is null or ai_reply_quota between 1 and 10000000),
  status              text not null default 'published' check (status in ('published', 'archived')),
  notes               text check (notes is null or char_length(notes) <= 300),
  published_at        timestamptz not null default now(),
  archived_at         timestamptz,
  created_by          uuid references auth.users(id) on delete set null default auth.uid(),
  created_at          timestamptz not null default now()
);
comment on table public.nexa_offer_versions is 'NEXA: preço mensal e franquias por versão. Só uma versão publicada por vez; franquia nula = ainda não definida (novas contratações ficam bloqueadas até o MASTER definir).';
create unique index if not exists nexa_offer_versions_one_published on public.nexa_offer_versions((true)) where status = 'published';
create index if not exists nexa_offer_versions_created_by_ix on public.nexa_offer_versions(created_by);

create table if not exists public.nexa_settings (
  id                    boolean primary key default true check (id),
  accepting_new         boolean not null default false,
  grace_days            int not null default 5 check (grace_days between 0 and 30),
  suspend_after_days    int not null default 10 check (suspend_after_days between 0 and 90),
  overage_policy        text not null default 'block' check (overage_policy in ('block', 'notify')),
  renewal_window_days   int not null default 7 check (renewal_window_days between 1 and 28),
  checkout_expiry_hours int not null default 72 check (checkout_expiry_hours between 1 and 720),
  updated_at            timestamptz not null default now(),
  updated_by            uuid references auth.users(id) on delete set null
);
comment on table public.nexa_settings is 'NEXA: regras globais (novas contratações, carência, suspensão, política de franquia, janela de renovação, validade da cobrança). Linha única.';
create index if not exists nexa_settings_updated_by_ix on public.nexa_settings(updated_by);
create trigger nexa_settings_touch before update on public.nexa_settings
  for each row execute function private.touch_updated_at();

insert into public.nexa_settings(id) values (true) on conflict (id) do nothing;
-- Preço inicial decidido pelo proprietário: R$ 99,90/mês. Franquias ficam para o MASTER definir antes de abrir vendas.
insert into public.nexa_offer_versions(version, price_monthly, notes, created_by)
select 1, 99.90, 'Preço inicial do ORDENA NEXA', null
 where not exists (select 1 from public.nexa_offer_versions);

-- 3. Assinatura do adicional (paralela ao plano principal) ------------------------------------------------
create table if not exists public.nexa_subscriptions (
  id                    uuid primary key default gen_random_uuid(),
  tenant_id             uuid not null references public.tenants(id) on delete cascade,
  offer_version_id      uuid not null references public.nexa_offer_versions(id),
  status                text not null default 'pending_payment' check (status in
                          ('pending_payment', 'active', 'payment_pending', 'past_due', 'cancel_scheduled', 'canceled', 'suspended')),
  contracted_price      numeric(10,2) not null check (contracted_price > 0),
  currency              text not null default 'BRL',
  current_period_start  timestamptz,
  current_period_end    timestamptz,
  grace_until           timestamptz,
  cancel_at_period_end  boolean not null default false,
  cancel_reason         text check (cancel_reason is null or char_length(cancel_reason) <= 200),
  canceled_at           timestamptz,
  suspended_at          timestamptz,
  suspended_reason      text check (suspended_reason is null or suspended_reason in ('non_payment', 'admin', 'payment_refunded')),
  last_payment_at       timestamptz,
  last_checkout_id      uuid,
  is_current            boolean not null default true,
  is_test               boolean not null default false,
  created_by            uuid references auth.users(id) on delete set null default auth.uid(),
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  unique (tenant_id, id),
  -- Sem pagamento confirmado não existe estado com acesso
  constraint nexa_subscriptions_paid_states check (
    status not in ('active', 'payment_pending', 'past_due', 'cancel_scheduled')
    or (last_payment_at is not null and current_period_end is not null and current_period_start is not null)),
  constraint nexa_subscriptions_cancel_flag check ((status = 'cancel_scheduled') = cancel_at_period_end
                                                   or status in ('canceled', 'suspended', 'pending_payment'))
);
comment on table public.nexa_subscriptions is 'NEXA: assinatura do adicional por loja, independente de subscriptions. Uma vigente por loja; histórico preservado.';
create unique index if not exists nexa_subscriptions_one_current on public.nexa_subscriptions(tenant_id) where is_current;
create index if not exists nexa_subscriptions_status_ix on public.nexa_subscriptions(status, current_period_end) where is_current;
create index if not exists nexa_subscriptions_version_ix on public.nexa_subscriptions(offer_version_id);
create index if not exists nexa_subscriptions_created_by_ix on public.nexa_subscriptions(created_by);
create trigger nexa_subscriptions_touch before update on public.nexa_subscriptions
  for each row execute function private.touch_updated_at();

create table if not exists public.nexa_checkouts (
  id                   uuid primary key default gen_random_uuid(),
  tenant_id            uuid not null references public.tenants(id) on delete cascade,
  subscription_id      uuid not null,
  offer_version_id     uuid not null references public.nexa_offer_versions(id),
  kind                 text not null check (kind in ('new', 'renewal', 'reactivation')),
  amount               numeric(10,2) not null check (amount > 0),
  currency             text not null default 'BRL',
  provider             text not null check (provider in ('mercadopago', 'simulator')),
  status               text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'cancelled', 'expired', 'refunded')),
  provider_ref         text,
  provider_payment_id  text unique,
  checkout_url         text,
  expires_at           timestamptz not null,
  approved_at          timestamptz,
  is_test              boolean not null default false,
  needs_review         boolean not null default false,
  raw                  jsonb not null default '{}'::jsonb,
  created_by           uuid references auth.users(id) on delete set null default auth.uid(),
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  foreign key (tenant_id, subscription_id) references public.nexa_subscriptions(tenant_id, id) on delete cascade
);
comment on table public.nexa_checkouts is 'NEXA: cobranças do adicional (Mercado Pago próprio do NEXA ou simulador em loja de teste). O valor vem do banco, nunca do navegador.';
create unique index if not exists nexa_checkouts_one_pending on public.nexa_checkouts(tenant_id) where status = 'pending';
create index if not exists nexa_checkouts_sub_ix on public.nexa_checkouts(tenant_id, subscription_id, created_at desc);
create index if not exists nexa_checkouts_version_ix on public.nexa_checkouts(offer_version_id);
create index if not exists nexa_checkouts_created_by_ix on public.nexa_checkouts(created_by);
create index if not exists nexa_checkouts_status_ix on public.nexa_checkouts(status, expires_at);
create trigger nexa_checkouts_touch before update on public.nexa_checkouts
  for each row execute function private.touch_updated_at();

-- 4. Configuração da loja, franquias e WhatsApp ------------------------------------------------------------
create table if not exists public.nexa_tenant_settings (
  tenant_id           uuid primary key references public.tenants(id) on delete cascade,
  assistant_name      text not null default 'Assistente' check (char_length(btrim(assistant_name)) between 2 and 40),
  tone                text not null default 'friendly' check (tone in ('friendly', 'formal', 'casual')),
  greeting            text check (greeting is null or char_length(greeting) <= 300),
  away_message        text check (away_message is null or char_length(away_message) <= 300),
  handoff_enabled     boolean not null default true,
  auto_reply_enabled  boolean not null default false,
  onboarding_done     boolean not null default false,
  updated_at          timestamptz not null default now(),
  updated_by          uuid references auth.users(id) on delete set null
);
comment on table public.nexa_tenant_settings is 'NEXA: configuração inicial do atendente da loja. Resposta automática só liga com assinatura com acesso e WhatsApp conectado.';
create index if not exists nexa_tenant_settings_updated_by_ix on public.nexa_tenant_settings(updated_by);
create trigger nexa_tenant_settings_touch before update on public.nexa_tenant_settings
  for each row execute function private.touch_updated_at();

create table if not exists public.nexa_usage_months (
  tenant_id            uuid not null references public.tenants(id) on delete cascade,
  month                date not null check (extract(day from month) = 1),
  conversations_used   int not null default 0 check (conversations_used >= 0),
  ai_replies_used      int not null default 0 check (ai_replies_used >= 0),
  conversation_quota   int,
  ai_reply_quota       int,
  updated_at           timestamptz not null default now(),
  primary key (tenant_id, month)
);
comment on table public.nexa_usage_months is 'NEXA: consumo mensal (mês no fuso da loja) com a franquia da versão contratada congelada no mês.';

create table if not exists public.nexa_whatsapp_accounts (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid references public.tenants(id) on delete cascade,
  connection_mode  text not null check (connection_mode in ('direct_cloud_api', 'embedded_signup', 'master_admin')),
  status           text not null default 'pending_setup' check (status in ('pending_setup', 'connecting', 'connected', 'disconnected', 'error')),
  display_phone    text check (display_phone is null or display_phone ~ '^\+?[0-9]{10,15}$'),
  phone_number_id  text check (phone_number_id is null or phone_number_id ~ '^[0-9]{5,30}$'),
  waba_id          text check (waba_id is null or waba_id ~ '^[0-9]{5,30}$'),
  token_secret_id  uuid,
  verified_at      timestamptz,
  last_error       text check (last_error is null or char_length(last_error) <= 300),
  created_by       uuid references auth.users(id) on delete set null default auth.uid(),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  check ((connection_mode = 'master_admin') = (tenant_id is null))
);
comment on table public.nexa_whatsapp_accounts is 'NEXA: número de WhatsApp de cada loja (ou o administrativo do MASTER). Sem token: token_secret_id aponta para o Vault e não é legível pelo cliente.';
create unique index if not exists nexa_whatsapp_accounts_tenant on public.nexa_whatsapp_accounts(tenant_id) where tenant_id is not null;
create unique index if not exists nexa_whatsapp_accounts_master on public.nexa_whatsapp_accounts((true)) where connection_mode = 'master_admin';
create index if not exists nexa_whatsapp_accounts_created_by_ix on public.nexa_whatsapp_accounts(created_by);
create trigger nexa_whatsapp_accounts_touch before update on public.nexa_whatsapp_accounts
  for each row execute function private.touch_updated_at();

-- 5. Auditoria e fila de eventos ------------------------------------------------------------------------
create table if not exists public.nexa_audit_log (
  id             bigint generated always as identity primary key,
  tenant_id      uuid,
  actor_user_id  uuid,
  action         text not null check (char_length(action) <= 60),
  entity         text not null check (char_length(entity) <= 60),
  entity_id      text,
  details        jsonb not null default '{}'::jsonb,
  created_at     timestamptz not null default now()
);
comment on table public.nexa_audit_log is 'NEXA: trilha de auditoria das ações comerciais e administrativas. Sem senhas, tokens ou dados pessoais.';
create index if not exists nexa_audit_log_tenant_ix on public.nexa_audit_log(tenant_id, created_at desc);
create index if not exists nexa_audit_log_created_ix on public.nexa_audit_log(created_at desc);

create table if not exists public.nexa_event_queue (
  id               bigint generated always as identity primary key,
  tenant_id        uuid references public.tenants(id) on delete cascade,
  kind             text not null check (kind ~ '^[a-z_]+(\.[a-z_]+)+$'),
  idempotency_key  text not null unique check (char_length(idempotency_key) between 8 and 200),
  payload          jsonb not null default '{}'::jsonb,
  status           text not null default 'pending' check (status in ('pending', 'processing', 'done', 'failed', 'dead')),
  attempts         int not null default 0 check (attempts >= 0),
  max_attempts     int not null default 5 check (max_attempts between 1 and 20),
  available_at     timestamptz not null default now(),
  locked_at        timestamptz,
  locked_by        text,
  last_error       text,
  created_at       timestamptz not null default now(),
  processed_at     timestamptz
);
comment on table public.nexa_event_queue is 'NEXA: fila de eventos em tabela (idempotency_key única; consumo com for update skip locked; reprocessamento com espera crescente; dead após max_attempts).';
create index if not exists nexa_event_queue_ready_ix on public.nexa_event_queue(available_at, id) where status in ('pending', 'failed');
create index if not exists nexa_event_queue_tenant_ix on public.nexa_event_queue(tenant_id, created_at desc);

-- 6. Permissões do módulo nexa (sem recurso de plano; nenhuma concessão automática) -------------------------
insert into public.permissions(key, module, action, feature_key, description, sort_order) values
  ('nexa.view',    'nexa', 'view',   null, 'Ver o ORDENA NEXA (status, consumo e configuração)', 130),
  ('nexa.manage',  'nexa', 'manage', null, 'Configurar o atendente e o WhatsApp do ORDENA NEXA', 131),
  ('nexa.contract', 'nexa', 'manage', null, 'Contratar, pagar e cancelar o ORDENA NEXA', 132)
on conflict (key) do nothing;

-- Garçom, Cozinha e Entregador nunca: mesmo com a permissão marcada num cargo desses
create or replace function private.nexa_can(p_tenant uuid, p_permission text)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.has_permission(p_tenant, p_permission)
     and not exists (select 1 from public.tenant_users tu join public.roles r on r.id = tu.role_id
                      where tu.tenant_id = p_tenant and tu.user_id = auth.uid() and tu.status = 'active'
                        and r.base_role in ('waiter', 'kitchen', 'courier'));
$$;

create or replace function private.require_nexa(p_tenant uuid, p_permission text)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.nexa_can(p_tenant, p_permission) then
    raise exception using errcode = '42501', message = 'Você não tem permissão para esta ação do ORDENA NEXA.',
      detail = jsonb_build_object('code', 'permission_denied', 'permission', p_permission)::text;
  end if;
end $$;

-- 7. RLS: leitura por loja com permissão (ou gestão NEXA); escrita só pelas funções -------------------------
alter table public.nexa_master_admins enable row level security;
alter table public.nexa_offer_versions enable row level security;
alter table public.nexa_settings enable row level security;
alter table public.nexa_subscriptions enable row level security;
alter table public.nexa_checkouts enable row level security;
alter table public.nexa_tenant_settings enable row level security;
alter table public.nexa_usage_months enable row level security;
alter table public.nexa_whatsapp_accounts enable row level security;
alter table public.nexa_audit_log enable row level security;
alter table public.nexa_event_queue enable row level security;

create policy nexa_master_admins_select on public.nexa_master_admins for select to authenticated
  using (user_id = auth.uid() or private.is_nexa_admin());
create policy nexa_offer_versions_select on public.nexa_offer_versions for select to authenticated
  using (status = 'published' or private.is_nexa_viewer());
create policy nexa_settings_select on public.nexa_settings for select to authenticated using (true);
create policy nexa_subscriptions_select on public.nexa_subscriptions for select to authenticated
  using (private.nexa_can(tenant_id, 'nexa.view') or private.is_nexa_viewer());
create policy nexa_checkouts_select on public.nexa_checkouts for select to authenticated
  using (private.nexa_can(tenant_id, 'nexa.contract') or private.is_nexa_viewer());
create policy nexa_tenant_settings_select on public.nexa_tenant_settings for select to authenticated
  using (private.nexa_can(tenant_id, 'nexa.view') or private.is_nexa_viewer());
create policy nexa_usage_months_select on public.nexa_usage_months for select to authenticated
  using (private.nexa_can(tenant_id, 'nexa.view') or private.is_nexa_viewer());
create policy nexa_whatsapp_accounts_select on public.nexa_whatsapp_accounts for select to authenticated
  using ((tenant_id is not null and private.nexa_can(tenant_id, 'nexa.view')) or private.is_nexa_viewer());
create policy nexa_audit_log_select on public.nexa_audit_log for select to authenticated
  using (private.is_nexa_viewer());
-- nexa_event_queue: sem política para o cliente (só service_role)

revoke all on public.nexa_master_admins, public.nexa_offer_versions, public.nexa_settings, public.nexa_subscriptions,
  public.nexa_checkouts, public.nexa_tenant_settings, public.nexa_usage_months, public.nexa_whatsapp_accounts,
  public.nexa_audit_log, public.nexa_event_queue from public, anon, authenticated;
grant select on public.nexa_master_admins, public.nexa_offer_versions, public.nexa_settings, public.nexa_subscriptions,
  public.nexa_checkouts, public.nexa_tenant_settings, public.nexa_usage_months, public.nexa_audit_log to authenticated;
-- WhatsApp: todas as colunas menos a referência do segredo
grant select (id, tenant_id, connection_mode, status, display_phone, phone_number_id, waba_id, verified_at, last_error,
              created_at, updated_at) on public.nexa_whatsapp_accounts to authenticated;
grant all on public.nexa_master_admins, public.nexa_offer_versions, public.nexa_settings, public.nexa_subscriptions,
  public.nexa_checkouts, public.nexa_tenant_settings, public.nexa_usage_months, public.nexa_whatsapp_accounts,
  public.nexa_audit_log, public.nexa_event_queue to service_role;

-- 8. Núcleo: auditoria, fila, estado e acesso ---------------------------------------------------------------
create or replace function private.nexa_audit(p_tenant uuid, p_action text, p_entity text, p_entity_id text, p_details jsonb default '{}'::jsonb)
returns void language sql security definer set search_path = '' as $$
  insert into public.nexa_audit_log(tenant_id, actor_user_id, action, entity, entity_id, details)
  values (p_tenant, auth.uid(), p_action, p_entity, p_entity_id, coalesce(p_details, '{}'::jsonb));
$$;

-- Enfileira uma vez por chave: chamar de novo com a mesma chave devolve o mesmo evento
create or replace function private.nexa_enqueue(p_tenant uuid, p_kind text, p_key text, p_payload jsonb default '{}'::jsonb)
returns bigint language plpgsql security definer set search_path = '' as $$
declare v_id bigint;
begin
  insert into public.nexa_event_queue(tenant_id, kind, idempotency_key, payload)
  values (p_tenant, p_kind, p_key, coalesce(p_payload, '{}'::jsonb))
  on conflict (idempotency_key) do nothing
  returning id into v_id;
  if v_id is null then select id into v_id from public.nexa_event_queue where idempotency_key = p_key; end if;
  return v_id;
end $$;

-- Estado efetivo (vale mesmo entre duas execuções da rotina: o tempo manda)
create or replace function private.nexa_state(s public.nexa_subscriptions)
returns text language sql stable security definer set search_path = '' as $$
  select case
    when s.id is null then 'not_contracted'
    when s.status in ('pending_payment', 'canceled', 'suspended') then s.status
    when s.status = 'cancel_scheduled' then case when now() < s.current_period_end then 'cancel_scheduled' else 'canceled' end
    when now() < s.current_period_end then 'active'
    when now() < coalesce(s.grace_until, s.current_period_end + make_interval(days => st.grace_days)) then 'payment_pending'
    when now() < coalesce(s.grace_until, s.current_period_end + make_interval(days => st.grace_days))
                 + make_interval(days => st.suspend_after_days) then 'past_due'
    else 'suspended' end
  from public.nexa_settings st where st.id;
$$;

create or replace function private.nexa_current(p_tenant uuid)
returns public.nexa_subscriptions language sql stable security definer set search_path = '' as $$
  select * from public.nexa_subscriptions where tenant_id = p_tenant and is_current;
$$;

-- Acesso pago: SÓ com pagamento confirmado, período/carência válidos e loja ativa
create or replace function private.nexa_has_access(p_tenant uuid)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare v_s public.nexa_subscriptions;
begin
  v_s := private.nexa_current(p_tenant);
  if v_s.id is null or v_s.last_payment_at is null or v_s.current_period_end is null then return false; end if;
  if (select status from public.tenants where id = p_tenant) is distinct from 'active' then return false; end if;
  return private.nexa_state(v_s) in ('active', 'cancel_scheduled', 'payment_pending');
end $$;

create or replace function private.nexa_published_offer()
returns public.nexa_offer_versions language sql stable security definer set search_path = '' as $$
  select * from public.nexa_offer_versions where status = 'published';
$$;

-- Consumo do mês (fuso da loja) com franquia congelada da versão contratada
create or replace function private.nexa_usage_row(p_tenant uuid)
returns public.nexa_usage_months language plpgsql security definer set search_path = '' as $$
declare v_month date := date_trunc('month', private.tenant_today(p_tenant))::date; v_row public.nexa_usage_months; v_o public.nexa_offer_versions;
begin
  select * into v_row from public.nexa_usage_months where tenant_id = p_tenant and month = v_month;
  if v_row.tenant_id is null then
    select o.* into v_o from public.nexa_subscriptions s join public.nexa_offer_versions o on o.id = s.offer_version_id
     where s.tenant_id = p_tenant and s.is_current;
    insert into public.nexa_usage_months(tenant_id, month, conversation_quota, ai_reply_quota)
    values (p_tenant, v_month, v_o.conversation_quota, v_o.ai_reply_quota)
    on conflict do nothing;
    select * into v_row from public.nexa_usage_months where tenant_id = p_tenant and month = v_month;
  end if;
  return v_row;
end $$;

-- 9. Pagamento: único caminho que libera acesso ---------------------------------------------------------------
create or replace function private.nexa_apply_payment(p_checkout uuid, p_provider_payment_id text, p_amount numeric, p_raw jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_c public.nexa_checkouts; v_s public.nexa_subscriptions; v_state text; v_start timestamptz; v_end timestamptz; v_late text;
begin
  select * into v_c from public.nexa_checkouts where id = p_checkout for update;
  if v_c.id is null then raise exception 'Cobrança do NEXA não encontrada' using errcode = 'PT404'; end if;

  if v_c.status = 'approved' then
    if p_provider_payment_id is not null and v_c.provider_payment_id is distinct from p_provider_payment_id then
      update public.nexa_checkouts set needs_review = true where id = v_c.id;
      perform private.nexa_audit(v_c.tenant_id, 'payment_needs_review', 'nexa_checkout', v_c.id::text,
        jsonb_build_object('reason', 'duplicate_payment', 'amount', p_amount));
      return jsonb_build_object('status', 'already_applied', 'checkout_id', v_c.id, 'needs_review', true);
    end if;
    return jsonb_build_object('status', 'already_applied', 'checkout_id', v_c.id);
  end if;
  if p_amount is null or p_amount + 0.009 < v_c.amount then
    raise exception 'Valor pago (%) inferior ao devido (%)', p_amount, v_c.amount using errcode = '22023';
  end if;
  if v_c.status = 'refunded' then raise exception 'Cobrança estornada' using errcode = '22023'; end if;

  select * into v_s from public.nexa_subscriptions where id = v_c.subscription_id for update;
  if v_c.status <> 'pending' then
    -- Pagamento que chegou depois de a cobrança expirar/ser cancelada: aceito só se nada mais novo foi pago
    if p_provider_payment_id is null
       or exists (select 1 from public.nexa_checkouts o where o.subscription_id = v_c.subscription_id and o.id <> v_c.id
                    and o.status = 'approved' and o.approved_at > v_c.created_at) then
      update public.nexa_checkouts set needs_review = true, provider_payment_id = coalesce(provider_payment_id, p_provider_payment_id)
       where id = v_c.id;
      perform private.nexa_audit(v_c.tenant_id, 'payment_needs_review', 'nexa_checkout', v_c.id::text,
        jsonb_build_object('reason', 'superseded', 'checkout_status', v_c.status, 'amount', p_amount));
      return jsonb_build_object('status', 'needs_review', 'checkout_id', v_c.id, 'reason', 'superseded');
    end if;
    v_late := v_c.status;
  end if;

  update public.nexa_checkouts
     set status = 'approved', approved_at = now(), provider_payment_id = coalesce(p_provider_payment_id, provider_payment_id),
         raw = coalesce(p_raw, '{}'::jsonb) || case when v_late is null then '{}'::jsonb else jsonb_build_object('accepted_after', v_late) end
   where id = v_c.id;

  -- Assinatura substituída, cancelada antes do pagamento ou suspensa pelo MASTER: pagamento registrado para revisão,
  -- sem liberar acesso
  if v_s.id is null or not v_s.is_current or v_s.status = 'canceled' or (v_s.status = 'suspended' and v_s.suspended_reason = 'admin') then
    update public.nexa_checkouts set needs_review = true where id = v_c.id;
    perform private.nexa_audit(v_c.tenant_id, 'payment_needs_review', 'nexa_checkout', v_c.id::text,
      jsonb_build_object('reason', case when v_s.status = 'suspended' then 'suspended_by_admin' else 'subscription_not_current' end, 'amount', p_amount));
    return jsonb_build_object('status', 'needs_review', 'checkout_id', v_c.id,
      'reason', case when v_s.status = 'suspended' then 'suspended_by_admin' else 'subscription_not_current' end);
  end if;

  -- Uma cobrança paga encerra as outras pendentes da mesma assinatura (evita pagar duas vezes o mesmo período)
  update public.nexa_checkouts set status = 'cancelled' where subscription_id = v_s.id and status = 'pending' and id <> v_c.id;
  v_state := private.nexa_state(v_s);
  if v_state in ('active', 'cancel_scheduled', 'payment_pending') and v_s.current_period_end is not null then
    v_start := coalesce(v_s.current_period_start, now());
    v_end := v_s.current_period_end + interval '1 month';   -- renovação: continua de onde parou
    if v_end <= now() then v_start := now(); v_end := now() + interval '1 month'; end if;
  else
    v_start := now();
    v_end := now() + interval '1 month';
  end if;
  update public.nexa_subscriptions
     set status = 'active', current_period_start = v_start, current_period_end = v_end, grace_until = null,
         suspended_at = null, suspended_reason = null, cancel_at_period_end = false, cancel_reason = null, canceled_at = null,
         offer_version_id = v_c.offer_version_id, contracted_price = v_c.amount, last_payment_at = now(), last_checkout_id = v_c.id
   where id = v_s.id;
  perform private.nexa_audit(v_c.tenant_id, 'payment_approved', 'nexa_subscription', v_s.id::text,
    jsonb_build_object('checkout_id', v_c.id, 'kind', v_c.kind, 'amount', v_c.amount, 'from', v_state, 'period_end', v_end,
                       'accepted_after', v_late));
  perform private.nexa_enqueue(v_c.tenant_id, 'subscription.payment_approved', 'nexa:checkout:' || v_c.id || ':approved',
    jsonb_build_object('subscription_id', v_s.id, 'checkout_id', v_c.id, 'kind', v_c.kind, 'period_end', v_end));
  return jsonb_build_object('status', case when v_s.last_payment_at is not null then 'renewed' else 'activated' end,
                            'subscription_id', v_s.id, 'period_end', v_end, 'accepted_after', v_late);
end $$;

create or replace function private.nexa_apply_failed(p_checkout uuid, p_status text, p_raw jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_c public.nexa_checkouts; v_s public.nexa_subscriptions;
begin
  if p_status not in ('rejected', 'cancelled', 'refunded') then raise exception 'Status inválido' using errcode = '22023'; end if;
  select * into v_c from public.nexa_checkouts where id = p_checkout for update;
  if v_c.id is null then raise exception 'Cobrança do NEXA não encontrada' using errcode = 'PT404'; end if;
  if p_status = 'refunded' then
    if v_c.status <> 'approved' then return jsonb_build_object('status', 'ignored', 'checkout_status', v_c.status); end if;
    update public.nexa_checkouts set status = 'refunded', raw = raw || coalesce(p_raw, '{}'::jsonb) where id = v_c.id;
    -- Estorno do pagamento que sustenta o acesso atual: suspende (sem apagar nada) até novo pagamento
    select * into v_s from public.nexa_subscriptions where id = v_c.subscription_id for update;
    if v_s.is_current and v_s.last_checkout_id = v_c.id and v_s.status not in ('canceled', 'suspended') then
      update public.nexa_subscriptions set status = 'suspended', suspended_at = now(), suspended_reason = 'payment_refunded',
             cancel_at_period_end = false where id = v_s.id;
    end if;
    perform private.nexa_audit(v_c.tenant_id, 'payment_refunded', 'nexa_checkout', v_c.id::text, jsonb_build_object('amount', v_c.amount));
    perform private.nexa_enqueue(v_c.tenant_id, 'subscription.payment_refunded', 'nexa:checkout:' || v_c.id || ':refunded',
      jsonb_build_object('checkout_id', v_c.id));
    return jsonb_build_object('status', 'refunded');
  end if;
  if v_c.status <> 'pending' then return jsonb_build_object('status', 'ignored', 'checkout_status', v_c.status); end if;
  update public.nexa_checkouts set status = p_status, raw = raw || coalesce(p_raw, '{}'::jsonb) where id = v_c.id;
  perform private.nexa_audit(v_c.tenant_id, 'payment_' || p_status, 'nexa_checkout', v_c.id::text, jsonb_build_object('amount', v_c.amount));
  return jsonb_build_object('status', p_status);
end $$;

-- Rotina (pg_cron): vencimentos, carência, inadimplência, suspensão e cancelamentos agendados
create or replace function private.nexa_process_subscriptions()
returns int language plpgsql security definer set search_path = '' as $$
declare v_s public.nexa_subscriptions; v_state text; v_n int := 0; v_grace int;
begin
  select grace_days into v_grace from public.nexa_settings where id;
  update public.nexa_checkouts set status = 'expired' where status = 'pending' and expires_at <= now();
  for v_s in select * from public.nexa_subscriptions
              where is_current and status in ('active', 'payment_pending', 'past_due', 'cancel_scheduled', 'pending_payment')
              for update skip locked loop
    if v_s.status = 'pending_payment' then
      -- Contratação abandonada: sem cobrança pendente há mais de 7 dias
      if v_s.created_at < now() - interval '7 days'
         and not exists (select 1 from public.nexa_checkouts c where c.subscription_id = v_s.id and c.status = 'pending') then
        update public.nexa_subscriptions set status = 'canceled', canceled_at = now(), cancel_reason = 'payment_not_completed' where id = v_s.id;
        perform private.nexa_audit(v_s.tenant_id, 'status_changed', 'nexa_subscription', v_s.id::text,
          jsonb_build_object('from', 'pending_payment', 'to', 'canceled', 'reason', 'payment_not_completed'));
        v_n := v_n + 1;
      end if;
      continue;
    end if;
    v_state := private.nexa_state(v_s);
    if v_state = v_s.status then continue; end if;
    update public.nexa_subscriptions
       set status = v_state,
           grace_until = case when v_state in ('payment_pending', 'past_due', 'suspended')
                              then coalesce(grace_until, current_period_end + make_interval(days => v_grace)) else grace_until end,
           canceled_at = case when v_state = 'canceled' then now() else canceled_at end,
           cancel_at_period_end = case when v_state = 'canceled' then false else cancel_at_period_end end,
           suspended_at = case when v_state = 'suspended' then now() else suspended_at end,
           suspended_reason = case when v_state = 'suspended' then 'non_payment' else suspended_reason end
     where id = v_s.id;
    perform private.nexa_audit(v_s.tenant_id, 'status_changed', 'nexa_subscription', v_s.id::text,
      jsonb_build_object('from', v_s.status, 'to', v_state, 'by', 'routine'));
    perform private.nexa_enqueue(v_s.tenant_id, 'subscription.status_changed',
      'nexa:sub:' || v_s.id || ':' || v_state || ':' || coalesce(extract(epoch from v_s.current_period_end)::bigint::text, '0'),
      jsonb_build_object('subscription_id', v_s.id, 'from', v_s.status, 'to', v_state));
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

-- 10. Funções da loja --------------------------------------------------------------------------------------
create or replace function public.nexa_overview(p_tenant uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_s public.nexa_subscriptions; v_o public.nexa_offer_versions; v_st public.nexa_settings; v_month date;
        v_billing boolean; v_state text; v_wa public.nexa_whatsapp_accounts; v_ts public.nexa_tenant_settings;
begin
  perform private.require_nexa(p_tenant, 'nexa.view');
  v_s := private.nexa_current(p_tenant);
  v_o := private.nexa_published_offer();
  select * into v_st from public.nexa_settings where id;
  v_state := private.nexa_state(v_s);
  v_billing := private.nexa_can(p_tenant, 'nexa.contract');
  v_month := date_trunc('month', private.tenant_today(p_tenant))::date;
  select * into v_wa from public.nexa_whatsapp_accounts where tenant_id = p_tenant;
  select * into v_ts from public.nexa_tenant_settings where tenant_id = p_tenant;
  return jsonb_build_object(
    'state', v_state,
    'has_access', private.nexa_has_access(p_tenant),
    'can_contract', v_billing,
    'can_manage', private.nexa_can(p_tenant, 'nexa.manage'),
    'offer', case when v_o.id is null then null else jsonb_build_object(
      'version_id', v_o.id, 'version', v_o.version, 'price_monthly', v_o.price_monthly, 'currency', v_o.currency,
      'conversation_quota', v_o.conversation_quota, 'ai_reply_quota', v_o.ai_reply_quota) end,
    'accepting_new', v_st.accepting_new and v_o.id is not null and v_o.conversation_quota is not null and v_o.ai_reply_quota is not null,
    'rules', jsonb_build_object('grace_days', v_st.grace_days, 'suspend_after_days', v_st.suspend_after_days,
                                'renewal_window_days', v_st.renewal_window_days, 'overage_policy', v_st.overage_policy),
    'subscription', case when v_s.id is null then null else jsonb_build_object(
      'id', v_s.id, 'status', v_s.status, 'contracted_price', v_s.contracted_price,
      'current_period_start', v_s.current_period_start, 'current_period_end', v_s.current_period_end,
      'grace_until', coalesce(v_s.grace_until, case when v_s.current_period_end is not null
                              then v_s.current_period_end + make_interval(days => v_st.grace_days) end),
      'cancel_at_period_end', v_s.cancel_at_period_end, 'canceled_at', v_s.canceled_at,
      'suspended_reason', v_s.suspended_reason, 'last_payment_at', v_s.last_payment_at,
      'version', (select version from public.nexa_offer_versions where id = v_s.offer_version_id)) end,
    'pending_checkout', case when v_billing then (
      select jsonb_build_object('id', c.id, 'kind', c.kind, 'amount', c.amount, 'provider', c.provider,
                                'checkout_url', c.checkout_url, 'expires_at', c.expires_at, 'created_at', c.created_at)
        from public.nexa_checkouts c where c.tenant_id = p_tenant and c.status = 'pending' and c.expires_at > now()) end,
    'usage', (select jsonb_build_object('month', v_month, 'conversations_used', coalesce(u.conversations_used, 0),
                                        'ai_replies_used', coalesce(u.ai_replies_used, 0),
                                        'conversation_quota', coalesce(u.conversation_quota, o2.conversation_quota),
                                        'ai_reply_quota', coalesce(u.ai_reply_quota, o2.ai_reply_quota))
                from (select 1) x
                left join public.nexa_usage_months u on u.tenant_id = p_tenant and u.month = v_month
                left join public.nexa_offer_versions o2 on o2.id = v_s.offer_version_id),
    'whatsapp', case when v_wa.id is null then null else jsonb_build_object(
      'connection_mode', v_wa.connection_mode, 'status', v_wa.status, 'display_phone', v_wa.display_phone,
      'verified_at', v_wa.verified_at, 'last_error', v_wa.last_error) end,
    'settings', case when v_ts.tenant_id is null then null else jsonb_build_object(
      'assistant_name', v_ts.assistant_name, 'tone', v_ts.tone, 'greeting', v_ts.greeting, 'away_message', v_ts.away_message,
      'handoff_enabled', v_ts.handoff_enabled, 'auto_reply_enabled', v_ts.auto_reply_enabled,
      'onboarding_done', v_ts.onboarding_done) end);
end $$;

-- Contratar / pagar: cria (ou reaproveita) UMA cobrança pendente. Não libera nada.
create or replace function public.nexa_request_checkout(p_tenant uuid, p_expected_amount numeric default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_t public.tenants; v_s public.nexa_subscriptions; v_o public.nexa_offer_versions; v_st public.nexa_settings;
        v_state text; v_kind text; v_c public.nexa_checkouts; v_id uuid;
begin
  perform private.require_nexa(p_tenant, 'nexa.contract');
  select * into v_t from public.tenants where id = p_tenant;
  if v_t.status <> 'active' then raise exception 'Estabelecimento inativo' using errcode = '42501'; end if;
  select * into v_st from public.nexa_settings where id;
  v_o := private.nexa_published_offer();
  if v_o.id is null then raise exception 'ORDENA NEXA indisponível no momento' using errcode = 'PT409'; end if;
  perform pg_advisory_xact_lock(hashtextextended('nexa_checkout:' || p_tenant::text, 0));
  select * into v_s from public.nexa_subscriptions where tenant_id = p_tenant and is_current for update;
  v_state := private.nexa_state(v_s);

  if v_state in ('not_contracted', 'canceled') then
    if not (v_st.accepting_new and v_o.conversation_quota is not null and v_o.ai_reply_quota is not null) then
      raise exception 'Novas contratações do ORDENA NEXA estão pausadas' using errcode = 'PT409';
    end if;
    v_kind := case when v_s.id is null then 'new' else 'reactivation' end;
  elsif v_state = 'pending_payment' then
    v_kind := case when exists (select 1 from public.nexa_subscriptions where tenant_id = p_tenant and not is_current) then 'reactivation' else 'new' end;
  elsif v_state = 'active' then
    if v_s.current_period_end - now() > make_interval(days => v_st.renewal_window_days) then
      raise exception 'O ORDENA NEXA já está ativo. A renovação abre % dias antes do vencimento.', v_st.renewal_window_days using errcode = 'PT409';
    end if;
    v_kind := 'renewal';
  elsif v_state = 'cancel_scheduled' then
    raise exception 'O cancelamento está agendado. Desfaça o cancelamento para continuar.' using errcode = 'PT409';
  elsif v_state = 'suspended' and v_s.suspended_reason = 'admin' then
    raise exception 'Assinatura do NEXA suspensa pela administração. Fale com o suporte.' using errcode = '42501';
  else
    v_kind := 'renewal';   -- payment_pending, past_due, suspended por falta de pagamento ou estorno
  end if;

  if p_expected_amount is not null and abs(p_expected_amount - v_o.price_monthly) > 0.009 then
    raise exception using errcode = 'PT409', message = 'O preço do ORDENA NEXA mudou. Confira o novo valor.',
      detail = jsonb_build_object('code', 'price_changed', 'price', v_o.price_monthly)::text;
  end if;

  -- Nova assinatura (primeira ou depois de cancelada): a anterior fica no histórico
  if v_state in ('not_contracted', 'canceled') then
    if v_s.id is not null then
      update public.nexa_subscriptions
         set is_current = false, status = 'canceled', canceled_at = coalesce(canceled_at, now()), cancel_at_period_end = false
       where id = v_s.id;
    end if;
    insert into public.nexa_subscriptions(tenant_id, offer_version_id, status, contracted_price, currency, is_test)
    values (p_tenant, v_o.id, 'pending_payment', v_o.price_monthly, v_o.currency, v_t.is_test)
    returning * into v_s;
  elsif v_s.status = 'pending_payment' then
    update public.nexa_subscriptions set offer_version_id = v_o.id, contracted_price = v_o.price_monthly where id = v_s.id;
  end if;

  -- Reaproveita a cobrança pendente se ainda vale e tem o mesmo valor
  select * into v_c from public.nexa_checkouts where tenant_id = p_tenant and status = 'pending' for update;
  if v_c.id is not null and v_c.expires_at > now() and v_c.amount = v_o.price_monthly and v_c.subscription_id = v_s.id and v_c.kind = v_kind then
    return jsonb_build_object('checkout_id', v_c.id, 'amount', v_c.amount, 'provider', v_c.provider, 'kind', v_c.kind,
                              'checkout_url', v_c.checkout_url, 'reused', true);
  end if;
  if v_c.id is not null then
    update public.nexa_checkouts set status = case when v_c.expires_at <= now() then 'expired' else 'cancelled' end where id = v_c.id;
  end if;
  insert into public.nexa_checkouts(tenant_id, subscription_id, offer_version_id, kind, amount, currency, provider, expires_at, is_test)
  values (p_tenant, v_s.id, v_o.id, v_kind, v_o.price_monthly, v_o.currency,
          case when v_t.is_test then 'simulator' else 'mercadopago' end,
          now() + make_interval(hours => v_st.checkout_expiry_hours), v_t.is_test)
  returning id into v_id;
  perform private.nexa_audit(p_tenant, 'checkout_created', 'nexa_checkout', v_id::text,
    jsonb_build_object('kind', v_kind, 'amount', v_o.price_monthly, 'version', v_o.version, 'state', v_state));
  return jsonb_build_object('checkout_id', v_id, 'amount', v_o.price_monthly, 'provider',
                            case when v_t.is_test then 'simulator' else 'mercadopago' end, 'kind', v_kind, 'reused', false);
end $$;

-- Cancelar: com acesso pago, só no fim do período (nada é apagado); sem pagamento, encerra a contratação pendente
create or replace function public.nexa_cancel(p_tenant uuid, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_s public.nexa_subscriptions; v_state text;
begin
  perform private.require_nexa(p_tenant, 'nexa.contract');
  if p_reason is not null and char_length(p_reason) > 200 then raise exception 'Motivo muito longo' using errcode = '22023'; end if;
  select * into v_s from public.nexa_subscriptions where tenant_id = p_tenant and is_current for update;
  v_state := private.nexa_state(v_s);
  if v_state = 'pending_payment' then
    update public.nexa_checkouts set status = 'cancelled' where subscription_id = v_s.id and status = 'pending';
    update public.nexa_subscriptions set status = 'canceled', canceled_at = now(), cancel_reason = coalesce(p_reason, 'not_paid') where id = v_s.id;
    perform private.nexa_audit(p_tenant, 'canceled', 'nexa_subscription', v_s.id::text, jsonb_build_object('from', v_state));
    return jsonb_build_object('status', 'canceled');
  elsif v_state = 'active' then
    update public.nexa_checkouts set status = 'cancelled' where subscription_id = v_s.id and status = 'pending';
    update public.nexa_subscriptions set status = 'cancel_scheduled', cancel_at_period_end = true, cancel_reason = p_reason where id = v_s.id;
    perform private.nexa_audit(p_tenant, 'cancel_scheduled', 'nexa_subscription', v_s.id::text,
      jsonb_build_object('period_end', v_s.current_period_end));
    perform private.nexa_enqueue(p_tenant, 'subscription.cancel_scheduled',
      'nexa:sub:' || v_s.id || ':cancel_scheduled:' || extract(epoch from now())::bigint, jsonb_build_object('subscription_id', v_s.id));
    return jsonb_build_object('status', 'cancel_scheduled', 'access_until', v_s.current_period_end);
  elsif v_state = 'cancel_scheduled' then
    return jsonb_build_object('status', 'cancel_scheduled', 'access_until', v_s.current_period_end);
  elsif v_state in ('payment_pending', 'past_due', 'suspended') then
    -- Sem renovação paga: encerra agora (o período pago já terminou); nada é apagado
    update public.nexa_checkouts set status = 'cancelled' where subscription_id = v_s.id and status = 'pending';
    update public.nexa_subscriptions set status = 'canceled', canceled_at = now(), cancel_at_period_end = false, cancel_reason = p_reason
     where id = v_s.id;
    perform private.nexa_audit(p_tenant, 'canceled', 'nexa_subscription', v_s.id::text, jsonb_build_object('from', v_state));
    return jsonb_build_object('status', 'canceled');
  end if;
  raise exception 'Não há assinatura do ORDENA NEXA para cancelar' using errcode = 'PT409';
end $$;

create or replace function public.nexa_undo_cancel(p_tenant uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_s public.nexa_subscriptions;
begin
  perform private.require_nexa(p_tenant, 'nexa.contract');
  select * into v_s from public.nexa_subscriptions where tenant_id = p_tenant and is_current for update;
  if private.nexa_state(v_s) <> 'cancel_scheduled' then
    raise exception 'Não há cancelamento agendado' using errcode = 'PT409';
  end if;
  update public.nexa_subscriptions set status = 'active', cancel_at_period_end = false, cancel_reason = null where id = v_s.id;
  perform private.nexa_audit(p_tenant, 'cancel_undone', 'nexa_subscription', v_s.id::text, '{}'::jsonb);
  return jsonb_build_object('status', 'active');
end $$;

-- Configuração inicial do atendente (pode ser preparada antes de contratar; resposta automática exige acesso
-- pago e WhatsApp conectado)
create or replace function public.nexa_save_settings(p_tenant uuid, p_settings jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_auto boolean := coalesce((p_settings->>'auto_reply_enabled')::boolean, false);
begin
  perform private.require_nexa(p_tenant, 'nexa.manage');
  if jsonb_typeof(p_settings) <> 'object' then raise exception 'Configuração inválida' using errcode = '22023'; end if;
  if coalesce(p_settings->>'tone', 'friendly') not in ('friendly', 'formal', 'casual') then
    raise exception 'Tom inválido' using errcode = '22023';
  end if;
  if char_length(btrim(coalesce(p_settings->>'assistant_name', 'Assistente'))) not between 2 and 40 then
    raise exception 'O nome do atendente deve ter de 2 a 40 caracteres' using errcode = '22023';
  end if;
  if char_length(coalesce(p_settings->>'greeting', '')) > 300 or char_length(coalesce(p_settings->>'away_message', '')) > 300 then
    raise exception 'Mensagem muito longa (máximo 300 caracteres)' using errcode = '22023';
  end if;
  if v_auto and not (private.nexa_has_access(p_tenant)
                     and exists (select 1 from public.nexa_whatsapp_accounts where tenant_id = p_tenant and status = 'connected')) then
    raise exception 'A resposta automática exige o NEXA ativo e o WhatsApp conectado' using errcode = 'PT409';
  end if;
  insert into public.nexa_tenant_settings as s(tenant_id, assistant_name, tone, greeting, away_message, handoff_enabled,
                                               auto_reply_enabled, onboarding_done, updated_by)
  values (p_tenant, btrim(coalesce(p_settings->>'assistant_name', 'Assistente')), coalesce(p_settings->>'tone', 'friendly'),
          nullif(btrim(coalesce(p_settings->>'greeting', '')), ''), nullif(btrim(coalesce(p_settings->>'away_message', '')), ''),
          coalesce((p_settings->>'handoff_enabled')::boolean, true), v_auto, true, auth.uid())
  on conflict (tenant_id) do update
    set assistant_name = excluded.assistant_name, tone = excluded.tone, greeting = excluded.greeting,
        away_message = excluded.away_message, handoff_enabled = excluded.handoff_enabled,
        auto_reply_enabled = excluded.auto_reply_enabled, onboarding_done = true, updated_by = auth.uid();
  perform private.nexa_audit(p_tenant, 'settings_saved', 'nexa_tenant_settings', p_tenant::text,
    jsonb_build_object('auto_reply_enabled', v_auto));
  return jsonb_build_object('ok', true);
end $$;

-- Pedido de conexão assistida do número próprio da loja (Fase 1: direct_cloud_api). Nenhuma chamada à Meta aqui:
-- o evento entra na fila para a equipe/worker da próxima onda; nenhum token passa por esta função.
create or replace function public.nexa_request_whatsapp_setup(p_tenant uuid, p_display_phone text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_phone text := regexp_replace(coalesce(p_display_phone, ''), '[^0-9+]', '', 'g'); v_id uuid;
begin
  perform private.require_nexa(p_tenant, 'nexa.manage');
  if not private.nexa_has_access(p_tenant) then
    raise exception 'Contrate o ORDENA NEXA para conectar o WhatsApp' using errcode = 'PT409';
  end if;
  if v_phone !~ '^\+?[0-9]{10,15}$' then raise exception 'Telefone inválido' using errcode = '22023'; end if;
  insert into public.nexa_whatsapp_accounts as a(tenant_id, connection_mode, status, display_phone)
  values (p_tenant, 'direct_cloud_api', 'pending_setup', v_phone)
  on conflict (tenant_id) where tenant_id is not null do update
    set display_phone = excluded.display_phone,
        status = case when a.status = 'connected' and a.display_phone = excluded.display_phone then a.status else 'pending_setup' end
  returning id into v_id;
  perform private.nexa_audit(p_tenant, 'whatsapp_setup_requested', 'nexa_whatsapp_account', v_id::text,
    jsonb_build_object('connection_mode', 'direct_cloud_api'));
  perform private.nexa_enqueue(p_tenant, 'whatsapp.setup_requested', 'nexa:wa:' || v_id || ':' || md5(v_phone),
    jsonb_build_object('account_id', v_id, 'connection_mode', 'direct_cloud_api'));
  return jsonb_build_object('account_id', v_id, 'status', 'pending_setup');
end $$;

-- 11. Funções de serviço (Edge Functions com service_role) ---------------------------------------------------
create or replace function public.service_nexa_apply_checkout(p_checkout uuid, p_status text, p_provider_payment_id text,
                                                              p_amount numeric, p_raw jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if p_status = 'approved' then
    return private.nexa_apply_payment(p_checkout, p_provider_payment_id, p_amount, p_raw);
  elsif p_status in ('rejected', 'cancelled', 'refunded') then
    return private.nexa_apply_failed(p_checkout, p_status, p_raw);
  end if;
  return jsonb_build_object('status', 'ignored');
end $$;

create or replace function public.service_nexa_process_subscriptions()
returns int language sql security definer set search_path = '' as $$ select private.nexa_process_subscriptions() $$;

create or replace function public.service_nexa_enqueue(p_tenant uuid, p_kind text, p_key text, p_payload jsonb)
returns bigint language sql security definer set search_path = '' as $$ select private.nexa_enqueue(p_tenant, p_kind, p_key, p_payload) $$;

-- Consumo da fila: cada evento vai para um único worker (skip locked); "processing" esquecido por mais de
-- 10 minutos volta para a fila
create or replace function public.service_nexa_claim_events(p_worker text, p_limit int default 10)
returns setof public.nexa_event_queue language plpgsql security definer set search_path = '' as $$
begin
  if p_limit is null or p_limit not between 1 and 100 then raise exception 'Limite inválido' using errcode = '22023'; end if;
  return query
  update public.nexa_event_queue q
     set status = 'processing', attempts = q.attempts + 1, locked_at = now(), locked_by = left(coalesce(p_worker, 'worker'), 60)
   where q.id in (select e.id from public.nexa_event_queue e
                   where ((e.status in ('pending', 'failed') and e.available_at <= now())
                          or (e.status = 'processing' and e.locked_at < now() - interval '10 minutes'))
                     and e.attempts < e.max_attempts
                   order by e.available_at, e.id
                   for update skip locked
                   limit p_limit)
  returning q.*;
end $$;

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
         available_at = now() + make_interval(mins => least(60, power(2, attempts)::int)),
         locked_at = null, last_error = left(coalesce(p_error, 'erro'), 300)
   where id = p_id
  returning status into v_status;
  return v_status;
end $$;

-- Consumo da franquia (usado pelo atendimento nas próximas ondas). Política block: recusa acima da franquia;
-- notify: aceita e avisa uma vez por mês.
create or replace function public.service_nexa_record_usage(p_tenant uuid, p_kind text, p_amount int default 1)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_row public.nexa_usage_months; v_used int; v_quota int; v_policy text;
begin
  if p_kind not in ('conversation', 'ai_reply') or p_amount is null or p_amount not between 1 and 1000 then
    raise exception 'Consumo inválido' using errcode = '22023';
  end if;
  if not private.nexa_has_access(p_tenant) then
    raise exception 'ORDENA NEXA sem assinatura ativa' using errcode = 'P0403';
  end if;
  v_row := private.nexa_usage_row(p_tenant);
  select * into v_row from public.nexa_usage_months where tenant_id = p_tenant and month = v_row.month for update;
  select overage_policy into v_policy from public.nexa_settings where id;
  v_used := case p_kind when 'conversation' then v_row.conversations_used else v_row.ai_replies_used end;
  v_quota := case p_kind when 'conversation' then v_row.conversation_quota else v_row.ai_reply_quota end;
  if v_quota is not null and v_used + p_amount > v_quota then
    if v_policy = 'block' then
      raise exception using errcode = 'P0402', message = 'Franquia mensal do ORDENA NEXA atingida.',
        detail = jsonb_build_object('code', 'nexa_quota_reached', 'kind', p_kind, 'used', v_used, 'quota', v_quota)::text;
    end if;
    perform private.nexa_enqueue(p_tenant, 'usage.quota_exceeded', 'nexa:quota:' || p_tenant || ':' || v_row.month || ':' || p_kind,
      jsonb_build_object('kind', p_kind, 'quota', v_quota, 'month', v_row.month));
  end if;
  update public.nexa_usage_months
     set conversations_used = conversations_used + case when p_kind = 'conversation' then p_amount else 0 end,
         ai_replies_used = ai_replies_used + case when p_kind = 'ai_reply' then p_amount else 0 end, updated_at = now()
   where tenant_id = p_tenant and month = v_row.month;
  return jsonb_build_object('used', v_used + p_amount, 'quota', v_quota, 'over', v_quota is not null and v_used + p_amount > v_quota);
end $$;

-- 12. Simulador (somente lojas de teste, administração da plataforma) ---------------------------------------
create or replace function public.nexa_sim_approve_checkout(p_checkout uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_c public.nexa_checkouts;
begin
  select * into v_c from public.nexa_checkouts where id = p_checkout;
  if v_c.id is null then raise exception 'Cobrança do NEXA não encontrada' using errcode = 'PT404'; end if;
  perform private.require_test_tenant(v_c.tenant_id);
  if v_c.provider <> 'simulator' or not v_c.is_test then raise exception 'Cobrança não é de simulação' using errcode = '42501'; end if;
  return private.nexa_apply_payment(p_checkout, 'SIM-NEXA-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12),
                                    v_c.amount, jsonb_build_object('simulated', true));
end $$;

create or replace function public.nexa_sim_reject_checkout(p_checkout uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_c public.nexa_checkouts;
begin
  select * into v_c from public.nexa_checkouts where id = p_checkout;
  if v_c.id is null then raise exception 'Cobrança do NEXA não encontrada' using errcode = 'PT404'; end if;
  perform private.require_test_tenant(v_c.tenant_id);
  if v_c.provider <> 'simulator' then raise exception 'Cobrança não é de simulação' using errcode = '42501'; end if;
  return private.nexa_apply_failed(p_checkout, 'rejected', jsonb_build_object('simulated', true));
end $$;

-- 13. GESTÃO NEXA (NEXA MASTER) -------------------------------------------------------------------------------
create or replace function public.nexa_admin_whoami()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('is_admin', private.is_nexa_admin(), 'is_viewer', private.is_nexa_viewer(),
                            'is_platform_owner', private.is_platform_owner());
$$;

create or replace function public.nexa_admin_overview()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_st public.nexa_settings; v_month_start timestamptz := date_trunc('month', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo';
begin
  perform private.require_nexa_viewer();
  select * into v_st from public.nexa_settings where id;
  return jsonb_build_object(
    'can_edit', private.is_nexa_admin(),
    'settings', to_jsonb(v_st) - 'id' - 'updated_by',
    'versions', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'version', o.version, 'price_monthly', o.price_monthly,
        'conversation_quota', o.conversation_quota, 'ai_reply_quota', o.ai_reply_quota, 'status', o.status, 'notes', o.notes,
        'published_at', o.published_at, 'archived_at', o.archived_at,
        'subscribers', (select count(*) from public.nexa_subscriptions s where s.offer_version_id = o.id and s.is_current
                         and private.nexa_state(s) in ('active', 'cancel_scheduled', 'payment_pending')))
        order by o.version desc) from public.nexa_offer_versions o), '[]'::jsonb),
    'subscribers', coalesce((select jsonb_agg(jsonb_build_object(
        'subscription_id', s.id, 'tenant_id', t.id, 'tenant_name', t.name, 'tenant_slug', t.slug, 'is_test', t.is_test,
        'state', private.nexa_state(s), 'status', s.status, 'contracted_price', s.contracted_price,
        'current_period_end', s.current_period_end, 'cancel_at_period_end', s.cancel_at_period_end,
        'suspended_reason', s.suspended_reason, 'last_payment_at', s.last_payment_at,
        'version', (select version from public.nexa_offer_versions where id = s.offer_version_id),
        'pending_amount', (select sum(c.amount) from public.nexa_checkouts c where c.subscription_id = s.id and c.status = 'pending'),
        'needs_review', exists (select 1 from public.nexa_checkouts c where c.subscription_id = s.id and c.needs_review))
        order by t.is_test, t.name) from public.nexa_subscriptions s join public.tenants t on t.id = s.tenant_id where s.is_current), '[]'::jsonb),
    -- Indicadores sem lojas de teste: contratado (receita mensal das assinaturas com acesso), recebido e pendente
    'indicators', (select jsonb_build_object(
        'contracted_mrr', coalesce(sum(s.contracted_price) filter (where private.nexa_state(s) in ('active', 'cancel_scheduled', 'payment_pending')), 0),
        'active_count', count(*) filter (where private.nexa_state(s) = 'active'),
        'cancel_scheduled_count', count(*) filter (where private.nexa_state(s) = 'cancel_scheduled'),
        'payment_pending_count', count(*) filter (where private.nexa_state(s) = 'payment_pending'),
        'past_due_count', count(*) filter (where private.nexa_state(s) = 'past_due'),
        'suspended_count', count(*) filter (where private.nexa_state(s) = 'suspended'),
        'pending_payment_count', count(*) filter (where private.nexa_state(s) = 'pending_payment'),
        'canceled_count', count(*) filter (where private.nexa_state(s) = 'canceled'),
        'received_month', (select coalesce(sum(c.amount), 0) from public.nexa_checkouts c
                            where c.status = 'approved' and not c.is_test and c.approved_at >= v_month_start),
        'received_total', (select coalesce(sum(c.amount), 0) from public.nexa_checkouts c where c.status = 'approved' and not c.is_test),
        'refunded_total', (select coalesce(sum(c.amount), 0) from public.nexa_checkouts c where c.status = 'refunded' and not c.is_test),
        'pending_checkouts', (select coalesce(sum(c.amount), 0) from public.nexa_checkouts c
                               where c.status = 'pending' and c.expires_at > now() and not c.is_test),
        'overdue_amount', coalesce(sum(s.contracted_price) filter (where private.nexa_state(s) in ('payment_pending', 'past_due')), 0),
        'needs_review', (select count(*) from public.nexa_checkouts c where c.needs_review and not c.is_test))
      from public.nexa_subscriptions s where s.is_current and not s.is_test),
    'whatsapp_master', (select jsonb_build_object('status', a.status, 'display_phone', a.display_phone, 'verified_at', a.verified_at)
                          from public.nexa_whatsapp_accounts a where a.connection_mode = 'master_admin'),
    'queue', (select jsonb_build_object('pending', count(*) filter (where status in ('pending', 'failed')),
                                        'processing', count(*) filter (where status = 'processing'),
                                        'dead', count(*) filter (where status = 'dead'))
                from public.nexa_event_queue));
end $$;

-- Publica uma nova versão de preço/franquias. Vale para novas contratações e para as próximas renovações;
-- o ciclo já pago não muda.
create or replace function public.nexa_admin_publish_offer(p_price numeric, p_conversation_quota int, p_ai_reply_quota int, p_notes text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_old public.nexa_offer_versions; v_id uuid; v_version int;
begin
  perform private.require_nexa_admin();
  if p_price is null or p_price <= 0 or p_price > 10000 or round(p_price, 2) <> p_price then
    raise exception 'Preço inválido' using errcode = '22023';
  end if;
  if (p_conversation_quota is not null and p_conversation_quota not between 1 and 10000000)
     or (p_ai_reply_quota is not null and p_ai_reply_quota not between 1 and 10000000) then
    raise exception 'Franquia inválida' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('nexa_offer', 0));
  select * into v_old from public.nexa_offer_versions where status = 'published' for update;
  if v_old.id is not null then
    if v_old.price_monthly = p_price and v_old.conversation_quota is not distinct from p_conversation_quota
       and v_old.ai_reply_quota is not distinct from p_ai_reply_quota then
      raise exception 'Nada mudou em relação à versão publicada' using errcode = 'PT409';
    end if;
    update public.nexa_offer_versions set status = 'archived', archived_at = now() where id = v_old.id;
  end if;
  select coalesce(max(version), 0) + 1 into v_version from public.nexa_offer_versions;
  insert into public.nexa_offer_versions(version, price_monthly, conversation_quota, ai_reply_quota, notes)
  values (v_version, p_price, p_conversation_quota, p_ai_reply_quota, nullif(btrim(coalesce(p_notes, '')), ''))
  returning id into v_id;
  perform private.nexa_audit(null, 'offer_published', 'nexa_offer_version', v_id::text,
    jsonb_build_object('version', v_version, 'price', p_price, 'conversation_quota', p_conversation_quota,
                       'ai_reply_quota', p_ai_reply_quota, 'previous_version', v_old.version, 'previous_price', v_old.price_monthly));
  return jsonb_build_object('version_id', v_id, 'version', v_version);
end $$;

create or replace function public.nexa_admin_update_settings(p_accepting_new boolean, p_grace_days int, p_suspend_after_days int,
                                                             p_overage_policy text, p_renewal_window_days int, p_checkout_expiry_hours int)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_before public.nexa_settings; v_o public.nexa_offer_versions;
begin
  perform private.require_nexa_admin();
  if p_accepting_new is null or p_grace_days is null or p_suspend_after_days is null or p_overage_policy is null
     or p_renewal_window_days is null or p_checkout_expiry_hours is null then
    raise exception 'Preencha todas as regras' using errcode = '22023';
  end if;
  v_o := private.nexa_published_offer();
  if p_accepting_new and (v_o.id is null or v_o.conversation_quota is null or v_o.ai_reply_quota is null) then
    raise exception 'Defina as franquias da versão publicada antes de abrir novas contratações' using errcode = 'PT409';
  end if;
  select * into v_before from public.nexa_settings where id for update;
  begin
    update public.nexa_settings
       set accepting_new = p_accepting_new, grace_days = p_grace_days, suspend_after_days = p_suspend_after_days,
           overage_policy = p_overage_policy, renewal_window_days = p_renewal_window_days,
           checkout_expiry_hours = p_checkout_expiry_hours, updated_by = auth.uid()
     where id;
  exception when check_violation then
    raise exception 'Regra fora dos limites permitidos' using errcode = '22023';
  end;
  perform private.nexa_audit(null, 'settings_updated', 'nexa_settings', 'global',
    jsonb_build_object('before', to_jsonb(v_before) - 'id' - 'updated_by' - 'updated_at',
                       'after', (select to_jsonb(s) - 'id' - 'updated_by' - 'updated_at' from public.nexa_settings s where s.id)));
  return jsonb_build_object('ok', true);
end $$;

-- Suspensão manual (com motivo, sem apagar nada) e retirada da suspensão
create or replace function public.nexa_admin_set_suspension(p_subscription uuid, p_suspend boolean, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_s public.nexa_subscriptions; v_new text;
begin
  perform private.require_nexa_admin();
  if p_reason is null or char_length(btrim(p_reason)) < 5 or char_length(p_reason) > 200 then
    raise exception 'Informe o motivo (5 a 200 caracteres)' using errcode = '22023';
  end if;
  select * into v_s from public.nexa_subscriptions where id = p_subscription and is_current for update;
  if v_s.id is null then raise exception 'Assinatura do NEXA não encontrada' using errcode = 'PT404'; end if;
  if p_suspend then
    if v_s.status in ('canceled', 'pending_payment') then raise exception 'Não há acesso para suspender' using errcode = 'PT409'; end if;
    update public.nexa_subscriptions set status = 'suspended', suspended_at = now(), suspended_reason = 'admin', cancel_at_period_end = false
     where id = v_s.id;
    v_new := 'suspended';
  else
    if v_s.status <> 'suspended' then raise exception 'A assinatura não está suspensa' using errcode = 'PT409'; end if;
    if v_s.last_payment_at is null or v_s.current_period_end is null then
      raise exception 'Sem pagamento confirmado: não há acesso a devolver' using errcode = 'PT409';
    end if;
    -- volta para "active"; o tempo decide se ainda está no período, na carência ou inadimplente
    update public.nexa_subscriptions set status = 'active', suspended_at = null, suspended_reason = null where id = v_s.id;
    select private.nexa_state(s) into v_new from public.nexa_subscriptions s where s.id = v_s.id;
    if v_new <> 'active' then
      update public.nexa_subscriptions set status = v_new,
             suspended_at = case when v_new = 'suspended' then now() end,
             suspended_reason = case when v_new = 'suspended' then 'non_payment' end where id = v_s.id;
    end if;
  end if;
  perform private.nexa_audit(v_s.tenant_id, case when p_suspend then 'admin_suspended' else 'admin_unsuspended' end,
    'nexa_subscription', v_s.id::text, jsonb_build_object('reason', btrim(p_reason), 'from', v_s.status, 'to', v_new));
  return jsonb_build_object('status', v_new);
end $$;

-- Membros da gestão NEXA: só o dono da plataforma define
create or replace function public.nexa_admin_set_member(p_user uuid, p_role text)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_platform_owner() then
    raise exception 'Somente o dono da plataforma define a equipe do NEXA MASTER' using errcode = '42501';
  end if;
  if p_role is null then
    delete from public.nexa_master_admins where user_id = p_user;
  elsif p_role in ('nexa_admin', 'nexa_viewer') then
    insert into public.nexa_master_admins(user_id, role) values (p_user, p_role)
    on conflict (user_id) do update set role = excluded.role;
  else
    raise exception 'Papel inválido' using errcode = '22023';
  end if;
  perform private.nexa_audit(null, 'member_set', 'nexa_master_admin', p_user::text, jsonb_build_object('role', p_role));
  return jsonb_build_object('ok', true);
end $$;

-- 14. Grants ---------------------------------------------------------------------------------------------------
revoke all on function private.is_nexa_admin(), private.is_nexa_viewer(), private.require_nexa_admin(), private.require_nexa_viewer(),
  private.nexa_can(uuid, text), private.require_nexa(uuid, text), private.nexa_audit(uuid, text, text, text, jsonb),
  private.nexa_enqueue(uuid, text, text, jsonb), private.nexa_state(public.nexa_subscriptions), private.nexa_current(uuid),
  private.nexa_has_access(uuid), private.nexa_published_offer(), private.nexa_usage_row(uuid),
  private.nexa_apply_payment(uuid, text, numeric, jsonb), private.nexa_apply_failed(uuid, text, jsonb),
  private.nexa_process_subscriptions()
  from public, anon, authenticated;
grant execute on function private.is_nexa_admin(), private.is_nexa_viewer(), private.nexa_can(uuid, text)
  to authenticated, service_role;   -- usadas nas políticas de RLS (só leitura)
grant execute on function private.require_nexa_admin(), private.require_nexa_viewer(), private.require_nexa(uuid, text),
  private.nexa_audit(uuid, text, text, text, jsonb), private.nexa_enqueue(uuid, text, text, jsonb), private.nexa_current(uuid),
  private.nexa_published_offer(), private.nexa_usage_row(uuid), private.nexa_apply_payment(uuid, text, numeric, jsonb),
  private.nexa_apply_failed(uuid, text, jsonb), private.nexa_process_subscriptions(),
  private.nexa_state(public.nexa_subscriptions), private.nexa_has_access(uuid)
  to service_role;

revoke all on function public.nexa_overview(uuid), public.nexa_request_checkout(uuid, numeric), public.nexa_cancel(uuid, text),
  public.nexa_undo_cancel(uuid), public.nexa_save_settings(uuid, jsonb), public.nexa_request_whatsapp_setup(uuid, text),
  public.nexa_sim_approve_checkout(uuid), public.nexa_sim_reject_checkout(uuid), public.nexa_admin_whoami(),
  public.nexa_admin_overview(), public.nexa_admin_publish_offer(numeric, int, int, text),
  public.nexa_admin_update_settings(boolean, int, int, text, int, int), public.nexa_admin_set_suspension(uuid, boolean, text),
  public.nexa_admin_set_member(uuid, text)
  from public, anon;
grant execute on function public.nexa_overview(uuid), public.nexa_request_checkout(uuid, numeric), public.nexa_cancel(uuid, text),
  public.nexa_undo_cancel(uuid), public.nexa_save_settings(uuid, jsonb), public.nexa_request_whatsapp_setup(uuid, text),
  public.nexa_sim_approve_checkout(uuid), public.nexa_sim_reject_checkout(uuid), public.nexa_admin_whoami(),
  public.nexa_admin_overview(), public.nexa_admin_publish_offer(numeric, int, int, text),
  public.nexa_admin_update_settings(boolean, int, int, text, int, int), public.nexa_admin_set_suspension(uuid, boolean, text),
  public.nexa_admin_set_member(uuid, text)
  to authenticated, service_role;

revoke all on function public.service_nexa_apply_checkout(uuid, text, text, numeric, jsonb), public.service_nexa_process_subscriptions(),
  public.service_nexa_enqueue(uuid, text, text, jsonb), public.service_nexa_claim_events(text, int),
  public.service_nexa_finish_event(bigint, boolean, text), public.service_nexa_record_usage(uuid, text, int)
  from public, anon, authenticated;
grant execute on function public.service_nexa_apply_checkout(uuid, text, text, numeric, jsonb), public.service_nexa_process_subscriptions(),
  public.service_nexa_enqueue(uuid, text, text, jsonb), public.service_nexa_claim_events(text, int),
  public.service_nexa_finish_event(bigint, boolean, text), public.service_nexa_record_usage(uuid, text, int)
  to service_role;

-- 15. Rotina (pg_cron, quando disponível): a cada 15 minutos, defasada da rotina do plano principal ------------
do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'cron') then
    begin
      perform cron.schedule('ordena_nexa_process', '7,22,37,52 * * * *', 'select private.nexa_process_subscriptions()');
    exception when others then
      raise notice 'pg_cron indisponível: %', sqlerrm;
    end;
  end if;
end $$;
