-- =============================================================================
-- ORDENA — Migration 0013: Índices cobrindo chaves estrangeiras
-- (recomendação do Supabase Performance Advisor: lint 0001_unindexed_foreign_keys)
-- =============================================================================
create index if not exists billing_checkouts_plan_version_id_fkey_ix on public.billing_checkouts (plan_version_id);
create index if not exists billing_checkouts_requested_by_fkey_ix on public.billing_checkouts (requested_by);
create index if not exists billing_checkouts_subscription_id_fkey_ix on public.billing_checkouts (subscription_id);
create index if not exists combo_items_tenant_id_product_id_fkey_ix on public.combo_items (tenant_id, product_id);
create index if not exists customer_addresses_tenant_id_zone_id_fkey_ix on public.customer_addresses (tenant_id, zone_id);
create index if not exists customer_interactions_created_by_fkey_ix on public.customer_interactions (created_by);
create index if not exists deliveries_assigned_by_fkey_ix on public.deliveries (assigned_by);
create index if not exists financial_transactions_created_by_fkey_ix on public.financial_transactions (created_by);
create index if not exists order_items_tenant_id_combo_id_fkey_ix on public.order_items (tenant_id, combo_id);
create index if not exists order_items_tenant_id_product_id_fkey_ix on public.order_items (tenant_id, product_id);
create index if not exists orders_created_by_fkey_ix on public.orders (created_by);
create index if not exists orders_tenant_id_coupon_id_fkey_ix on public.orders (tenant_id, coupon_id);
create index if not exists orders_tenant_id_zone_id_fkey_ix on public.orders (tenant_id, zone_id);
create index if not exists permissions_feature_key_fkey_ix on public.permissions (feature_key);
create index if not exists plan_entitlements_feature_key_fkey_ix on public.plan_entitlements (feature_key);
create index if not exists plan_versions_created_by_fkey_ix on public.plan_versions (created_by);
create index if not exists plans_current_version_fk_ix on public.plans (current_version_id);
create index if not exists platform_admins_created_by_fkey_ix on public.platform_admins (created_by);
create index if not exists platform_settings_updated_by_fkey_ix on public.platform_settings (updated_by);
create index if not exists promotions_tenant_id_category_id_fkey_ix on public.promotions (tenant_id, category_id);
create index if not exists promotions_tenant_id_product_id_fkey_ix on public.promotions (tenant_id, product_id);
create index if not exists role_permissions_permission_key_fkey_ix on public.role_permissions (permission_key);
create index if not exists role_permissions_tenant_id_role_id_fkey_ix on public.role_permissions (tenant_id, role_id);
create index if not exists role_templates_permission_key_fkey_ix on public.role_templates (permission_key);
create index if not exists stock_movements_created_by_fkey_ix on public.stock_movements (created_by);
create index if not exists storage_assets_uploaded_by_fkey_ix on public.storage_assets (uploaded_by);
create index if not exists subscription_events_subscription_id_fkey_ix on public.subscription_events (subscription_id);
create index if not exists subscriptions_plan_id_fkey_ix on public.subscriptions (plan_id);
create index if not exists subscriptions_plan_version_id_fkey_ix on public.subscriptions (plan_version_id);
create index if not exists subscriptions_scheduled_plan_version_id_fkey_ix on public.subscriptions (scheduled_plan_version_id);
create index if not exists tenant_entitlements_feature_key_fkey_ix on public.tenant_entitlements (feature_key);
create index if not exists tenant_entitlements_granted_by_fkey_ix on public.tenant_entitlements (granted_by);
create index if not exists tenant_entitlements_revoked_by_fkey_ix on public.tenant_entitlements (revoked_by);
create index if not exists tenant_users_created_by_fkey_ix on public.tenant_users (created_by);
create index if not exists tenant_users_tenant_id_role_id_fkey_ix on public.tenant_users (tenant_id, role_id);
create index if not exists usage_counters_limit_key_fkey_ix on public.usage_counters (limit_key);
