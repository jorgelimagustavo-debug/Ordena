-- ORDENA 0054 — Documentos legais versionados, registro de aceite e exclusão LGPD completa
--
-- 1. erase_customer passa a anonimizar também reservas (0043) e comandas (0042), que nasceram depois da 0018
--    e guardavam nome, telefone e e-mail do cliente mesmo após o pedido de exclusão.
-- 2. legal_documents: versões dos documentos (rascunho → publicado → substituído), com hash do texto.
--    Nenhum documento é publicado por esta migration: entram só RASCUNHOS. Publicar é ato do administrador
--    da plataforma (publish_legal_document), depois da revisão do proprietário.
-- 3. legal_acceptances: quem aceitou qual versão, quando e em que contexto. Sem IP, sem agente do navegador
--    (minimização); só a conta, o documento e a data. Sem escrita direta: só pela RPC.
-- Sem mudança em regras de negócio, autenticação, planos ou permissões existentes.

-- ---------------------------------------------------------------- 1. exclusão completa
create or replace function public.erase_customer(p_customer uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_c public.customers;
  v_orders int;
  v_reservations int;
  v_sessions int;
begin
  select * into v_c from public.customers where id = p_customer;
  if v_c.id is null then raise exception 'Cliente não encontrado' using errcode = 'P0002'; end if;
  perform private.require_can(v_c.tenant_id, 'customers.delete');

  -- pedidos ligados ao cadastro ou feitos com o mesmo telefone na mesma loja
  with alvo as (
    select id from public.orders
     where tenant_id = v_c.tenant_id and (customer_id = v_c.id or customer_phone = v_c.phone)
  ), upd as (
    update public.orders o
       set customer_name = 'Cliente removido (LGPD)', customer_phone = '', address = null, notes = null
     where o.id in (select id from alvo)
    returning o.id
  ), d as (
    update public.deliveries set notes = null where order_id in (select id from upd) returning 1
  ), h as (
    update public.order_status_history set note = null where order_id in (select id from upd) returning 1
  )
  select count(*) into v_orders from upd;

  -- reservas de mesa (0043): mantém data, mesa e pessoas; remove identificação e observação
  update public.table_reservations r
     set customer_name = 'Cliente removido (LGPD)', customer_phone = null, customer_email = null, notes = null
   where r.tenant_id = v_c.tenant_id and (r.customer_id = v_c.id or r.customer_phone = v_c.phone);
  get diagnostics v_reservations = row_count;

  -- comandas (0042): mantém consumo e pagamentos; remove identificação e observação
  update public.table_sessions s
     set customer_name = null, customer_phone = null, notes = null
   where s.tenant_id = v_c.tenant_id and (s.customer_id = v_c.id or s.customer_phone = v_c.phone)
     and (s.customer_name is not null or s.customer_phone is not null or s.notes is not null);
  get diagnostics v_sessions = row_count;

  delete from public.customers where id = v_c.id; -- endereços, interações e pontos vão em cascata

  insert into public.audit_logs(tenant_id, actor_user_id, action, entity, entity_id, reason)
  values (v_c.tenant_id, (select auth.uid()), 'lgpd_erasure', 'customers', v_c.id::text,
          format('Dados do cliente excluídos a pedido do titular; %s pedido(s), %s reserva(s) e %s comanda(s) anonimizados',
                 v_orders, v_reservations, v_sessions));

  return jsonb_build_object('orders_anonymized', v_orders, 'reservations_anonymized', v_reservations,
                            'sessions_anonymized', v_sessions);
end $$;

revoke execute on function public.erase_customer(uuid) from public, anon;
grant execute on function public.erase_customer(uuid) to authenticated;

-- ---------------------------------------------------------------- 2. documentos versionados
create table public.legal_documents (
  id                  uuid primary key default gen_random_uuid(),
  kind                text not null check (kind in ('terms', 'privacy', 'saas_license', 'cancellation',
                                                    'cookies', 'security', 'dpa')),
  version             text not null check (version ~ '^[0-9]+\.[0-9]+(\.[0-9]+)?(-[a-z0-9]+)?$'),
  title               text not null check (length(trim(title)) between 3 and 120),
  audience            text not null check (audience in ('merchant', 'end_customer', 'everyone')),
  status              text not null default 'draft' check (status in ('draft', 'published', 'superseded')),
  requires_acceptance boolean not null default false,
  content_sha256      text check (content_sha256 is null or content_sha256 ~ '^[0-9a-f]{64}$'),
  summary_of_changes  text check (summary_of_changes is null or length(summary_of_changes) <= 1000),
  effective_at        timestamptz,
  published_at        timestamptz,
  published_by        uuid references auth.users(id),
  created_at          timestamptz not null default now(),
  unique (kind, version),
  -- publicado exige hash do texto e data de vigência
  check (status = 'draft' or (content_sha256 is not null and published_at is not null and effective_at is not null))
);
-- no máximo uma versão vigente por tipo
create unique index legal_documents_one_published on public.legal_documents(kind) where status = 'published';

alter table public.legal_documents enable row level security;
-- qualquer pessoa lê as versões publicadas e as substituídas (histórico público); rascunho só o admin da plataforma
create policy legal_documents_read_public on public.legal_documents for select to anon
  using (status in ('published', 'superseded'));
create policy legal_documents_read on public.legal_documents for select to authenticated
  using (status in ('published', 'superseded') or private.is_platform_admin());
revoke insert, update, delete on public.legal_documents from anon, authenticated;
grant select on public.legal_documents to anon, authenticated;

-- ---------------------------------------------------------------- 3. aceites
create table public.legal_acceptances (
  id           bigint generated always as identity primary key,
  document_id  uuid not null references public.legal_documents(id),
  user_id      uuid not null references auth.users(id) on delete cascade,
  context      text not null check (context in ('signup', 'first_login', 'update', 'checkout')),
  accepted_at  timestamptz not null default now(),
  unique (document_id, user_id)
);
create index legal_acceptances_user_idx on public.legal_acceptances(user_id);

alter table public.legal_acceptances enable row level security;
create policy legal_acceptances_read on public.legal_acceptances for select to authenticated
  using (user_id = (select auth.uid()) or private.is_platform_admin());
revoke all on public.legal_acceptances from anon;
revoke insert, update, delete on public.legal_acceptances from authenticated;
grant select on public.legal_acceptances to authenticated;

-- versões publicadas que pedem aceite e que a pessoa ainda não aceitou
create or replace function public.pending_legal_documents()
returns table (id uuid, kind text, version text, title text, summary_of_changes text, effective_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select d.id, d.kind, d.version, d.title, d.summary_of_changes, d.effective_at
    from public.legal_documents d
   where (select auth.uid()) is not null
     and d.status = 'published' and d.requires_acceptance and d.audience in ('merchant', 'everyone')
     and not exists (select 1 from public.legal_acceptances a
                      where a.document_id = d.id and a.user_id = (select auth.uid()))
   order by d.kind;
$$;

-- registra o aceite; idempotente; só versões publicadas que pedem aceite
create or replace function public.accept_legal_documents(p_document_ids uuid[], p_context text default 'update')
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_ok int;
  v_n int;
begin
  if v_uid is null then raise exception 'É preciso entrar na conta' using errcode = '42501'; end if;
  if p_context not in ('signup', 'first_login', 'update', 'checkout') then
    raise exception 'Contexto inválido' using errcode = '22023';
  end if;
  if p_document_ids is null or cardinality(p_document_ids) = 0 or cardinality(p_document_ids) > 10
     or array_position(p_document_ids, null) is not null then
    raise exception 'Lista de documentos inválida' using errcode = '22023';
  end if;
  select count(*) into v_ok from public.legal_documents d
   where d.id = any(p_document_ids) and d.status = 'published' and d.requires_acceptance;
  if v_ok <> (select count(distinct x) from unnest(p_document_ids) x) then
    raise exception 'Documento não disponível para aceite' using errcode = 'P0002';
  end if;
  insert into public.legal_acceptances(document_id, user_id, context)
  select distinct x, v_uid, p_context from unnest(p_document_ids) x
  on conflict (document_id, user_id) do nothing;
  get diagnostics v_n = row_count;
  return v_n;
end $$;

-- cria um rascunho (admin da plataforma)
create or replace function public.create_legal_draft(p_kind text, p_version text, p_title text, p_audience text,
                                                     p_requires_acceptance boolean default false)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if not private.is_platform_admin() then raise exception 'Sem permissão' using errcode = '42501'; end if;
  insert into public.legal_documents(kind, version, title, audience, requires_acceptance)
  values (p_kind, p_version, p_title, p_audience, coalesce(p_requires_acceptance, false))
  returning id into v_id;
  return v_id;
end $$;

-- publica uma versão (admin da plataforma). A anterior do mesmo tipo vira "substituída".
-- O hash precisa ser o SHA-256 do texto que vai ao ar (o app confere antes de exibir).
create or replace function public.publish_legal_document(p_document uuid, p_content_sha256 text,
                                                         p_effective_at timestamptz, p_summary text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v_d public.legal_documents;
begin
  if not private.is_platform_admin() then raise exception 'Sem permissão' using errcode = '42501'; end if;
  select * into v_d from public.legal_documents where id = p_document for update;
  if v_d.id is null then raise exception 'Documento não encontrado' using errcode = 'P0002'; end if;
  if v_d.status <> 'draft' then raise exception 'Só rascunhos podem ser publicados' using errcode = '22023'; end if;
  if p_effective_at is null then raise exception 'Informe a data de vigência' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtext('legal_documents:' || v_d.kind));
  update public.legal_documents set status = 'superseded' where kind = v_d.kind and status = 'published';
  update public.legal_documents
     set status = 'published', content_sha256 = lower(p_content_sha256), effective_at = p_effective_at,
         summary_of_changes = p_summary, published_at = now(), published_by = (select auth.uid())
   where id = v_d.id;
  insert into public.audit_logs(actor_user_id, action, entity, entity_id, reason)
  values ((select auth.uid()), 'legal_document_published', 'legal_documents', v_d.id::text,
          format('%s versão %s', v_d.kind, v_d.version));
end $$;

revoke execute on function public.pending_legal_documents(), public.accept_legal_documents(uuid[], text),
  public.create_legal_draft(text, text, text, text, boolean), public.publish_legal_document(uuid, text, timestamptz, text)
  from public, anon;
grant execute on function public.pending_legal_documents(), public.accept_legal_documents(uuid[], text),
  public.create_legal_draft(text, text, text, text, boolean), public.publish_legal_document(uuid, text, timestamptz, text)
  to authenticated;

-- rascunhos iniciais (nenhum vigente)
insert into public.legal_documents(kind, version, title, audience, requires_acceptance) values
  ('terms',        '0.1-rascunho', 'Termos de Uso',                      'everyone',     true),
  ('privacy',      '0.1-rascunho', 'Política de Privacidade',            'everyone',     true),
  ('saas_license', '0.1-rascunho', 'Contrato de Licença de Uso (SaaS)',  'merchant',     true),
  ('cancellation', '0.1-rascunho', 'Política de Cancelamento',           'merchant',     false),
  ('cookies',      '0.1-rascunho', 'Política de Cookies e Armazenamento','everyone',     false),
  ('security',     '0.1-rascunho', 'Política de Segurança',              'everyone',     false),
  ('dpa',          '0.1-rascunho', 'Anexo de Proteção de Dados',         'merchant',     true)
on conflict (kind, version) do nothing;
