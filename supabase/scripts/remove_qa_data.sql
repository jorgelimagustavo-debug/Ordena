-- =============================================================================
-- ORDENA — Remoção das contas e dados de QA ANTES de abrir para clientes.
-- NÃO é migration. Rode manualmente (SQL Editor ou MCP) depois de revisar a prévia.
--
-- Contas de QA = e-mails @ordena.test, contas criadas pela função admin-test-users
-- (teste-<papel>-<slug>@example.com, metadata is_test) .
-- Remove: estabelecimentos de teste (is_test) e os estabelecimentos cujo dono é conta de QA,
-- depois as próprias contas (perfis, vínculos e papel de plataforma vão em cascata).
-- Proteções: aborta se uma conta de QA for dona de estabelecimento NÃO-teste fora do padrão
-- "qa-loja-%", ou se for membro de estabelecimento real de outra pessoa. Tudo numa transação.
-- =============================================================================
begin;

create temporary table qa_users on commit drop as
  select id, email from auth.users
   where email like '%@ordena.test'
      or (email like 'teste-%@example.com' and coalesce(raw_user_meta_data->>'is_test', '') = 'true');

create temporary table qa_tenants on commit drop as
  select t.id, t.slug, t.is_test from public.tenants t
   where t.is_test or t.owner_user_id in (select id from qa_users);

do $$
declare v_bad text;
begin
  select string_agg(slug, ', ') into v_bad from qa_tenants where not is_test and slug not like 'qa-loja-%';
  if v_bad is not null then
    raise exception 'Abortado: conta de QA é dona de estabelecimento real: %', v_bad;
  end if;
  select string_agg(distinct t.slug, ', ') into v_bad
    from public.tenant_users tu join public.tenants t on t.id = tu.tenant_id
   where tu.user_id in (select id from qa_users) and t.id not in (select id from qa_tenants);
  if v_bad is not null then
    raise exception 'Abortado: conta de QA vinculada a estabelecimento real: % (revogue o vínculo antes)', v_bad;
  end if;
  select string_agg(distinct t.slug, ', ') into v_bad
    from public.tenant_entitlements te join public.tenants t on t.id = te.tenant_id
   where te.granted_by in (select id from qa_users) and t.id not in (select id from qa_tenants);
  if v_bad is not null then
    raise exception 'Abortado: conta de QA concedeu exceção a estabelecimento real: % (reatribua antes)', v_bad;
  end if;
end $$;

-- Prévia do que será removido
select 'conta' tipo, email item from qa_users
union all select 'estabelecimento', slug || case when is_test then ' (teste)' else '' end from qa_tenants
order by 1, 2;

delete from public.tenants where id in (select id from qa_tenants);

-- Referências de auditoria em dados que permanecem (catálogo, configurações): só desvinculam o autor
update public.plan_versions        set created_by = null where created_by in (select id from qa_users);
update public.platform_settings    set updated_by = null where updated_by in (select id from qa_users);
update public.platform_admins      set created_by = null where created_by in (select id from qa_users);
update public.tenant_entitlements  set revoked_by = null where revoked_by in (select id from qa_users);

delete from auth.users where id in (select id from qa_users);

select (select count(*) from auth.users) as contas_restantes,
       (select count(*) from public.tenants) as estabelecimentos_restantes,
       (select count(*) from public.platform_admins) as admins_restantes;

commit;
