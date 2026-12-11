-- =============================================================================
-- ORDENA 0032 — Lojas de QA nunca aparecem na descoberta pública.
-- Algumas suítes E2E criam a loja pelo cadastro real (create_tenant), então ela não nasce marcada como teste
-- e chegou a aparecer na lista durante a bateria de 11/12/2026 (até a limpeza). Todas as lojas de QA usam o
-- prefixo "qa-" (as suítes recusam qualquer outro), então list_public_stores() passa a ignorá-lo.
-- Mudança só na função (mesmas colunas e retorno); nenhuma tabela, dado ou política RLS alterada.
-- =============================================================================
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
     and t.slug not like 'qa-%'
     and coalesce(s.storefront_published, true)
     and private.has_feature(t.id, 'digital_menu')
     and not exists (select 1 from public.directory_hidden h where h.tenant_id = t.id)
   order by t.name
   limit 500
$$;
comment on function public.list_public_stores() is
  'Descoberta pública: lojas ativas, publicadas, com cardápio digital, não de teste, sem prefixo qa- e fora de directory_hidden; só campos de vitrine.';
revoke all on function public.list_public_stores() from public;
grant execute on function public.list_public_stores() to anon, authenticated;
