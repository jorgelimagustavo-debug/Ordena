# ORDENA AUTOPILOT® — Arquitetura

> Situação: **arquitetura aprovada; nada implementado.** Convenção: **[EXISTE]** / **[PARCIAL]** / **[CRIAR]**
> (ver `AUTOPILOT_PRODUCT_SPEC.md`). Nomes de tabelas e funções marcados [CRIAR] são **propostas** e podem mudar no
> planejamento técnico de cada onda.

## 1. Princípios

1. **Regras antes de IA.** Cálculos, limites, validações e decisões simples são SQL determinístico. A IA generativa só
   escreve texto (explicação, resumo, rascunho) e é opcional.
2. **No banco, sem infraestrutura nova nas Ondas 0–2.** Detectores em funções SQL, agendados pelo `pg_cron` [EXISTE em
   produção]. Sem `pg_net`, sem worker externo, sem push.
3. **Reaproveitar** o que já existe e está testado (seção 2); não criar sistemas paralelos.
4. **Multi-tenant estrito.** Tudo com `tenant_id`, RLS e checagem de permissão no servidor (`AUTOPILOT_SECURITY.md`).
5. **Ações só pelas funções que o app já usa.** O AUTOPILOT não grava direto nas tabelas de negócio: chama as mesmas
   funções/RPCs da tela, com as mesmas regras.

## 2. O que já existe e será reaproveitado

| Peça | Onde | Como o AUTOPILOT usa |
|---|---|---|
| Linha do tempo dos pedidos | `public.order_status_history` (from/to, `changed_by`, `created_at`) — migration 0003 | tempos por etapa, gargalos, atrasos |
| Pedidos e itens | `public.orders` (status, `fulfillment`, `zone_id`, `total`, `created_at`), `public.order_items` | fila, picos, ticket, produtos em alta |
| Tempo estimado | `tenant_settings.estimated_minutes` (padrão 40), `delivery_zones.estimated_minutes` | limite de atraso |
| Fuso da loja | `tenants.timezone` (padrão `America/Sao_Paulo`) | janelas de "hoje" e faixas horárias |
| Regras do Radar | `src/lib/radar.ts` (`lateOrders`, `productIssues`, `daySummary`, `topProduct`, `buildAlerts`, `CRITICAL`) e `src/lib/orderQueue.ts` (`estimateFor`, `orderTiming`) | **portar para SQL** como detectores de M01/M03; mesmos números do Insight (`docs/INSIGHT.md`) |
| Despacho | `public.deliveries`, `public.delivery_runs` (`open → dispatched → closed`), `public.delivery_run_events`, `public.delivery_dispatch_settings` (`max_stops`), `public.couriers` — migrations 0036/0037 | sinais de M02; ação "preparar saída" |
| Mesas | `public.table_sessions`, `public.table_session_events`, `public.table_round_prints` — 0034/0042/0046 | rodadas paradas |
| Estoque | `products.track_stock`, `products.stock_qty`, `products.sold_out_until` (0033), `public.stock_movements` (`purchase/adjustment/sale/loss/return`) | consumo, previsão, esgotar até meia-noite |
| Financeiro | `public.financial_transactions`, `public.payables`, `public.payable_rules`, aviso antecipado (0041) | M05 |
| CRM e vendas | `public.customers`, `public.crm_campaigns`, `public.promotions`, `public.combos`, `public.coupons`, fidelidade (0039) | M04, rascunhos |
| Fila de eventos | `public.nexa_event_queue` (kind, `idempotency_key` única, `SKIP LOCKED`, backoff, `dead`) — 0047/0048 | **modelo** da fila do AUTOPILOT |
| Rotina por minuto | `ordena_nexa_tick` (pg_cron, só no branch `feat/nexa-wave-3`) | modelo do agendamento |
| Auditoria | `public.audit_logs` (actor, action, entity, before/after) | registro das ações |
| Permissões e planos | `private.has_permission`, `private.has_permission_for`, papéis com `base_role` (`waiter`, `kitchen`, `courier`), `feature_catalog`/`plan_entitlements`/`tenant_entitlements` | visibilidade de módulos, sinais e ações |
| Tempo real | publicação `supabase_realtime` em `orders`, `order_status_history`, `deliveries`, `delivery_runs`, `table_sessions`, `dining_tables` | atualizar o Centro de Comando sem recarregar |
| Contador no menu | `badge` do `src/components/PanelShell.tsx` (usado por Contas a pagar) | contador de alertas |
| Núcleo de IA | `supabase/functions/_shared/nexa-ai-core.ts` + `nexa-ai-gemini.ts`, `public.nexa_ai_usage` (branch) | camada generativa (`AUTOPILOT_AI_AGENTS.md`) |
| Teto de gasto de IA | importação de cardápio (0026: `monthly_cap_usd`, reserva e bloqueio por orçamento) | modelo da cota por loja e teto global |
| Ponte n8n | `supabase/functions/n8n-bridge`, eventos `order.created`, `order.status_changed`, `staff.access_created` (desligada) | opcional, futuro |

