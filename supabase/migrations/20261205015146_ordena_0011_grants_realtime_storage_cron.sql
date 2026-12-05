-- =============================================================================
-- ORDENA — Migration 0011: Grants de RPC, Realtime, Storage e agendamentos
-- =============================================================================

-- RPCs: por padrão, nada é executável por anon. Libera somente a vitrine.
revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated, service_role;
grant execute on function public.check_slug_available(text) to anon;
grant execute on function public.get_storefront(text) to anon;
grant execute on function public.quote_order(text, jsonb, text, uuid, text) to anon;
grant execute on function public.place_order(text, text, text, text, text, jsonb, jsonb, uuid, numeric, text, text) to anon;
grant execute on function public.get_order_public(uuid) to anon;
grant execute on function public.mark_whatsapp_opened(uuid) to anon;

-- Funções exclusivas de backend (Edge Functions com service_role)
revoke execute on function public.service_add_test_member(uuid, uuid, text, text) from authenticated;
revoke execute on function public.service_add_member(uuid, uuid, uuid, uuid, text) from authenticated;

-- Funções futuras criadas no schema public também não ficam abertas para anon
alter default privileges in schema public revoke execute on functions from public, anon;

-- Webhook/checkout: Edge Functions chamam estas wrappers com service_role
create or replace function public.service_apply_checkout(p_checkout uuid, p_status text, p_provider_payment_id text,
                                                         p_amount numeric, p_raw jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if p_status = 'approved' then
    return private.apply_checkout_approved(p_checkout, p_provider_payment_id, p_amount, p_raw);
  elsif p_status in ('rejected','cancelled','refunded') then
    perform private.apply_checkout_failed(p_checkout, p_status, p_raw);
    return jsonb_build_object('status', p_status);
  end if;
  return jsonb_build_object('status', 'ignored');
end $$;
revoke execute on function public.service_apply_checkout(uuid, text, text, numeric, jsonb) from public, anon, authenticated;
grant execute on function public.service_apply_checkout(uuid, text, text, numeric, jsonb) to service_role;

create or replace function public.service_process_subscriptions()
returns int language sql security definer set search_path = '' as $$
  select private.process_subscriptions(null);
$$;
revoke execute on function public.service_process_subscriptions() from public, anon, authenticated;
grant execute on function public.service_process_subscriptions() to service_role;

-- Realtime ---------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.orders, public.order_status_history, public.deliveries;
  end if;
end $$;

-- Storage (somente quando o schema do Supabase Storage existir) ---------------
do $$
begin
  if exists (select 1 from information_schema.tables where table_schema = 'storage' and table_name = 'buckets') then
    insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
    values ('tenant-public', 'tenant-public', true, 5242880,
            array['image/png','image/jpeg','image/webp','image/avif'])
    on conflict (id) do nothing;

    execute $p$
      create policy "tenant_public_insert" on storage.objects for insert to authenticated
      with check (bucket_id = 'tenant-public'
        and (storage.foldername(name))[1] ~ '^[0-9a-f-]{36}$'
        and (private.has_permission(((storage.foldername(name))[1])::uuid, 'products.edit')
             or private.has_permission(((storage.foldername(name))[1])::uuid, 'settings.edit')))
    $p$;
    execute $p$
      create policy "tenant_public_update" on storage.objects for update to authenticated
      using (bucket_id = 'tenant-public'
        and (storage.foldername(name))[1] ~ '^[0-9a-f-]{36}$'
        and (private.has_permission(((storage.foldername(name))[1])::uuid, 'products.edit')
             or private.has_permission(((storage.foldername(name))[1])::uuid, 'settings.edit')))
    $p$;
    execute $p$
      create policy "tenant_public_delete" on storage.objects for delete to authenticated
      using (bucket_id = 'tenant-public'
        and (storage.foldername(name))[1] ~ '^[0-9a-f-]{36}$'
        and (private.has_permission(((storage.foldername(name))[1])::uuid, 'products.edit')
             or private.has_permission(((storage.foldername(name))[1])::uuid, 'settings.edit')))
    $p$;
  end if;
end $$;

-- Agendamento do ciclo de vida das assinaturas (pg_cron, quando disponível) ---
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    begin
      create extension if not exists pg_cron;
      perform cron.schedule('ordena_process_subscriptions', '*/15 * * * *',
                            'select private.process_subscriptions(null)');
    exception when others then
      raise notice 'pg_cron indisponível: %', sqlerrm;
    end;
  end if;
end $$;
