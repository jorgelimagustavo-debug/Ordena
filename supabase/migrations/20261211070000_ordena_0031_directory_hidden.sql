-- =============================================================================
-- ORDENA 0031 — Lojas fora da listagem pública ("Lojas no ORDENA"), sem mexer na loja.
-- Migração ADITIVA:
--   * nova tabela public.directory_hidden (só a plataforma escreve; RLS ligada e nenhum acesso para anon/authenticated);
--   * list_public_stores() passa a ignorar as lojas dessa tabela (mesmas colunas, mesmo retorno);
--   * a morge entra na tabela por decisão do proprietário (11/12/2026).
-- Nada muda em tenants, tenant_settings, produtos, pedidos ou permissões: a loja continua no ar em /<slug>,
-- recebendo pedidos normalmente; ela só deixa de aparecer na descoberta (/ e /lojas).
-- Para voltar a listar: delete from public.directory_hidden where tenant_id = '<id>';
-- =============================================================================
create table if not exists public.directory_hidden (
  tenant_id uuid primary key references public.tenants(id) on delete cascade,
  reason    text not null default '',
  hidden_at timestamptz not null default now()
);
alter table public.directory_hidden enable row level security;
revoke all on public.directory_hidden from anon, authenticated;
comment on table public.directory_hidden is
  'Lojas que não aparecem na descoberta pública (list_public_stores). Não afeta a loja em si.';

create or replace function public.list_public_stores()
returns table (
  slug text, name text, segment text, description text, logo_path text, cover_path text,
  neighborhood text, city text, state text, is_open boolean, estimated_minutes integer,
  accepts_delivery boolean, accepts_pickup boolean
)
language sql stable security definer set search_path = '' as $$
  select t.slug, t.name, s.segment, left(s.description, 280), s.logo_path, s.cover_path,
         s.neighborhood, s.city, s.state, private.is_open(t.id), s.estimated_minutes,
         coalesce(s.accepts_delivery, false), coalesce(s.accepts_pickup, false)
    from public.tenants t
    join public.tenant_settings s on s.tenant_id = t.id
   where t.status = 'active'
     and not t.is_test
     and coalesce(s.storefront_published, true)
     and private.has_feature(t.id, 'digital_menu')
     and not exists (select 1 from public.directory_hidden h where h.tenant_id = t.id)
   order by t.name
   limit 500
$$;
comment on function public.list_public_stores() is
  'Descoberta da home pública: lojas ativas, publicadas, com cardápio digital, não de teste e fora de directory_hidden; só campos de vitrine.';
revoke all on function public.list_public_stores() from public;
grant execute on function public.list_public_stores() to anon, authenticated;

insert into public.directory_hidden(tenant_id, reason)
select id, 'Pedido do proprietário: fora da listagem Lojas no ORDENA' from public.tenants where slug = 'morge'
on conflict (tenant_id) do nothing;
