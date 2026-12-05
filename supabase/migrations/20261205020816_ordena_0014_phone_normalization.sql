-- =============================================================================
-- ORDENA — Migration 0014: Telefones/WhatsApp sempre no formato internacional
-- Bug encontrado no teste de navegador: WhatsApp da loja salvo sem DDI ("41999990000")
-- gerava link wa.me para outro país. Números brasileiros de 10/11 dígitos recebem "55".
-- =============================================================================
create or replace function private.normalize_phone(p text)
returns text language sql immutable set search_path = '' as $$
  select case when length(d) in (10, 11) then '55' || d else nullif(d, '') end
    from (select regexp_replace(regexp_replace(coalesce(p, ''), '[^0-9]', '', 'g'), '^0+', '') d) x;
$$;

-- Atualizações diretas pela tela de Configurações (RLS) também passam pela normalização.
create or replace function private.tenants_normalize_phones()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.whatsapp := private.normalize_phone(new.whatsapp);
  new.phone := private.normalize_phone(new.phone);
  return new;
end $$;
revoke execute on function private.tenants_normalize_phones() from public, anon, authenticated;
drop trigger if exists tenants_normalize_phones on public.tenants;
create trigger tenants_normalize_phones before insert or update of whatsapp, phone on public.tenants
  for each row execute function private.tenants_normalize_phones();

create or replace function private.couriers_normalize_phone()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.phone := private.normalize_phone(new.phone);
  return new;
end $$;
revoke execute on function private.couriers_normalize_phone() from public, anon, authenticated;
drop trigger if exists couriers_normalize_phone on public.couriers;
create trigger couriers_normalize_phone before insert or update of phone on public.couriers
  for each row execute function private.couriers_normalize_phone();

-- Corrige registros existentes (somente números BR sem DDI; idempotente)
update public.tenants set whatsapp = whatsapp, phone = phone
 where length(whatsapp) in (10, 11) or length(phone) in (10, 11);
update public.couriers set phone = phone where length(phone) in (10, 11);
