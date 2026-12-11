-- =============================================================================
-- ORDENA 0029 — Descoberta de lojas na home pública (Fase H). Migração ADITIVA:
--   * nova função somente-leitura public.list_public_stores();
--   * 'para-lojistas' e 'lojas' entram nos endereços reservados (rotas do site).
-- Nenhuma tabela, coluna, política de RLS ou dado de loja é alterado.
--
-- Lista só lojas que já estão abertas ao público pelo link próprio (mesmas condições de get_storefront):
-- ativas, com cardápio digital no plano, publicadas (fora do assistente de criação) — e, além disso, NÃO de teste.
-- Devolve só campos de vitrine que a página da loja já mostra a qualquer visitante. Nada de telefone, e-mail,
-- documento, endereço completo, dono, plano, pedidos ou clientes. "Aberto agora" vem de private.is_open,
-- a mesma regra do cardápio. Não existem (e não são inventados) nota, avaliações ou distância.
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
     and coalesce(s.storefront_published, true)
     and private.has_feature(t.id, 'digital_menu')
   order by t.name
   limit 500
$$;

comment on function public.list_public_stores() is
  'Descoberta da home pública: lojas ativas, publicadas, com cardápio digital e não de teste; só campos de vitrine.';

revoke all on function public.list_public_stores() from public;
grant execute on function public.list_public_stores() to anon, authenticated;

insert into public.reserved_slugs(slug) values ('para-lojistas'), ('lojas') on conflict (slug) do nothing;
