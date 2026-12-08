-- Rotas de autenticação que não podem virar endereço de loja (/:slug).
insert into public.reserved_slugs(slug) values
  ('redefinir-senha'),('recuperar-senha'),('pedido')
on conflict (slug) do nothing;
