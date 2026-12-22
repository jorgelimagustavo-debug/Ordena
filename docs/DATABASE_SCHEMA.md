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
`orders` (com `public_token`), `order_items`, `order_status_history`, `deliveries`, `delivery_runs`, `financial_transactions`,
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

## Despacho em Lote (migração 0036, em produção)
- `delivery_runs`: uma saída de um entregador. `status` `open` (em montagem) → `dispatched` (na rua) → `closed` (encerrada sozinha quando nenhuma parada segue pendente); `open` → `cancelled`. `created_by`, `created_at`, `dispatched_at`, `closed_at`. Índices únicos: no máximo uma saída `open` e uma `dispatched` por entregador. RLS: leitura com `deliveries.view` ou pelo próprio entregador; sem política de escrita.
- `deliveries` (já existia) ganhou `run_id`, `run_position` (1–99) e `checked_at`. Continua uma entrega por pedido (`unique (tenant_id, order_id)`), o que impede um pedido em dois lotes.
- Gatilhos: `deliveries_run_detach` (reatribuição tira da saída; impede "Peguei o pedido" avulso em saída em montagem) e `deliveries_run_close` (encerra a saída).
- RPCs: loja (`deliveries.manage`) `create_delivery_run`, `delivery_run_add`, `delivery_run_remove`, `delivery_run_reorder`, `cancel_delivery_run`; entregador (`deliveries.update_own`) `courier_my_runs`, `courier_check_code`, `dispatch_delivery_run`. Privadas: `dispatch_check_digit`, `dispatch_code`, `parse_dispatch_code`.
- Correspondência com a especificação: `delivery_batches` = `delivery_runs`; `delivery_batch_orders` = `deliveries` com `run_id`; `establishment_id` = `tenant_id`.
- 0037 (escrita e testada localmente; aplicação em produção aguarda aprovação):
  - `delivery_runs`: `seq`/`code` (LOTE-0001 por loja), `dispatched_by`, `dispatch_channel`, `updated_at`; estado `partial` (parada não entregue sem resolução);
  - `deliveries`: `occurrence`, `occurrence_at`;
  - `delivery_run_events` (histórico, RLS só leitura) e `delivery_dispatch_settings` (capacidade por loja);
  - RPCs `store_dispatch_run`, `delivery_run_set_courier`, `courier_report_occurrence`, `resolve_run_stop` (`retry`/`return`/`cancel`), `log_run_notice`, `delivery_runs_summary`, `get/set_dispatch_settings`;
  - gatilho `orders_run_recheck`.
  Ver `DESPACHO_EM_LOTE.md`.

## CONNECT CRM (migração 0038, aditiva, em produção)
- `customers.birth_date` (opcional, ≥ 1900-01-01).
- `crm_campaigns`:
  - colunas: `name`, `description`, `audience` (11 públicos), `audience_params` jsonb, `message` (até 1000), `coupon_id` (FK composta, `set null`), `status` (`draft`/`active`/`finished`/`archived`), `created_by`;
  - auditoria por gatilho.
- `crm_settings` (uma linha por loja):
  - colunas: `inactive_days`, `new_days`, `recovery_windows[]`, `frequent_min_orders`, `frequent_max_gap_days`, `at_risk_factor`, `high_ticket_min`, `vip_tiers` jsonb (validado por `private.crm_valid_tiers`), `updated_by`;
  - auditoria por gatilho.
- `customer_interactions`: + `campaign_id`, `coupon_id` (FKs compostas `set null`); tipos + `coupon`, `birthday`, `profile`.
- Permissões novas (recurso `crm`): `crm.history`, `crm.campaigns`, `crm.settings`, `crm.export`.
- RPCs:
  - `crm_dataset`, `crm_period`, `crm_customer_profile`, `crm_product_buyers`, `crm_campaign_results`, `crm_save_customer`, `crm_log_export`;
  - privadas: `crm_phone`, `crm_phone_key`, `crm_period_stats`, `crm_valid_tiers`.
- RLS: ativa nas duas tabelas novas desde a criação. Leitura com `crm.view`; escrita com `crm.campaigns` e `crm.settings`.