## 3. O que precisa ser criado

| Item | Por quê | Onda |
|---|---|---|
| Estoque mínimo por produto (ex.: `products.stock_min`) | sem ele não existe "abaixo do mínimo" | 0 |
| Tempo de preparo por produto (opcional) | risco de atraso mais preciso que o tempo geral da loja | 0 (opcional) |
| `autopilot_settings` (por loja) | módulos ligados, sensibilidade, pausa geral | 1 |
| `autopilot_signals` | caixa de sinais persistente com deduplicação | 1 |
| Detectores SQL por módulo | regras M01–M06 | 1–3 |
| Rotina `ordena_autopilot_tick` (pg_cron) | roda os detectores | 1 |
| RPCs de leitura do Centro de Comando | lista filtrada por permissão | 1 |
| `autopilot_actions` + catálogo de ações | Nível 3 (proposta → aprovação → execução) | 2 |
| `autopilot_policies` | Nível 4 (o que pode ser automático e com quais limites) | 5 |
| `autopilot_ai_usage` ou reuso de `nexa_ai_usage` com `product = 'autopilot'` + cota/teto | camada generativa | 3–4 |
| Controles no MASTER | teto global de IA, pausa global | 1 (pausa), 3 (teto) |

## 4. Componentes

```
           eventos (status de pedido, estoque, despacho)      pg_cron (1–5 min)
                         │                                         │
                         ▼                                         ▼
               ┌─────────────────────────── MOTOR DE SINAIS (SQL) ───────────────────────────┐
               │ para cada loja com AUTOPILOT ligado e não pausado:                           │
               │   detectores dos módulos que o PLANO inclui → condições → sinal (upsert por   │
               │   chave de deduplicação) → resolve sozinho os que deixaram de valer           │
               └───────────────┬─────────────────────────────────────────────┬───────────────┘
                               ▼                                             ▼
                      autopilot_signals                           autopilot_actions (proposta)
                               │                                             │ aprovação (quem tem a permissão)
                               ▼                                             ▼
        Centro de Comando · contador no menu · cartão no Início    executor: chama a RPC existente
                               ▲                                   → resultado + audit_logs
                               │ (opcional, Onda 3+)
                  camada generativa: texto/resumo com cota; sem cota → texto determinístico
```

### 4.1 Motor de sinais [CRIAR]
- **Detector** = função SQL `security definer`, `search_path = ''`, que recebe `tenant_id` e devolve zero ou mais sinais.
  Cada detector declara: módulo, recurso de plano exigido, permissão de leitura, chave de deduplicação, gravidade,
  período de silêncio.
- **Tick** (`private.autopilot_tick()`, pg_cron a cada minuto, com limite de tempo e lote de lojas): percorre só lojas
  `active`, com AUTOPILOT ligado, e roda os detectores dos módulos permitidos pelo plano. Lojas de teste podem ficar fora
  da rotina por padrão (como na ponte n8n).
- **Reação a eventos (opcional, Onda 1+):** gatilho leve em `order_status_history` marca a loja como "suja" para o
  próximo tick, sem rodar detectores dentro da transação do pedido (não atrasa nem quebra o pedido).
- **Sem IA no caminho:** o texto do sinal sai de modelos fixos com os números da evidência.

### 4.2 Sinal (`autopilot_signals`) [CRIAR] — campos propostos
`id`, `tenant_id`, `module` (kitchen/dispatch/inventory/commercial/financial/team), `kind`, `dedupe_key` (única entre os
sinais abertos da loja), `severity` (critical/warning/info), `required_permission`, `required_feature`,
`title`, `what`, `why`, `impact`, `recommendation`, `evidence` (jsonb com os números e ids), `action_kind` (opcional),
`status` (open/acknowledged/resolved/expired), `first_seen_at`, `last_seen_at`, `resolved_at`, `cooldown_until`,
`ai_text` (opcional, preenchido pela camada generativa), `created_by` = `'autopilot:<detector>@<versão>'`.

