-- =============================================================================
-- ORDENA 0030 — Fase H.5: "Pedidos neste aparelho" em /pedidos. Migração ADITIVA (só dados):
-- reserva o endereço 'pedidos' para nenhuma loja usá-lo (mesmo tratamento de 'pedido', 'lojas' e 'para-lojistas').
-- Nenhuma tabela, coluna, função ou política de RLS é alterada. Nenhuma loja usa esse endereço hoje.
-- =============================================================================
insert into public.reserved_slugs(slug) values ('pedidos') on conflict (slug) do nothing;
