-- =============================================================================
-- ORDENA — Migration 0001: Fundação multi-tenant, catálogo, planos, assinaturas,
-- papéis/permissões, exceções administrativas, contadores de uso e auditoria.
-- Convenções:
--   * Toda tabela de negócio tem tenant_id NOT NULL + índice.
--   * Funções auxiliares SECURITY DEFINER ficam no schema "private" (não exposto
--     pela API do Supabase). RPCs públicas ficam em "public" e validam autorização.
--   * RLS habilitado em TODAS as tabelas do schema public.
-- =============================================================================

create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated, anon, service_role;

-- ---------------------------------------------------------------------------
-- updated_at genérico
-- ---------------------------------------------------------------------------
create or replace function private.touch_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- Plataforma: administradores (Platform Owner / Platform Admin)
-- ---------------------------------------------------------------------------
create table public.platform_admins (
  user_id     uuid primary key references auth.users(id) on delete cascade,
  role        text not null check (role in ('platform_owner','platform_admin')),
  created_at  timestamptz not null default now(),
  created_by  uuid references auth.users(id)
);

create table public.profiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  full_name   text,
  phone       text,
  avatar_path text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create trigger profiles_touch before update on public.profiles
  for each row execute function private.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Tenants (estabelecimentos)
-- ---------------------------------------------------------------------------
create table public.tenants (
  id             uuid primary key default gen_random_uuid(),
  slug           text not null unique
                 check (slug ~ '^[a-z0-9](?:[a-z0-9-]{1,46}[a-z0-9])$'),
  name           text not null check (length(trim(name)) between 2 and 120),
  legal_name     text,
  document       text,                          -- CNPJ/CPF
  owner_user_id  uuid not null references auth.users(id),
  status         text not null default 'active'
                 check (status in ('active','suspended','cancelled')),
  status_reason  text,
  is_test        boolean not null default false, -- estabelecimentos do simulador
  email          text,
  phone          text,
  whatsapp       text,                          -- somente dígitos, com DDI
  timezone       text not null default 'America/Sao_Paulo',
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index tenants_owner_idx on public.tenants(owner_user_id);
create trigger tenants_touch before update on public.tenants
  for each row execute function private.touch_updated_at();

-- Parâmetros da plataforma (editáveis pelo MASTER)
create table public.platform_settings (
  key         text primary key,
  value       jsonb not null,
  description text,
  updated_at  timestamptz not null default now(),
  updated_by  uuid references auth.users(id)
);
insert into public.platform_settings(key, value, description) values
  ('grace_days', '5', 'Dias de tolerância após o vencimento antes da suspensão'),
  ('max_tenants_per_owner', '3', 'Quantidade de estabelecimentos que um usuário pode criar sozinho'),
  ('signup_plan_code', '"basic"', 'Plano padrão do período de teste no cadastro'),
  ('order_rate_limit_per_phone', '5', 'Pedidos por telefone a cada 10 minutos, por loja');

-- slugs reservados (rotas do app)
create table public.reserved_slugs (slug text primary key);
insert into public.reserved_slugs(slug) values
  ('app'),('master'),('admin'),('api'),('login'),('signup'),('cadastro'),('entrar'),
  ('loja'),('planos'),('precos'),('pricing'),('onboarding'),('auth'),('www'),('ordena'),
  ('suporte'),('help'),('static'),('assets'),('termos'),('privacidade');

create table public.tenant_settings (
  tenant_id             uuid primary key references public.tenants(id) on delete cascade,
  description           text,
  logo_path             text,
  cover_path            text,
  primary_color         text not null default '#E4572E' check (primary_color ~ '^#[0-9A-Fa-f]{6}$'),
  address_line          text,
  neighborhood          text,
  city                  text,
  state                 text,
  zip                   text,
  accepts_delivery      boolean not null default true,
  accepts_pickup        boolean not null default true,
  min_order_value       numeric(12,2) not null default 0 check (min_order_value >= 0),
  default_delivery_fee  numeric(12,2) not null default 0 check (default_delivery_fee >= 0),
  estimated_minutes     int not null default 40 check (estimated_minutes between 0 and 600),
  is_open_override      boolean,               -- null = segue horários; true/false = forçado
  opening_hours         jsonb not null default '{}'::jsonb, -- {"mon":[["18:00","23:00"]],...}
  payment_methods       text[] not null default array['pix','cash','credit_card','debit_card'],
  whatsapp_template     text,
  updated_at            timestamptz not null default now()
);
create trigger tenant_settings_touch before update on public.tenant_settings
  for each row execute function private.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Catálogo de funcionalidades e limites (identificadores estáveis)
-- ---------------------------------------------------------------------------
create table public.feature_catalog (
  key          text primary key check (key ~ '^[a-z][a-z0-9_]{1,62}$'),
  kind         text not null check (kind in ('feature','limit')),
  name         text not null,
  description  text,
  module       text not null,
  sort_order   int not null default 100,
  is_active    boolean not null default true,
  created_at   timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Planos comerciais e versões (versões publicadas são imutáveis)
-- ---------------------------------------------------------------------------
create table public.plans (
  id                  uuid primary key default gen_random_uuid(),
  code                text not null unique check (code ~ '^[a-z0-9_]{2,40}$'),
  name                text not null,
  description         text,
  highlight           text,                 -- ex.: "Mais popular"
  is_active           boolean not null default true,   -- pode ser usado
  is_public           boolean not null default true,   -- disponível para novas contratações
  sort_order          int not null default 100,
  current_version_id  uuid,                 -- versão vendida hoje (FK abaixo)
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
create trigger plans_touch before update on public.plans
  for each row execute function private.touch_updated_at();

create table public.plan_versions (
  id                   uuid primary key default gen_random_uuid(),
  plan_id              uuid not null references public.plans(id) on delete restrict,
  version              int not null,
  status               text not null default 'draft' check (status in ('draft','published','archived')),
  price_monthly        numeric(12,2) not null check (price_monthly >= 0),
  price_yearly         numeric(12,2) check (price_yearly >= 0),
  yearly_discount_pct  numeric(5,2) not null default 0 check (yearly_discount_pct between 0 and 100),
  promo_discount_pct   numeric(5,2) not null default 0 check (promo_discount_pct between 0 and 100),
  trial_days           int not null default 0 check (trial_days between 0 and 365),
  currency             text not null default 'BRL',
  notes                text,
  published_at         timestamptz,
  created_by           uuid references auth.users(id),
  created_at           timestamptz not null default now(),
  unique (plan_id, version)
);
create index plan_versions_plan_idx on public.plan_versions(plan_id);
alter table public.plans
  add constraint plans_current_version_fk foreign key (current_version_id)
  references public.plan_versions(id) on delete set null;

create table public.plan_entitlements (
  plan_version_id  uuid not null references public.plan_versions(id) on delete cascade,
  feature_key      text not null references public.feature_catalog(key) on update cascade,
  enabled          boolean not null default false,
  limit_value      int check (limit_value is null or limit_value >= 0), -- null = ilimitado
  config           jsonb not null default '{}'::jsonb,                   -- ex.: {"level":"basic"}
  primary key (plan_version_id, feature_key)
);

-- versões publicadas/arquivadas não podem ter preço ou direitos alterados
create or replace function private.guard_plan_version()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    if old.status <> 'draft' then
      raise exception 'Versão % do plano já foi publicada e não pode ser excluída', old.version
        using errcode = 'P0001';
    end if;
    return old;
  end if;
  if old.status <> 'draft' then
    if (new.price_monthly, new.price_yearly, new.yearly_discount_pct, new.promo_discount_pct,
        new.trial_days, new.currency, new.plan_id, new.version)
       is distinct from
       (old.price_monthly, old.price_yearly, old.yearly_discount_pct, old.promo_discount_pct,
        old.trial_days, old.currency, old.plan_id, old.version) then
      raise exception 'Versões publicadas são imutáveis. Crie uma nova versão do plano.'
        using errcode = 'P0001';
    end if;
    if old.status = 'archived' and new.status <> 'archived' then
      raise exception 'Versão arquivada não pode ser reativada' using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$;
create trigger plan_versions_guard before update or delete on public.plan_versions
  for each row execute function private.guard_plan_version();

create or replace function private.guard_plan_entitlement()
returns trigger language plpgsql set search_path = '' as $$
declare v_status text;
begin
  select status into v_status from public.plan_versions
   where id = coalesce(new.plan_version_id, old.plan_version_id);
  if v_status is distinct from 'draft' then
    raise exception 'Direitos de versões publicadas são imutáveis. Crie uma nova versão.'
      using errcode = 'P0001';
  end if;
  return coalesce(new, old);
end $$;
create trigger plan_entitlements_guard before insert or update or delete on public.plan_entitlements
  for each row execute function private.guard_plan_entitlement();

-- ---------------------------------------------------------------------------
-- Assinaturas (guardam as condições comerciais contratadas)
-- ---------------------------------------------------------------------------
create table public.subscriptions (
  id                        uuid primary key default gen_random_uuid(),
  tenant_id                 uuid not null references public.tenants(id) on delete cascade,
  plan_id                   uuid not null references public.plans(id),
  plan_version_id           uuid not null references public.plan_versions(id),
  status                    text not null check (status in
                              ('incomplete','trialing','active','past_due','suspended','cancelled','expired')),
  billing_cycle             text not null default 'monthly' check (billing_cycle in ('monthly','yearly')),
  contracted_price          numeric(12,2) not null check (contracted_price >= 0),
  currency                  text not null default 'BRL',
  trial_ends_at             timestamptz,
  current_period_start      timestamptz,
  current_period_end        timestamptz,
  grace_until               timestamptz,      -- tolerância para inadimplência
  cancel_at_period_end      boolean not null default false,
  cancelled_at              timestamptz,
  -- mudança agendada (downgrade / alteração de periodicidade na renovação)
  scheduled_plan_version_id uuid references public.plan_versions(id),
  scheduled_billing_cycle   text check (scheduled_billing_cycle in ('monthly','yearly')),
  provider                  text not null default 'manual'
                            check (provider in ('manual','mercadopago','simulator')),
  provider_ref              text,
  is_current                boolean not null default true,
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now()
);
create unique index subscriptions_one_current on public.subscriptions(tenant_id) where is_current;
create index subscriptions_tenant_idx on public.subscriptions(tenant_id);
create trigger subscriptions_touch before update on public.subscriptions
  for each row execute function private.touch_updated_at();

create table public.subscription_events (
  id               bigint generated always as identity primary key,
  subscription_id  uuid references public.subscriptions(id) on delete cascade,
  tenant_id        uuid not null references public.tenants(id) on delete cascade,
  type             text not null,     -- created, trial_started, payment_approved, upgraded, ...
  from_status      text,
  to_status        text,
  payload          jsonb not null default '{}'::jsonb,
  actor_user_id    uuid,
  is_simulation    boolean not null default false,
  created_at       timestamptz not null default now()
);
create index subscription_events_tenant_idx on public.subscription_events(tenant_id, created_at desc);

-- Cobranças da PLATAFORMA (separadas do financeiro do estabelecimento)
create table public.billing_checkouts (
  id                 uuid primary key default gen_random_uuid(),
  tenant_id          uuid not null references public.tenants(id) on delete cascade,
  subscription_id    uuid references public.subscriptions(id),
  kind               text not null check (kind in ('new','upgrade','renewal','cycle_change','reactivation')),
  plan_version_id    uuid not null references public.plan_versions(id),
  billing_cycle      text not null check (billing_cycle in ('monthly','yearly')),
  amount             numeric(12,2) not null check (amount >= 0),
  currency           text not null default 'BRL',
  status             text not null default 'pending'
                     check (status in ('pending','approved','rejected','cancelled','expired','refunded')),
  provider           text not null check (provider in ('mercadopago','simulator','manual')),
  provider_ref       text,              -- preference_id / preapproval_id
  provider_payment_id text,
  is_test            boolean not null default false,
  checkout_url       text,
  requested_by       uuid references auth.users(id),
  approved_at        timestamptz,
  raw                jsonb not null default '{}'::jsonb,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create index billing_checkouts_tenant_idx on public.billing_checkouts(tenant_id, created_at desc);
create unique index billing_checkouts_provider_payment_uq
  on public.billing_checkouts(provider, provider_payment_id) where provider_payment_id is not null;
create trigger billing_checkouts_touch before update on public.billing_checkouts
  for each row execute function private.touch_updated_at();

-- Idempotência de webhooks
create table public.payment_webhook_events (
  id           bigint generated always as identity primary key,
  provider     text not null,
  event_key    text not null,
  payload      jsonb not null,
  received_at  timestamptz not null default now(),
  processed_at timestamptz,
  result       text,
  unique (provider, event_key)
);

-- ---------------------------------------------------------------------------
-- Exceções administrativas (não alteram o plano contratado)
-- ---------------------------------------------------------------------------
create table public.tenant_entitlements (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants(id) on delete cascade,
  feature_key   text not null references public.feature_catalog(key) on update cascade,
  enabled       boolean,               -- null = não altera a liberação
  limit_value   int check (limit_value is null or limit_value >= 0),
  unlimited     boolean not null default false,
  config        jsonb,
  reason        text not null check (length(trim(reason)) >= 3),
  granted_by    uuid not null references auth.users(id),
  starts_at     timestamptz not null default now(),
  expires_at    timestamptz,
  revoked_at    timestamptz,
  revoked_by    uuid references auth.users(id),
  created_at    timestamptz not null default now(),
  check (expires_at is null or expires_at > starts_at)
);
create index tenant_entitlements_tenant_idx on public.tenant_entitlements(tenant_id, feature_key);

-- ---------------------------------------------------------------------------
-- Papéis e permissões (independentes do plano)
-- ---------------------------------------------------------------------------
create table public.permissions (
  key          text primary key check (key ~ '^[a-z_]+\.[a-z_]+$'),
  module       text not null,
  action       text not null check (action in
                 ('view','create','edit','delete','confirm','cancel','manage','update_own','update')),
  feature_key  text references public.feature_catalog(key),  -- módulo exige este recurso no plano
  description  text not null,
  sort_order   int not null default 100
);

create table public.roles (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants(id) on delete cascade,
  key          text not null check (key ~ '^[a-z0-9_]{2,40}$'),
  name         text not null,
  description  text,
  base_role    text not null check (base_role in ('owner','manager','attendant','kitchen','courier','custom')),
  is_system    boolean not null default false,
  created_at   timestamptz not null default now(),
  unique (tenant_id, key),
  unique (tenant_id, id)
);

create table public.role_permissions (
  role_id         uuid not null references public.roles(id) on delete cascade,
  tenant_id       uuid not null references public.tenants(id) on delete cascade,
  permission_key  text not null references public.permissions(key) on delete cascade,
  primary key (role_id, permission_key),
  foreign key (tenant_id, role_id) references public.roles(tenant_id, id) on delete cascade
);
create index role_permissions_tenant_idx on public.role_permissions(tenant_id);

-- Modelo padrão de permissões por papel-base (copiado para cada tenant)
create table public.role_templates (
  base_role       text not null check (base_role in ('manager','attendant','kitchen','courier')),
  permission_key  text not null references public.permissions(key) on delete cascade,
  primary key (base_role, permission_key)
);

create table public.tenant_users (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants(id) on delete cascade,
  user_id       uuid not null references auth.users(id) on delete cascade,
  role_id       uuid not null,
  status        text not null default 'active' check (status in ('active','revoked')),
  display_name  text,
  is_owner      boolean not null default false,
  created_by    uuid references auth.users(id),
  created_at    timestamptz not null default now(),
  revoked_at    timestamptz,
  unique (tenant_id, user_id),
  unique (tenant_id, id),
  foreign key (tenant_id, role_id) references public.roles(tenant_id, id)
);
create index tenant_users_user_idx on public.tenant_users(user_id) where status = 'active';

-- ---------------------------------------------------------------------------
-- Contadores de uso (mantidos por gatilhos; usados para limites com lock)
-- ---------------------------------------------------------------------------
create table public.usage_counters (
  tenant_id    uuid not null references public.tenants(id) on delete cascade,
  limit_key    text not null references public.feature_catalog(key) on update cascade,
  current_value int not null default 0 check (current_value >= 0),
  updated_at   timestamptz not null default now(),
  primary key (tenant_id, limit_key)
);

-- ---------------------------------------------------------------------------
-- Auditoria
-- ---------------------------------------------------------------------------
create table public.audit_logs (
  id             bigint generated always as identity primary key,
  tenant_id      uuid,
  actor_user_id  uuid,
  action         text not null,
  entity         text not null,
  entity_id      text,
  before         jsonb,
  after          jsonb,
  reason         text,
  created_at     timestamptz not null default now()
);
create index audit_logs_tenant_idx on public.audit_logs(tenant_id, created_at desc);
create index audit_logs_entity_idx on public.audit_logs(entity, entity_id);

create or replace function private.audit_row()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_tenant uuid;
  v_row jsonb := to_jsonb(coalesce(new, old));
begin
  begin
    v_tenant := (v_row->>'tenant_id')::uuid;
  exception when others then v_tenant := null; end;
  if tg_table_name = 'tenants' then v_tenant := (v_row->>'id')::uuid; end if;
  insert into public.audit_logs(tenant_id, actor_user_id, action, entity, entity_id, before, after)
  values (v_tenant, auth.uid(), lower(tg_op), tg_table_name,
          coalesce(v_row->>'id', v_row->>'plan_version_id', v_row->>'role_id'),
          case when tg_op <> 'INSERT' then to_jsonb(old) end,
          case when tg_op <> 'DELETE' then to_jsonb(new) end);
  return coalesce(new, old);
end $$;

create trigger audit_tenants after insert or update or delete on public.tenants
  for each row execute function private.audit_row();
create trigger audit_plans after insert or update or delete on public.plans
  for each row execute function private.audit_row();
create trigger audit_plan_versions after insert or update or delete on public.plan_versions
  for each row execute function private.audit_row();
create trigger audit_plan_entitlements after insert or update or delete on public.plan_entitlements
  for each row execute function private.audit_row();
create trigger audit_subscriptions after insert or update or delete on public.subscriptions
  for each row execute function private.audit_row();
create trigger audit_tenant_entitlements after insert or update or delete on public.tenant_entitlements
  for each row execute function private.audit_row();
create trigger audit_tenant_users after insert or update or delete on public.tenant_users
  for each row execute function private.audit_row();
create trigger audit_roles after insert or update or delete on public.roles
  for each row execute function private.audit_row();
create trigger audit_role_permissions after insert or delete on public.role_permissions
  for each row execute function private.audit_row();
create trigger audit_platform_admins after insert or update or delete on public.platform_admins
  for each row execute function private.audit_row();
create trigger audit_platform_settings after insert or update or delete on public.platform_settings
  for each row execute function private.audit_row();
create trigger audit_feature_catalog after insert or update or delete on public.feature_catalog
  for each row execute function private.audit_row();