## Contas a pagar (migração 0040, aditiva, local — ainda não aplicada em produção)
- `payroll_payees`:
  - colunas: `tenant_user_id` ou `courier_id` (no máximo um; únicos por loja), `name` (2 a 80), `job_title` (`courier`/`cook`/`attendant`/`manager`/`waiter`), `notes`, `is_active`;
  - FKs compostas com `set null`.
- `payable_rules`:
  - colunas: `kind` (`expense`/`payroll`, com `payee_id` só em `payroll`), `category`, `description`, `supplier`, `amount`, `frequency` (`once`/`weekly`/`biweekly`/`monthly`/`yearly`), `day_of_month` (só mensal), `start_date`, `end_date`, `payment_method`, `notes`, `is_active`;
  - `created_on`: dia em que a regra foi criada, no fuso da loja.
- `payables`:
  - colunas: uma linha por vencimento, `unique (rule_id, competence)`; `due_date`, `amount`, `is_adjusted`, `status` (`pending`/`paid`/`cancelled`), `paid_at`/`paid_by`, `payment_method`;
  - `financial_transaction_id` aponta a despesa criada na baixa.
- Permissões novas (recurso `financial_management`): `payables.view`, `payables.manage`, `payables.confirm`.
- RPCs:
  - `payables_overview`, `payables_reminders`, `payables_save_rule`, `payables_save_payee`, `payables_update_bill`, `payables_pay`, `payables_reopen`, `payables_cancel`;
  - privadas: `tenant_today`, `payables_dates`, `payables_generate`, `payables_generate_all`, `payables_drop_future`, `payee_display_name`.
- Tarefa pg_cron `ordena_payables_generate`, diária às 03:17 UTC, só quando o pg_cron existe.
- RLS: ativa nas três tabelas desde a criação. Só leitura, com `payables.view`; escrita só pelas funções. Detalhes em `docs/ACCOUNTS_PAYABLE.md`.
- `payables_settings` (0041): uma linha por loja, `remind_days` (0 a 15; sem linha = 3) = antecedência do aviso. RLS só de leitura (`payables.view`); escrita só por `payables_save_settings` (`payables.manage`); privada `payables_remind_days`. `payables_reminders` e `payables_overview` passam a devolver o aviso antecipado (`soon_*`).

## Programa de pontos (migração 0039, aditiva, em produção)
- `loyalty_settings` (uma linha por loja): `enabled` (padrão false), `points_per_real` numeric(8,2) de 0 a 100, `min_order_value`, `enabled_at`, `updated_by`. Auditoria por gatilho.
- `loyalty_rewards`:
  - colunas: `name` (2 a 60), `description` (até 200), `cost_points` (1 a 1.000.000), `kind` (`fixed`/`percent`/`free_delivery`/`gift`), `value`, `min_order_value`, `valid_days` (1 a 365), `is_active`, `sort_order`;
  - auditoria por gatilho.
- `loyalty_ledger`:
  - colunas: `kind` (`earn`/`reverse`/`redeem`/`refund`/`adjust`), `points` (≠ 0, sinal conferido pelo tipo), `order_id`, `reward_id`, `coupon_id`, `redemption_id`, `reward_name`, `note`, `created_by`;
  - FKs compostas `(tenant_id, …)`: cliente em cascata, demais `set null`;
  - índices únicos parciais: um `earn` e um `reverse` por pedido, um `refund` por resgate.
- Gatilho `orders_loyalty` (AFTER UPDATE OF status em `orders`): credita ao virar `delivered` e estorna ao sair.
- Permissões novas (recurso `crm`): `loyalty.view`, `loyalty.redeem`, `loyalty.manage`, `loyalty.adjust`.
- RPCs:
  - `loyalty_overview`, `loyalty_save_settings`, `loyalty_save_reward`, `loyalty_customer`, `loyalty_redeem`, `loyalty_cancel_redemption`, `loyalty_adjust`;
  - privadas: `loyalty_points_for`, `loyalty_balance`, `loyalty_on_order_status`.
