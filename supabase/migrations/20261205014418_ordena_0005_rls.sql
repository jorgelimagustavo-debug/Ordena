-- =============================================================================
-- ORDENA — Migration 0005: Row Level Security
-- Princípios:
--   * RLS em TODAS as tabelas public. Sem política => sem acesso.
--   * anon não acessa tabelas diretamente: a vitrine usa RPCs que expõem apenas
--     dados públicos (cardápio), nunca dados pessoais.
--   * Leitura de dados operacionais: permissão do funcionário.
--   * Escrita: recurso do plano + permissão do funcionário (private.can_perm).
--   * Platform admins NÃO leem dados operacionais de estabelecimentos reais
--     (LGPD); administram plataforma, planos e assinaturas.
-- =============================================================================

do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
  end loop;
end $$;

-- tenant_id nunca muda (impede mover registros entre estabelecimentos)
create or replace function private.prevent_tenant_change()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.tenant_id is distinct from old.tenant_id then
    raise exception 'tenant_id é imutável' using errcode = '42501';
  end if;
  return new;
end $$;

do $$
declare t text;
begin
  for t in select c.table_name from information_schema.columns c
            join pg_tables p on p.tablename = c.table_name and p.schemaname = 'public'
           where c.table_schema = 'public' and c.column_name = 'tenant_id'
  loop
    execute format('create trigger %I before update on public.%I for each row execute function private.prevent_tenant_change()',
                   t || '_tenant_immutable', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Plataforma
-- ---------------------------------------------------------------------------
create policy platform_admins_select on public.platform_admins for select to authenticated
  using (user_id = (select auth.uid()) or private.is_platform_admin());
create policy platform_admins_owner_write on public.platform_admins for all to authenticated
  using (private.is_platform_owner()) with check (private.is_platform_owner());

create policy profiles_select on public.profiles for select to authenticated
  using (id = (select auth.uid())
         or private.is_platform_admin()
         or exists (select 1 from public.tenant_users me
                      join public.tenant_users other on other.tenant_id = me.tenant_id
                     where me.user_id = (select auth.uid()) and me.status = 'active'
                       and other.user_id = profiles.id
                       and private.has_permission(me.tenant_id, 'employees.view')));
create policy profiles_insert on public.profiles for insert to authenticated
  with check (id = (select auth.uid()));
create policy profiles_update on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

create policy platform_settings_read on public.platform_settings for select to authenticated
  using (private.is_platform_admin());
create policy platform_settings_write on public.platform_settings for update to authenticated
  using (private.is_platform_owner()) with check (private.is_platform_owner());

create policy reserved_slugs_read on public.reserved_slugs for select to authenticated using (true);
create policy reserved_slugs_admin on public.reserved_slugs for all to authenticated
  using (private.is_platform_admin()) with check (private.is_platform_admin());

-- ---------------------------------------------------------------------------
-- Tenants
-- ---------------------------------------------------------------------------
create policy tenants_select on public.tenants for select to authenticated
  using (private.is_tenant_member(id) or private.is_platform_admin());
create policy tenants_update on public.tenants for update to authenticated
  using (private.has_permission(id, 'settings.edit') or private.is_platform_admin())
  with check (private.has_permission(id, 'settings.edit') or private.is_platform_admin());
-- criação: RPC create_tenant / admin_create_tenant. Exclusão: não há (suspensão/cancelamento).

-- Campos sensíveis só pela administração da plataforma
create or replace function private.guard_tenant_update()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if current_setting('ordena.bypass_guard', true) = 'on' then return new; end if;
  if not private.is_platform_admin() then
    if new.status is distinct from old.status or new.is_test is distinct from old.is_test
       or new.owner_user_id is distinct from old.owner_user_id
       or new.status_reason is distinct from old.status_reason then
      raise exception 'Somente a administração da plataforma altera status, titularidade ou modo teste.'
        using errcode = '42501';
    end if;
  end if;
  if new.is_test is distinct from old.is_test then
    raise exception 'O modo teste de um estabelecimento não pode ser alterado após a criação.'
      using errcode = '42501';
  end if;
  return new;
end $$;
create trigger tenants_guard before update on public.tenants
  for each row execute function private.guard_tenant_update();

create policy tenant_settings_select on public.tenant_settings for select to authenticated
  using (private.is_tenant_member(tenant_id));
create policy tenant_settings_update on public.tenant_settings for update to authenticated
  using (private.has_permission(tenant_id, 'settings.edit'))
  with check (private.has_permission(tenant_id, 'settings.edit'));

-- ---------------------------------------------------------------------------
-- Catálogo, planos e versões
-- ---------------------------------------------------------------------------
grant select on public.feature_catalog, public.plans, public.plan_versions, public.plan_entitlements to anon;

create policy feature_catalog_read on public.feature_catalog for select to anon, authenticated using (true);
create policy feature_catalog_admin on public.feature_catalog for all to authenticated
  using (private.is_platform_admin()) with check (private.is_platform_admin());

create policy plans_read_public on public.plans for select to anon, authenticated
  using (is_active and is_public);
create policy plans_read_admin on public.plans for select to authenticated
  using (private.is_platform_admin());
create policy plans_read_subscribed on public.plans for select to authenticated
  using (exists (select 1 from public.subscriptions s where s.plan_id = plans.id
                    and s.is_current and private.is_tenant_member(s.tenant_id)));
create policy plans_admin_write on public.plans for all to authenticated
  using (private.is_platform_admin()) with check (private.is_platform_admin());

create policy plan_versions_read_public on public.plan_versions for select to anon, authenticated
  using (status = 'published' and exists (select 1 from public.plans p where p.id = plan_id
                                              and p.is_active and p.is_public));
create policy plan_versions_read_subscribed on public.plan_versions for select to authenticated
  using (exists (select 1 from public.subscriptions s
                  where (s.plan_version_id = plan_versions.id or s.scheduled_plan_version_id = plan_versions.id)
                    and s.is_current and private.is_tenant_member(s.tenant_id)));
create policy plan_versions_admin on public.plan_versions for all to authenticated
  using (private.is_platform_admin()) with check (private.is_platform_admin());

create policy plan_entitlements_read_public on public.plan_entitlements for select to anon, authenticated
  using (exists (select 1 from public.plan_versions v join public.plans p on p.id = v.plan_id
                  where v.id = plan_version_id and v.status = 'published' and p.is_active and p.is_public));
create policy plan_entitlements_read_subscribed on public.plan_entitlements for select to authenticated
  using (exists (select 1 from public.subscriptions s
                  where s.plan_version_id = plan_entitlements.plan_version_id
                    and s.is_current and private.is_tenant_member(s.tenant_id)));
create policy plan_entitlements_admin on public.plan_entitlements for all to authenticated
  using (private.is_platform_admin()) with check (private.is_platform_admin());

-- ---------------------------------------------------------------------------
-- Assinaturas, cobranças, exceções (escrita somente via RPC/Edge Function)
-- ---------------------------------------------------------------------------
create policy subscriptions_select on public.subscriptions for select to authenticated
  using (private.has_permission(tenant_id, 'subscription.view') or private.is_platform_admin());
create policy subscription_events_select on public.subscription_events for select to authenticated
  using (private.has_permission(tenant_id, 'subscription.view') or private.is_platform_admin());
create policy billing_checkouts_select on public.billing_checkouts for select to authenticated
  using (private.has_permission(tenant_id, 'subscription.view') or private.is_platform_admin());
create policy webhook_events_admin on public.payment_webhook_events for select to authenticated
  using (private.is_platform_admin());
create policy tenant_entitlements_select on public.tenant_entitlements for select to authenticated
  using (private.has_permission(tenant_id, 'subscription.view') or private.is_platform_admin());
create policy usage_counters_select on public.usage_counters for select to authenticated
  using (private.is_tenant_member(tenant_id) or private.is_platform_admin());
create policy audit_logs_select on public.audit_logs for select to authenticated
  using (private.is_platform_admin() or (tenant_id is not null and private.is_tenant_owner(tenant_id)));

-- ---------------------------------------------------------------------------
-- Papéis e equipe
-- ---------------------------------------------------------------------------
create policy permissions_read on public.permissions for select to authenticated using (true);
create policy permissions_admin on public.permissions for all to authenticated
  using (private.is_platform_owner()) with check (private.is_platform_owner());
create policy role_templates_read on public.role_templates for select to authenticated using (true);
create policy role_templates_admin on public.role_templates for all to authenticated
  using (private.is_platform_owner()) with check (private.is_platform_owner());

create policy roles_select on public.roles for select to authenticated
  using (private.is_tenant_member(tenant_id));
-- papéis personalizados: recurso custom_permissions + permissão roles.manage
create policy roles_insert on public.roles for insert to authenticated
  with check (base_role = 'custom' and not is_system and private.can_perm(tenant_id, 'roles.manage'));
create policy roles_update on public.roles for update to authenticated
  using (not is_system and private.can_perm(tenant_id, 'roles.manage'))
  with check (base_role = 'custom' and not is_system and private.can_perm(tenant_id, 'roles.manage'));
create policy roles_delete on public.roles for delete to authenticated
  using (not is_system and private.can_perm(tenant_id, 'roles.manage'));

create policy role_permissions_select on public.role_permissions for select to authenticated
  using (private.is_tenant_member(tenant_id));
create policy role_permissions_write on public.role_permissions for insert to authenticated
  with check (private.can_perm(tenant_id, 'roles.manage')
              and not exists (select 1 from public.roles r where r.id = role_id and r.base_role = 'owner'));
create policy role_permissions_delete on public.role_permissions for delete to authenticated
  using (private.can_perm(tenant_id, 'roles.manage'));

create policy tenant_users_select on public.tenant_users for select to authenticated
  using (user_id = (select auth.uid())
         or private.has_permission(tenant_id, 'employees.view')
         or private.is_platform_admin());
-- escrita somente via RPC (limites, proprietário protegido, auditoria)

-- ---------------------------------------------------------------------------
-- Cardápio
-- ---------------------------------------------------------------------------
create policy categories_select on public.categories for select to authenticated
  using (private.has_permission(tenant_id, 'products.view'));
create policy categories_insert on public.categories for insert to authenticated
  with check (private.can_perm(tenant_id, 'products.create'));
create policy categories_update on public.categories for update to authenticated
  using (private.can_perm(tenant_id, 'products.edit')) with check (private.can_perm(tenant_id, 'products.edit'));
create policy categories_delete on public.categories for delete to authenticated
  using (private.can_perm(tenant_id, 'products.delete'));

create policy products_select on public.products for select to authenticated
  using (private.has_permission(tenant_id, 'products.view') or private.has_permission(tenant_id, 'inventory.view'));
create policy products_insert on public.products for insert to authenticated
  with check (private.can_perm(tenant_id, 'products.create'));
create policy products_update on public.products for update to authenticated
  using (private.can_perm(tenant_id, 'products.edit')) with check (private.can_perm(tenant_id, 'products.edit'));
create policy products_delete on public.products for delete to authenticated
  using (private.can_perm(tenant_id, 'products.delete'));

create policy addon_groups_select on public.product_addon_groups for select to authenticated
  using (private.has_permission(tenant_id, 'products.view'));
create policy addon_groups_write on public.product_addon_groups for all to authenticated
  using (private.can_perm(tenant_id, 'products.edit')) with check (private.can_perm(tenant_id, 'products.edit'));
create policy addons_select on public.product_addons for select to authenticated
  using (private.has_permission(tenant_id, 'products.view'));
create policy addons_write on public.product_addons for all to authenticated
  using (private.can_perm(tenant_id, 'products.edit')) with check (private.can_perm(tenant_id, 'products.edit'));

create policy combos_select on public.combos for select to authenticated
  using (private.has_permission(tenant_id, 'products.view'));
create policy combos_write on public.combos for all to authenticated
  using (private.can_perm(tenant_id, 'combos.manage')) with check (private.can_perm(tenant_id, 'combos.manage'));
create policy combo_items_select on public.combo_items for select to authenticated
  using (private.has_permission(tenant_id, 'products.view'));
create policy combo_items_write on public.combo_items for all to authenticated
  using (private.can_perm(tenant_id, 'combos.manage')) with check (private.can_perm(tenant_id, 'combos.manage'));

create policy promotions_select on public.promotions for select to authenticated
  using (private.has_permission(tenant_id, 'products.view'));
create policy promotions_write on public.promotions for all to authenticated
  using (private.can_perm(tenant_id, 'promotions.manage')) with check (private.can_perm(tenant_id, 'promotions.manage'));

create policy coupons_select on public.coupons for select to authenticated
  using (private.can_perm(tenant_id, 'coupons.view'));
create policy coupons_write on public.coupons for all to authenticated
  using (private.can_perm(tenant_id, 'coupons.manage')) with check (private.can_perm(tenant_id, 'coupons.manage'));

create policy delivery_zones_select on public.delivery_zones for select to authenticated
  using (private.is_tenant_member(tenant_id));
create policy delivery_zones_write on public.delivery_zones for all to authenticated
  using (private.has_permission(tenant_id, 'settings.edit')) with check (private.has_permission(tenant_id, 'settings.edit'));

create policy stock_select on public.stock_movements for select to authenticated
  using (private.can_perm(tenant_id, 'inventory.view'));
create policy stock_insert on public.stock_movements for insert to authenticated
  with check (private.can_perm(tenant_id, 'inventory.manage') and reason in ('purchase','adjustment','loss'));

-- ---------------------------------------------------------------------------
-- Clientes e CRM (dados pessoais — LGPD)
-- ---------------------------------------------------------------------------
create policy customers_select on public.customers for select to authenticated
  using (private.can_perm(tenant_id, 'customers.view'));
create policy customers_insert on public.customers for insert to authenticated
  with check (private.can_perm(tenant_id, 'customers.create'));
create policy customers_update on public.customers for update to authenticated
  using (private.can_perm(tenant_id, 'customers.edit')) with check (private.can_perm(tenant_id, 'customers.edit'));
create policy customers_delete on public.customers for delete to authenticated
  using (private.can_perm(tenant_id, 'customers.delete'));

create policy customer_addresses_select on public.customer_addresses for select to authenticated
  using (private.can_perm(tenant_id, 'customers.view'));
create policy customer_addresses_write on public.customer_addresses for all to authenticated
  using (private.can_perm(tenant_id, 'customers.edit')) with check (private.can_perm(tenant_id, 'customers.edit'));

create policy interactions_select on public.customer_interactions for select to authenticated
  using (private.can_perm(tenant_id, 'crm.view'));
create policy interactions_insert on public.customer_interactions for insert to authenticated
  with check (private.can_perm(tenant_id, 'crm.edit') and created_by = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- Entregas
-- ---------------------------------------------------------------------------
create policy couriers_select on public.couriers for select to authenticated
  using (private.has_permission(tenant_id, 'deliveries.view')
         or tenant_user_id = private.member_id(tenant_id));
create policy couriers_write on public.couriers for all to authenticated
  using (private.can_perm(tenant_id, 'couriers.manage')) with check (private.can_perm(tenant_id, 'couriers.manage'));

create policy deliveries_select on public.deliveries for select to authenticated
  using (private.can_perm(tenant_id, 'deliveries.view')
         or exists (select 1 from public.couriers c
                     where c.id = deliveries.courier_id and c.tenant_id = deliveries.tenant_id
                       and c.tenant_user_id = private.member_id(deliveries.tenant_id)));
-- escrita via RPC (assign_delivery / courier_update_delivery)

-- ---------------------------------------------------------------------------
-- Pedidos (criação e mudança de status somente via RPC)
-- ---------------------------------------------------------------------------
create policy orders_select on public.orders for select to authenticated
  using (private.has_permission(tenant_id, 'orders.view'));
create policy order_items_select on public.order_items for select to authenticated
  using (private.has_permission(tenant_id, 'orders.view') or private.has_permission(tenant_id, 'kitchen.view'));
create policy order_history_select on public.order_status_history for select to authenticated
  using (private.has_permission(tenant_id, 'orders.view') or private.has_permission(tenant_id, 'kitchen.view'));

-- ---------------------------------------------------------------------------
-- Financeiro do estabelecimento
-- ---------------------------------------------------------------------------
create policy financial_select on public.financial_transactions for select to authenticated
  using (private.can_perm(tenant_id, 'financial.view'));
create policy financial_insert on public.financial_transactions for insert to authenticated
  with check (private.can_perm(tenant_id, 'financial.create') and order_id is null
              and created_by = (select auth.uid())
              and (status <> 'confirmed' or private.has_permission(tenant_id, 'financial.confirm')));
create policy financial_update on public.financial_transactions for update to authenticated
  using (private.can_perm(tenant_id, 'financial.edit') and order_id is null)
  with check (private.can_perm(tenant_id, 'financial.edit') and order_id is null
              and (status <> 'confirmed' or private.has_permission(tenant_id, 'financial.confirm')));
create policy financial_delete on public.financial_transactions for delete to authenticated
  using (private.can_perm(tenant_id, 'financial.delete') and order_id is null);

-- ---------------------------------------------------------------------------
-- Arquivos
-- ---------------------------------------------------------------------------
create policy storage_assets_select on public.storage_assets for select to authenticated
  using (private.is_tenant_member(tenant_id));
create policy storage_assets_insert on public.storage_assets for insert to authenticated
  with check (private.has_permission(tenant_id, 'products.edit') or private.has_permission(tenant_id, 'settings.edit'));
create policy storage_assets_delete on public.storage_assets for delete to authenticated
  using (private.has_permission(tenant_id, 'products.edit') or private.has_permission(tenant_id, 'settings.edit'));
