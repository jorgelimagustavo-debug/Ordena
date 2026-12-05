# Esquema do banco

Migrations em `supabase/migrations` (aplicar em ordem). Testes em `supabase/tests`.

## Plataforma e planos
| Tabela | Função |
|---|---|
| `platform_admins` | Administradores da plataforma (`platform_owner` / `platform_admin`) |
| `profiles` | Perfil de cada conta (criado por gatilho no cadastro) |
| `platform_settings` | Regras globais: `grace_days`, `max_tenants_per_owner`, `signup_plan_code`, `order_rate_limit_per_phone` |
| `reserved_slugs` | Endereços de loja proibidos |
| `feature_catalog` | Catálogo de recursos (`feature`) e limites (`limit`) com chave estável |
| `plans` | Plano comercial (código, nome, ativo, público, versão à venda) |
| `plan_versions` | Versão com preço, desconto anual, promoção, dias de teste. `draft → published → archived`; publicada é imutável |
| `plan_entitlements` | Matriz versão × recurso: `enabled`, `limit_value` (nulo = ilimitado), `config` |
| `subscriptions` | Assinatura do estabelecimento: versão e preço contratados, ciclo, datas, mudança agendada, `is_current` |
| `subscription_events` | Histórico da assinatura |
| `billing_checkouts` | Cobranças (pendente → aprovada/recusada/expirada), idempotentes |
| `payment_webhook_events` | Eventos recebidos do gateway (deduplicados por `provider + event_key`) |
| `tenant_entitlements` | Exceções administrativas com motivo, início, fim e revogação |
| `usage_counters` | Uso atual de cada limite, mantido por gatilhos |
| `audit_logs` | Auditoria de alterações e ações administrativas |

## Estabelecimento e equipe
`tenants`, `tenant_settings`, `permissions` (com `feature_key`), `roles`, `role_permissions`, `role_templates`, `tenant_users`.

## Operação
`categories`, `products`, `product_addon_groups`, `product_addons`, `combos`, `combo_items`, `promotions`, `coupons`,
`delivery_zones`, `customers`, `customer_addresses`, `customer_interactions`, `couriers`, `tenant_order_counters`,
`orders` (com `public_token`), `order_items`, `order_status_history`, `deliveries`, `financial_transactions`,
`stock_movements`, `storage_assets`.

## Integridade entre estabelecimentos
- Chaves estrangeiras compostas `(tenant_id, id)`: um registro não consegue apontar para dado de outro estabelecimento.
- Gatilho `prevent_tenant_change` em toda tabela com `tenant_id`.
- Gatilhos de limite (produtos, categorias, funcionários, entregadores) com bloqueio de linha em `usage_counters`.

## Gatilhos de negócio
- Pedido pago → receita confirmada (estorno cancela a receita).
- Mudança de status → `order_status_history` (Realtime).
- Pedido confirmado → baixa de estoque; cancelado → devolução (só com `inventory_management`).
- Estatísticas do cliente atualizadas a cada pedido.

## Funções públicas (RPC)
- Loja (anônimo): `get_storefront`, `quote_order`, `place_order`, `get_order_public`, `mark_whatsapp_opened`.
- Estabelecimento: `create_tenant`, `add_member`, `update_member`, `set_role_permissions`, `upsert_courier`,
  `create_manual_order`, `update_order_status`, `set_order_payment`, `kitchen_queue`, `assign_delivery`,
  `courier_my_deliveries`, `courier_update_delivery`, `dashboard_summary`, `report_sales`, `analytics_overview`,
  `crm_segments`, `customer_detail`, `financial_summary`, `confirm_financial_transaction`.
- Assinatura: `quote_plan_change`, `request_plan_change`, `request_renewal`, `cancel_subscription`,
  `undo_scheduled_change`, `get_subscription_overview`, `get_my_entitlements`, `get_my_permissions`, `get_my_context`.
- MASTER: `admin_*` (todas exigem motivo e geram auditoria). Simulador: `sim_*` (somente estabelecimentos de teste).
- Serviço (só `service_role`): `service_apply_checkout`, `service_process_subscriptions`, `service_add_member`, `service_add_test_member`.