- RLS: ativa nas três tabelas desde a criação. Só leitura, com `loyalty.view`; escrita só pelas funções.

## ORDENA Comandas (migração 0042, aditiva, publicada em 19/12/2026)
Detalhes em `docs/COMANDAS.md`.
- `dining_sectors` (nova): setores do salão, nome único por loja (sem diferenciar maiúsculas e espaços), auditoria. RLS: leitura com `tables.view`; inserir, alterar e apagar com `tables.manage`.
- `dining_tables` (colunas novas): `kind` (`table` | `tab`, padrão `table`), `tab_number` (1–9999, único por loja quando `kind = 'tab'`; obrigatório só para comanda), `name`, `capacity` (1–99), `sector_id` (FK composta, `on delete set null`), `manual_status` (`available` | `reserved` | `cleaning`). Gatilho impede mudar `kind` e `tab_number`. O índice de rótulo da 0034 continua valendo (a comanda se chama "Comanda 01").
- `table_sessions` (colunas novas, nulas): `customer_name`, `customer_phone` (só dígitos, 10–15), `customer_id` (FK composta para `customers`, só ligação a cadastro existente), `responsible_id` (FK composta para `tenant_users`), `notes`, `payment_requested_at`, `payment_requested_by`.
- `table_session_events` (nova): linha do tempo (`opened`, `round_added`, `transferred`, `bill_requested`, `bill_request_cancelled`, `responsible_changed`, `info_updated`, `closed`, `cancelled`), gravada pelos gatilhos `table_sessions_log` e `orders_table_round_log`. RLS só leitura com `tables.view`.
- Funções públicas novas: `open_tab`, `open_service`, `request_bill`, `set_table_status`, `update_session_info`, `set_session_responsible`, `serve_table_round`, `delete_dining_table`, `service_staff`, `service_history`. Privadas: `open_session`, `service_member`, `my_member`, `table_session_log`, `table_round_log`, `dining_tables_kind_immutable`.
- Substituídas mantendo as chaves antigas: `table_board` (mais tipo, setor, status manual, cliente, responsável e pedido de conta; comandas só aparecem abertas) e `table_session_detail` (mais cliente, responsável, observações, pedido de conta e eventos; telefone só para quem tem `customers.view`).
- Papel de acesso `waiter` ("Garçom"): `roles_base_role_check` e `role_templates_base_role_check` ampliados; modelo `waiter` = `tables.view` + `tables.create`; `provision_tenant` cria o papel nas lojas novas; lojas existentes recebem o papel sem membros, exceto a morge e as lojas `is_test`.
- Realtime: `dining_tables` entra na publicação `supabase_realtime` (status manual ao vivo).

## Reservas de Mesa (migração 0043, aditiva, publicada em 20/12/2026)
Detalhes em `docs/COMANDAS.md` (seção Reservas de Mesa).
- `table_reservations` (nova): `table_id` (FK composta para `dining_tables`), `customer_name` (1–120), `customer_email` (opcional, formato de e-mail), `customer_phone` (só dígitos, 10–15), `customer_id` (FK composta para `customers`, `on delete set null`, só ligação a cadastro existente), `guests` (1–99), `starts_at`/`ends_at` (`timestamptz`, fim depois do início), `status` (`booked` | `seated` | `no_show` | `cancelled`), `notes` (≤ 500), `session_id` (FK composta para `table_sessions`, `on delete set null`), `created_by`, `created_at`, `updated_at`, `seated_at`, `cancelled_at`. Índices por loja e início, e parcial por mesa para as confirmadas.
- Gatilho `table_reservations_guard`: *advisory lock* por loja e recusa (23P01) de reserva confirmada sobreposta na mesma mesa; também `prevent_tenant_change`.
- `reservation_settings` (nova, uma linha por loja, opcional): `duration_min` (30–360, padrão 120), `slot_min` (15/30/60, padrão 30), `max_days_ahead` (1–180, padrão 60).
- RLS: `table_reservations` só leitura com `tables.view` e `customers.view`; `reservation_settings` só leitura com `tables.view`. Escrita só pelas funções.
- Funções públicas: `reservation_slots`, `save_reservation`, `set_reservation_status`, `seat_reservation`, `reservations_day`, `save_reservation_settings`. Privadas: `reservation_config`, `reservation_day_ranges`, `reservation_slot_list`, `reservation_free_tables`, `table_reservations_guard`. Substituída: `delete_dining_table` (recusa mesa com reserva).
- `tenant_settings`, planos, permissões e recursos não mudaram.