Regras: o mesmo problema atualiza o sinal aberto (não cria outro); quando a condição deixa de valer, o sinal é
`resolved` automaticamente; depois de resolvido, não reabre antes do `cooldown_until`.

### 4.3 Ações (`autopilot_actions`) [CRIAR] — Onda 2
- **Catálogo fechado** (código, não dado): cada `action_kind` define a função existente que executa, a permissão exigida,
  se é reversível e o "desfazer".

  | action_kind | Executa | Permissão | Reversível |
  |---|---|---|---|
  | `mark_sold_out_today` | mecanismo `sold_out_until` (0033) | `products.edit` | sim (voltar a disponível) |
  | `prepare_delivery_run` | criação de `delivery_runs` em `open` com paradas (0036/0037) | `deliveries.manage` | sim (cancelar saída aberta) |
  | `pin_payable_reminder` | só fixa o sinal | `payables.view` | sim |
  | `prioritize_kitchen` | ordem de exibição (sem mudar status) | `kitchen.view` | sim |

  Todas as permissões citadas existem hoje no catálogo (`products.edit`, `deliveries.manage`, `payables.view`, `kitchen.view`); a matriz final por papel é revisada no planejamento da Onda 2.
- **Ciclo:** `proposed → approved → executing → done | failed`, `→ reverted`; `expires_at` (proposta velha não executa).
- **Idempotência:** `idempotency_key` única por (loja, ação, alvo, janela); a execução reconfere o estado atual antes de
  agir (ex.: produto já esgotado → `done` sem efeito).
- **Execução:** a aprovação chama `autopilot_approve(action_id)`, que confere `has_permission` **do aprovador**, executa a
  função de negócio na mesma transação e grava `audit_logs` (`actor_user_id` = aprovador, `reason` = `autopilot:<id>`).
- **Nível 4 (Onda 5):** o tick pode executar uma ação só se `autopilot_policies` permitir aquele `action_kind` com limites
  (horário, quantidade por dia, só reversíveis); o "ator" registrado é o dono que configurou a política.

### 4.4 Leitura (Centro de Comando) [CRIAR]
RPCs `security definer` que filtram por `tenant_id` **e** por permissão/recurso de cada sinal (o usuário só vê sinais de
módulos que pode ver). Atualização: Realtime nos sinais (ou leitura a cada ~15 s com a aba visível, como a Central do NEXA).

### 4.5 Camada generativa (Onda 3+)
Ver `AUTOPILOT_AI_AGENTS.md`. Sem `pg_net`, o banco não chama Edge Functions; até o go-live, o texto com IA é pedido pela
própria tela (Edge Function com o JWT do usuário, sob cota) ou fica desligado — o texto determinístico sempre existe.

## 5. Agendamento e carga

- `pg_cron` a cada minuto, processando lojas em lotes com `statement_timeout` próprio; detectores pesados (comercial,
  financeiro) rodam a cada 15–60 min ou 1×/dia.
- Índices: os detectores usam `orders(tenant_id, status, created_at)` e `order_status_history(tenant_id, order_id)` —
  conferir planos de execução (`EXPLAIN`) antes de ligar em produção.
- Janela de histórico limitada (ex.: 8 semanas) para médias.
- Concorrência: `pg_try_advisory_lock` por tick para não rodar dois ao mesmo tempo.

## 6. Observabilidade

- Contadores por tick (lojas, sinais novos/resolvidos, duração) numa tabela de execuções ou em `audit_logs`.
- Painel no MASTER: execuções, falhas por detector, consumo de IA, pausa global.

## 7. Infraestrutura por onda

| Necessidade | Ondas 0–2 | Ondas 3–4 | Onda 5 / futuro |
|---|---|---|---|
| pg_cron | sim (já existe) | sim | sim |
| pg_net | **não** | recomendado no go-live (IA e e-mail disparados pelo banco) | sim |
| Provedor de IA (secret) | não | sim, com cota | sim |
| Provedor de e-mail transacional | não (resumo dentro do app) | sim, para o resumo por e-mail | sim |
| Push | não | não | pós-Onda 3 |
