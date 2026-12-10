-- ORDENA 0028 — tenant_print_settings: só os privilégios usados (o padrão do Supabase concede ALL a authenticated).
revoke all on public.tenant_print_settings from authenticated;
grant select, insert, update on public.tenant_print_settings to authenticated;
