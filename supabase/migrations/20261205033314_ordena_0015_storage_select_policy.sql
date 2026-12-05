-- =============================================================================
-- ORDENA — Migration 0015: leitura de metadados no Storage para a equipe autorizada
-- O Supabase Storage exige permissão de SELECT em storage.objects para remover ou
-- substituir arquivos. Sem esta política, a remoção de imagens retornava vazio
-- (achado no teste ponta a ponta). O bucket é público para leitura dos arquivos pela
-- URL; esta política só libera listar/remover os metadados da pasta da própria loja.
-- =============================================================================
do $$
begin
  if exists (select 1 from information_schema.tables where table_schema = 'storage' and table_name = 'objects') then
    execute 'drop policy if exists "tenant_public_select" on storage.objects';
    execute $p$
      create policy "tenant_public_select" on storage.objects for select to authenticated
      using (bucket_id = 'tenant-public'
        and (storage.foldername(name))[1] ~ '^[0-9a-f-]{36}$'
        and (private.has_permission(((storage.foldername(name))[1])::uuid, 'products.edit')
             or private.has_permission(((storage.foldername(name))[1])::uuid, 'settings.edit')))
    $p$;
  end if;
end $$;
