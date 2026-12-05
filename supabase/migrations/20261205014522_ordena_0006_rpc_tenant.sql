-- =============================================================================
-- ORDENA — Migration 0006: Provisionamento de tenants, equipe e papéis
-- =============================================================================

create or replace function private.setting(p_key text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select value from public.platform_settings where key = p_key;
$$;

create or replace function private.normalize_phone(p text)
returns text language sql immutable set search_path = '' as $$
  select nullif(regexp_replace(coalesce(p,''), '[^0-9]', '', 'g'), '');
$$;

create or replace function public.check_slug_available(p_slug text)
returns boolean language sql stable security definer set search_path = '' as $$
  select p_slug ~ '^[a-z0-9](?:[a-z0-9-]{1,46}[a-z0-9])$'
     and not exists (select 1 from public.tenants where slug = p_slug)
     and not exists (select 1 from public.reserved_slugs where slug = p_slug);
$$;

-- Assinatura inicial: período de teste se a versão tiver trial, senão "incomplete"
-- (aguardando pagamento). Nunca ativa plano pago sem pagamento ou autorização.
create or replace function private.start_subscription(
  p_tenant uuid, p_version uuid, p_cycle text, p_actor uuid, p_simulation boolean)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_ver public.plan_versions;
  v_sub uuid;
  v_status text;
begin
  select * into v_ver from public.plan_versions where id = p_version;
  if v_ver.id is null or v_ver.status <> 'published' then
    raise exception 'Versão de plano inválida para contratação' using errcode = 'P0001';
  end if;
  v_status := case when v_ver.trial_days > 0 then 'trialing' else 'incomplete' end;
  insert into public.subscriptions(tenant_id, plan_id, plan_version_id, status, billing_cycle,
         contracted_price, currency, trial_ends_at, provider)
  values (p_tenant, v_ver.plan_id, v_ver.id, v_status, p_cycle,
          private.version_price(v_ver.id, p_cycle),
          v_ver.currency,
          case when v_status = 'trialing' then now() + make_interval(days => v_ver.trial_days) end,
          case when p_simulation then 'simulator' else 'manual' end)
  returning id into v_sub;
  insert into public.subscription_events(subscription_id, tenant_id, type, to_status, payload, actor_user_id, is_simulation)
  values (v_sub, p_tenant, case when v_status = 'trialing' then 'trial_started' else 'created' end, v_status,
          jsonb_build_object('plan_version_id', p_version, 'billing_cycle', p_cycle, 'trial_days', v_ver.trial_days),
          p_actor, p_simulation);
  return v_sub;
end $$;

create or replace function private.provision_tenant(
  p_name text, p_slug text, p_owner uuid, p_plan_code text, p_whatsapp text, p_is_test boolean)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_tenant uuid;
  v_owner_role uuid;
  v_role uuid;
  v_version uuid;
  r record;
begin
  if not public.check_slug_available(p_slug) then
    raise exception 'Endereço (slug) indisponível: %', p_slug using errcode = '23505';
  end if;
  select p.current_version_id into v_version from public.plans p
   where p.code = p_plan_code and p.is_active and (p.is_public or p_is_test);
  if v_version is null then
    raise exception 'Plano indisponível: %', p_plan_code using errcode = 'P0001';
  end if;

  insert into public.tenants(name, slug, owner_user_id, whatsapp, is_test)
  values (trim(p_name), p_slug, p_owner, private.normalize_phone(p_whatsapp), p_is_test)
  returning id into v_tenant;
  insert into public.tenant_settings(tenant_id) values (v_tenant);
  insert into public.tenant_order_counters(tenant_id) values (v_tenant);

  insert into public.roles(tenant_id, key, name, description, base_role, is_system)
  values (v_tenant, 'owner', 'Proprietário', 'Acesso total conforme o plano', 'owner', true)
  returning id into v_owner_role;

  for r in select * from (values
      ('manager','Gerente','Gestão operacional e administrativa'),
      ('attendant','Atendente','Pedidos, clientes e atendimento'),
      ('kitchen','Cozinha','Fila de produção'),
      ('courier','Entregador','Somente as próprias entregas')) as t(k, n, d)
  loop
    insert into public.roles(tenant_id, key, name, description, base_role, is_system)
    values (v_tenant, r.k, r.n, r.d, r.k, true) returning id into v_role;
    insert into public.role_permissions(role_id, tenant_id, permission_key)
    select v_role, v_tenant, permission_key from public.role_templates where base_role = r.k;
  end loop;

  insert into public.tenant_users(tenant_id, user_id, role_id, is_owner, created_by, display_name)
  values (v_tenant, p_owner, v_owner_role, true, auth.uid(),
          (select full_name from public.profiles where id = p_owner));

  perform private.start_subscription(v_tenant, v_version, 'monthly', auth.uid(), p_is_test);
  return v_tenant;
end $$;

-- Cadastro self-service de estabelecimento (o usuário vira proprietário)
create or replace function public.create_tenant(p_name text, p_slug text, p_whatsapp text default null,
                                                p_plan_code text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_count int;
  v_max int := coalesce((private.setting('max_tenants_per_owner'))::text::int, 1);
begin
  if v_uid is null then raise exception 'Autenticação necessária' using errcode = '42501'; end if;
  select count(*) into v_count from public.tenants where owner_user_id = v_uid and not is_test;
  if v_count >= v_max and not private.is_platform_admin() then
    raise exception 'Limite de estabelecimentos por conta atingido (%).', v_max using errcode = 'P0402';
  end if;
  insert into public.profiles(id) values (v_uid) on conflict do nothing;
  return private.provision_tenant(p_name, lower(p_slug), v_uid,
           coalesce(p_plan_code, private.setting('signup_plan_code') #>> '{}', 'basic'),
           p_whatsapp, false);
end $$;

-- ---------------------------------------------------------------------------
-- Equipe
-- ---------------------------------------------------------------------------
-- Adiciona uma conta existente (cadastrada) à equipe. Contas novas são convidadas
-- pela Edge Function "staff-invite", que em seguida chama esta mesma função.
create or replace function public.add_member(p_tenant uuid, p_email text, p_role_id uuid,
                                             p_display_name text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid;
  v_role public.roles;
  v_id uuid;
begin
  perform private.require_can(p_tenant, 'employees.manage');
  select * into v_role from public.roles where id = p_role_id and tenant_id = p_tenant;
  if v_role.id is null then raise exception 'Papel inválido' using errcode = '22023'; end if;
  if v_role.base_role = 'owner' then
    raise exception 'O papel de proprietário não pode ser atribuído' using errcode = '42501';
  end if;
  select id into v_user from auth.users where lower(email) = lower(trim(p_email));
  if v_user is null then
    raise exception 'Nenhuma conta encontrada para este e-mail. Envie um convite.'
      using errcode = 'P0002', detail = '{"code":"user_not_found"}';
  end if;
  insert into public.tenant_users(tenant_id, user_id, role_id, display_name, created_by)
  values (p_tenant, v_user, p_role_id, p_display_name, auth.uid())
  on conflict (tenant_id, user_id) do update
     set role_id = excluded.role_id, status = 'active', revoked_at = null,
         display_name = coalesce(excluded.display_name, public.tenant_users.display_name)
   where not public.tenant_users.is_owner
  returning id into v_id;
  if v_id is null then raise exception 'Não é possível alterar o proprietário' using errcode = '42501'; end if;
  return v_id;
end $$;

create or replace function public.update_member(p_member uuid, p_role_id uuid default null,
                                                p_status text default null, p_display_name text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_m public.tenant_users;
  v_role public.roles;
begin
  select * into v_m from public.tenant_users where id = p_member;
  if v_m.id is null then raise exception 'Membro não encontrado' using errcode = 'P0002'; end if;
  perform private.require_can(v_m.tenant_id, 'employees.manage');
  if v_m.is_owner then raise exception 'O proprietário não pode ser alterado aqui' using errcode = '42501'; end if;
  if v_m.user_id = auth.uid() then raise exception 'Você não pode alterar o próprio acesso' using errcode = '42501'; end if;
  if p_role_id is not null then
    select * into v_role from public.roles where id = p_role_id and tenant_id = v_m.tenant_id;
    if v_role.id is null or v_role.base_role = 'owner' then
      raise exception 'Papel inválido' using errcode = '22023';
    end if;
  end if;
  if p_status is not null and p_status not in ('active','revoked') then
    raise exception 'Status inválido' using errcode = '22023';
  end if;
  update public.tenant_users set
    role_id = coalesce(p_role_id, role_id),
    status = coalesce(p_status, status),
    revoked_at = case when p_status = 'revoked' then now() when p_status = 'active' then null else revoked_at end,
    display_name = coalesce(p_display_name, display_name)
  where id = p_member;
end $$;

-- Substitui as permissões de um papel (requer recurso custom_permissions + roles.manage)
create or replace function public.set_role_permissions(p_role uuid, p_permissions text[])
returns void language plpgsql security definer set search_path = '' as $$
declare v_role public.roles;
begin
  select * into v_role from public.roles where id = p_role;
  if v_role.id is null then raise exception 'Papel não encontrado' using errcode = 'P0002'; end if;
  perform private.require_can(v_role.tenant_id, 'roles.manage');
  if v_role.base_role = 'owner' then
    raise exception 'As permissões do proprietário não são editáveis' using errcode = '42501';
  end if;
  if exists (select 1 from unnest(p_permissions) k where k not in (select key from public.permissions)) then
    raise exception 'Permissão desconhecida' using errcode = '22023';
  end if;
  delete from public.role_permissions where role_id = p_role;
  insert into public.role_permissions(role_id, tenant_id, permission_key)
  select p_role, v_role.tenant_id, k from unnest(p_permissions) k group by k;
end $$;

-- Entregador com login: vincula membro (papel courier) a um cadastro de entregador
create or replace function public.upsert_courier(p_tenant uuid, p_id uuid, p_name text, p_phone text,
                                                 p_vehicle text, p_member uuid, p_active boolean)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  perform private.require_can(p_tenant, 'couriers.manage');
  if p_member is not null and not exists (
      select 1 from public.tenant_users tu join public.roles r on r.id = tu.role_id
       where tu.id = p_member and tu.tenant_id = p_tenant and tu.status = 'active'
         and (r.base_role = 'courier' or exists (select 1 from public.role_permissions rp
                where rp.role_id = r.id and rp.permission_key = 'deliveries.update_own'))) then
    raise exception 'O login vinculado precisa ser um membro ativo com papel de entregador' using errcode = '22023';
  end if;
  if p_id is null then
    insert into public.couriers(tenant_id, name, phone, vehicle, tenant_user_id, is_active)
    values (p_tenant, p_name, private.normalize_phone(p_phone), p_vehicle, p_member, coalesce(p_active, true))
    returning id into v_id;
  else
    update public.couriers set name = p_name, phone = private.normalize_phone(p_phone), vehicle = p_vehicle,
           tenant_user_id = p_member, is_active = coalesce(p_active, is_active)
     where id = p_id and tenant_id = p_tenant returning id into v_id;
    if v_id is null then raise exception 'Entregador não encontrado' using errcode = 'P0002'; end if;
  end if;
  return v_id;
end $$;

revoke all on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated, service_role;
grant execute on function private.has_feature(uuid, text) to anon;
