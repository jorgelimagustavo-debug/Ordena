-- Perfil criado automaticamente para cada conta nova do Supabase Auth.
-- Nome próprio do gatilho/função para não colidir com gatilhos já existentes no projeto.
create or replace function private.ordena_handle_new_auth_user()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles(id, full_name, phone)
  values (new.id,
          nullif(trim(coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name', '')), ''),
          nullif(regexp_replace(coalesce(new.raw_user_meta_data->>'phone', ''), '\D', '', 'g'), ''))
  on conflict (id) do nothing;
  return new;
end $$;
revoke execute on function private.ordena_handle_new_auth_user() from public, anon, authenticated;

drop trigger if exists ordena_on_auth_user_created on auth.users;
create trigger ordena_on_auth_user_created after insert on auth.users
  for each row execute function private.ordena_handle_new_auth_user();

-- contas já existentes
insert into public.profiles(id, full_name)
select u.id, nullif(trim(coalesce(u.raw_user_meta_data->>'full_name', u.raw_user_meta_data->>'name', '')), '')
  from auth.users u
on conflict (id) do nothing;