## Conta e pagamento das comandas (migração 0044, aditiva, publicada em 20/12/2026)
Detalhes em `docs/COMANDAS.md` (seção Conta e pagamento).
- `table_billing_settings` (nova, uma linha por loja, opcional): `tenant_id` (PK), `service_fee_enabled` (padrão `false`), `service_fee_pct` (`numeric(5,2)`, 0–30, padrão 10), `updated_at`. RLS: leitura com `tables.view`; escrita só por `save_table_billing_settings` (`tables.manage`).
- `table_sessions` (colunas novas): `discount_amount` (≥ 0, padrão 0), `discount_reason` (3–200), `discount_by`, `discount_at`, `service_fee_pct` (nulo = padrão da loja; 0 = sem taxa; até 30), `service_fee_amount`, `paid_amount`, `close_reason` (3–200).
- `table_payments` (nova): `session_id` (FK composta), `amount` (> 0), `method`, `tendered` (≥ amount, só dinheiro), `change_amount`, `split_kind` (`full` | `equal` | `items` | `amount`), `split_parts` (2–50), `status` (`paid` | `refunded`, coerente com `refunded_at`), `received_by`, `created_at`, `refunded_by`, `refunded_at`, `refund_reason`. Único `(tenant_id, id)`.
- `table_payment_items` (nova): `payment_id`, `order_item_id` (FK para `order_items`), `quantity` (> 0), para a divisão por itens.
- RLS: `table_payments` e `table_payment_items` só leitura com `tables.manage`. Sem escrita direta (só funções `security definer`, `search_path` vazio, sem `anon`).
- `financial_transactions.table_payment_id` (nova, FK composta para `table_payments`, índice único parcial): uma receita por pagamento.
- `table_session_events_kind_check` ampliado: `payment_added`, `payment_refunded`, `discount_set`, `service_fee_set`, `force_closed`.
- Funções públicas novas: `table_bill`, `add_table_payment`, `refund_table_payment`, `set_table_discount`, `set_table_service_fee`, `settle_table`, `save_table_billing_settings`. Privadas novas: `table_bill_numbers`, `table_session_label`, `add_table_payment`, `settle_session`.
- Substituídas: `close_table` (mesmas chaves; agora paga o saldo e fecha por `settle_session`) e `private.order_payment_to_finance` (idêntica, exceto que não cria a receita por pedido dentro do fechamento da conta, marcado pela configuração de transação `ordena.table_settle`). Delivery e balcão inalterados.
- Planos, permissões, recursos e `tenant_settings` não mudaram. Nenhuma extensão nova.

## Transferências e correções das comandas (migração 0045, aditiva, publicada em 20/12/2026)
Detalhes em `docs/COMANDAS.md` (seção Transferências e correções).
- Nenhuma tabela, coluna, índice, política, permissão, recurso de plano ou extensão nova.
- `table_session_events_kind_check` ampliado: `items_moved_out`, `items_moved_in`, `item_corrected`, `item_removed`, `round_cancelled`.
- Funções públicas novas (`security definer`, `search_path` vazio, sem `anon`): `transfer_session(p_session, p_table, p_tab_number, p_reason)`, `move_table_items(p_session, p_items, p_target_session, p_target_table, p_target_tab_number, p_reason)`, `correct_table_item(p_item, p_quantity, p_reason)`.
- Privadas novas: `tab_for_number`, `transfer_target`, `reason_or_null`, `item_paid_quantity`, `recalc_order_totals`, `assert_bill_not_overpaid`, `order_stock_shift`.
- Substituídas: `private.table_session_log` (mais o motivo da troca, da configuração de transação `ordena.event_reason`) e `private.table_round_log` (pula a rodada criada por transferência, marcada por `ordena.round_moved`).
- Pedidos e itens: a parte movida de uma rodada vira um pedido novo (`orders`, número da loja, `source = manual`, `payment_method = tab`, mesmo `status`); `subtotal`/`total` recalculados pelos itens. Estoque com `stock_movements.reason = 'sale'` no pedido de origem/destino, só onde já havia baixa.

