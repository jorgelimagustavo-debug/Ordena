# Motor de planos, direitos e limites

## Direitos efetivos
`private.effective_entitlements(tenant)` combina, nesta ordem:
1. **Estado do estabelecimento**: suspenso/cancelado → nenhum recurso pago.
2. **Validade da assinatura** (`subscription_is_valid`): `trialing` até o fim do teste; `active`; `past_due` até `grace_until`.
3. **Direitos da versão contratada** (`plan_entitlements`).
4. **Exceções ativas** (`tenant_entitlements`, não revogadas, dentro da vigência), que sobrepõem o plano.

Funções: `has_feature`, `limit_of` (−1 = ilimitado), `can_perm(tenant, permissão)` = permissão do papel **e**
recurso do plano ligado à permissão (`permissions.feature_key`). `require_*` lançam erro padronizado.

## Limites
`usage_counters` é mantido por gatilhos. Ao inserir acima do limite: `P0402` com detalhe
`{"limit_key", "limit", "used", "suggested_plan"}`. Downgrade não apaga nada: registros existentes continuam
visíveis e editáveis; só a criação de novos fica bloqueada.

## Versionamento
- Editar preço ou direitos = criar nova versão (`admin_new_plan_version`), editar o rascunho, publicar
  (`admin_publish_plan_version`). A anterior é arquivada e quem já assina **continua nela**.
- Migrar assinantes (`admin_migrate_subscriptions`, só Owner): `next_renewal` (nova versão e preço na renovação) ou
  `now_keep_price` (direitos novos agora, preço contratado mantido).

## Ciclo da assinatura
| Evento | Regra |
|---|---|
| Cadastro | Plano de `signup_plan_code`, status `trialing` pelos dias de teste da versão |
| Upgrade | Cobrança imediata com crédito proporcional do período restante; recursos liberados **só após pagamento confirmado** |
| Downgrade / troca de ciclo | Agendado para o fim do período, sem cobrança agora |
| Mudança durante o teste | Imediata, sem cobrança |
| Renovação | Cobrança do período seguinte; aprovada → estende o período |
| Vencimento sem pagamento | `active → past_due` com tolerância de `grace_days` |
| Fim da tolerância | `past_due → suspended` (sem recursos pagos, dados preservados) |
| Fim do teste sem pagamento | `trialing → expired` |
| Cancelamento | Marcado para o fim do período; acesso até lá |
| Reativação | Nova cobrança; aprovada → volta a `active` |
| Cobrança pendente | Expira após 3 dias |

`private.process_subscriptions` roda pelo pg_cron a cada 15 minutos.

## Exceções administrativas
`admin_grant_exception` (liberar/bloquear recurso, novo limite ou ilimitado, com prazo opcional) e
`admin_revoke_exception`. Motivo obrigatório; tudo vai para `audit_logs`.

## Simulador
Só funciona em estabelecimentos `is_test` (marcação imutável). Usa as mesmas funções da produção:
`sim_create_tenant`, `request_plan_change` (provedor `simulator`), `sim_approve_checkout` / `sim_reject_checkout`,
`sim_time_travel` (fim do teste, vencimento, fim da tolerância), `sim_fill_products` (testa o limite real),
`sim_permission_matrix` (plano × papel por membro), `sim_reset_tenant`.

## Planos de demonstração (dados editáveis)
| | BASIC | PRO | MASTER |
|---|---|---|---|
| Mensal | R$ 79,90 | R$ 149,90 | R$ 249,90 |
| Anual | R$ 815,00 | R$ 1.529,00 | R$ 2.549,00 |
| Teste | 14 dias | 14 dias | 14 dias |
| Produtos / categorias | 80 / 15 | 300 / 50 | ilimitado |
| Funcionários / entregadores | 2 / 2 | 10 / 10 | ilimitado |
| Recursos | Cardápio, WhatsApp, produtos, pedidos, clientes, entregas, financeiro básico, equipe | Tudo menos análises avançadas e estoque; financeiro completo | Tudo |
