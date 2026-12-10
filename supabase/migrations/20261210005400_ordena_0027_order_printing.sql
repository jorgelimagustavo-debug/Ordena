-- =============================================================================
-- ORDENA 0027 — Impressão de pedidos (comanda): preferências por loja.
-- Aditiva: tabela nova, nenhuma linha existente é alterada. Loja sem registro usa o padrão
-- (impressão automática ao confirmar ligada, bobina 80 mm, 1 via). Disponível em todos os planos
-- (sem trava de recurso); leitura por qualquer membro ativo, gravação só com settings.edit em loja não cancelada.
-- =============================================================================
create table public.tenant_print_settings (
  tenant_id              uuid primary key references public.tenants(id) on delete cascade,
  auto_print_on_confirm  boolean  not null default true,
  paper                  text     not null default '80mm' check (paper in ('80mm', '58mm', 'a4')),
  copies                 smallint not null default 1 check (copies between 1 and 3),
  updated_at             timestamptz not null default now(),
  updated_by             uuid default auth.uid()
);
comment on table public.tenant_print_settings is 'Preferências de impressão da comanda por loja (ausente = padrão).';

-- autor e data sempre do servidor (o cliente não escolhe updated_by)
create function private.print_settings_stamp() returns trigger language plpgsql set search_path = '' as $$
begin new.updated_by := auth.uid(); new.updated_at := now(); return new; end $$;
revoke all on function private.print_settings_stamp() from public, anon, authenticated;
create trigger tenant_print_settings_stamp before insert or update on public.tenant_print_settings
  for each row execute function private.print_settings_stamp();

alter table public.tenant_print_settings enable row level security;

create policy tenant_print_settings_select on public.tenant_print_settings for select to authenticated
  using (private.is_tenant_member(tenant_id));
create policy tenant_print_settings_insert on public.tenant_print_settings for insert to authenticated
  with check (private.has_permission(tenant_id, 'settings.edit'));
create policy tenant_print_settings_update on public.tenant_print_settings for update to authenticated
  using (private.has_permission(tenant_id, 'settings.edit'))
  with check (private.has_permission(tenant_id, 'settings.edit'));

revoke all on public.tenant_print_settings from anon, public;
grant select, insert, update on public.tenant_print_settings to authenticated;