## Cozinha e impressão das comandas (migração 0046, aditiva, pronta no branch, não publicada)
Detalhes em `docs/COMANDAS.md` (seção Cozinha e impressão).
- Tabela nova `public.table_round_prints`: `id` (identity), `tenant_id` → `tenants` (cascade), `order_id` único →
  `orders(tenant_id, id)` (cascade), `kind` (`printed` | `moved`), `printed_by` → `auth.users`, `printed_at`. Índices em
  `(tenant_id, order_id)` e `printed_by`. RLS ligada desde a criação: SELECT com `tables.view`; sem política de escrita e
  sem INSERT/UPDATE/DELETE para `authenticated` (só as funções gravam); `anon` sem acesso.
- `table_session_events_kind_check` ampliado: `round_served`, `kitchen_printed`.
- Funções públicas novas (`security definer`, `search_path` vazio, sem `anon`): `kitchen_print_rounds(p_session, p_orders uuid[] default null)` e `round_service_state(p_session)`.
- Privadas novas: `round_seq`, `staff_name`, `kitchen_print_since` (criada na migração com o instante da aplicação),
  `table_round_served_log` e `table_round_moved_print`.
- Gatilhos novos em `orders`: `orders_table_round_served` (AFTER UPDATE OF status, só rodada de comanda que vira
  `delivered`, fora do fechamento da conta) e `orders_table_round_moved_print` (AFTER INSERT, só rodada de comanda criada
  por `move_table_items`).
- Nada substituído; nenhuma coluna, permissão, recurso de plano ou extensão nova.

## 0051 — pente-fino, fase 1 (branch `fix/pente-fino-fase-1`, não publicada)
- Sem tabela, coluna, extensão ou dado novo. Só recria funções e uma policy:
  - `private.order_payment_to_finance` e `private.add_table_payment`: data do lançamento por
    `private.tenant_today(tenant)` em vez de `current_date`;
  - `private.price_order`: o estoque é conferido somando as linhas do mesmo produto;
  - `private.orders_stock`: na confirmação, trava os produtos com `FOR UPDATE` (ordem de id), soma por produto e
    recusa com 22023 se faltar estoque;
  - `public.set_role_permissions` e a policy `role_permissions_write`: quem não é proprietário só concede permissões
    que também tem.

## 0052 — limite e desfazer do convite de funcionário (branch `fix/s6-staff-invite-limits`, não publicada)
- Aditiva: uma tabela e duas funções novas; nada existente é alterado.
- `private.staff_invites` (fora da API, RLS ligado, sem acesso para `anon`/`authenticated`): uma linha por convite por
  e-mail que chega ao envio — `tenant_id`, `actor_id`, `user_id`, `status` (`reserved`, `linked`, `failed`,
  `rolled_back`, `kept`), `created_at`, `finished_at`. **Não guarda e-mail.** Linhas com mais de 7 dias são apagadas na
  reserva seguinte da mesma loja.
- `public.service_reserve_staff_invite(tenant, actor)` → `jsonb`: confere `employees.manage` + plano com a identidade de
  quem convida, trava a loja (`pg_advisory_xact_lock`) e recusa com `allowed=false`, `reason` (`hour`/`day`), `limit` e
  `retry_after` (segundos) quando a loja já tem 10 convites na última hora ou 30 nas últimas 24 h.
- `public.service_finish_staff_invite(reserva, user, resultado)` → `boolean`: fecha a reserva uma vez. Com
  `rolled_back`, devolve `true` só se a conta foi criada depois da reserva, nunca entrou (`last_sign_in_at` nulo) e não
  tem vínculo em `tenant_users`; senão registra `kept` e devolve `false`.
- As duas só para `service_role` (Edge Function `staff-invite`).
