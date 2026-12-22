# ORDENA AUTOPILOT® — Roadmap em ondas

> Situação: **ondas aprovadas (versão revisada); nenhuma iniciada.** Cada onda só começa com autorização expressa do
> proprietário e segue o padrão do projeto: branch próprio → validação local (typecheck, ESLint, vitest em UTC e
> São Paulo, `test:db`, build, varredura do bundle) → docs → push só do branch → perguntar antes de publicar/merge.
> Convenção: **[EXISTE]** / **[PARCIAL]** / **[CRIAR]**.

## Regras que valem para todas as ondas

- Gratuito nos três planos; módulo/ação só onde o plano inclui o recurso de origem e o usuário tem a permissão.
- Ondas 0, 1 e 2 **sem `pg_net`** (só `pg_cron`) e **sem push**.
- IA generativa só a partir da Onda 3, com cota por loja, teto global no MASTER e fallback silencioso.
- Não quebrar o fluxo de pedidos; nunca rodar no caminho do pedido; morge intacta; sem dados fictícios.

## Onda 0 — Pré-requisitos (complexidade: baixa)

| Item | Situação | Critério de conclusão |
|---|---|---|
| Estoque mínimo por produto (campo + edição no Estoque) | [CRIAR] | campo opcional; vazio = sem alerta de mínimo |
| Tempo de preparo por produto (opcional) | [CRIAR] | se vazio, vale `tenant_settings.estimated_minutes` [EXISTE] |
| Portar regras do Radar para SQL com os mesmos resultados | [PARCIAL] `src/lib/radar.ts` | teste que compara a regra SQL com a do navegador nos mesmos dados |
| Decisão: lojas de teste participam do tick? | decisão | registrada |

## Onda 1 — Fundação: observação e recomendação (Níveis 1–2) (complexidade: média)

| Item | Situação |
|---|---|
| `autopilot_settings`, `autopilot_signals` com RLS e deduplicação | [CRIAR] |
| `private.autopilot_tick()` + `cron.schedule('ordena_autopilot_tick', …)` | [CRIAR] (modelo: `ordena_nexa_tick`) |
| Detectores M01 Cozinha (acúmulo, risco de atraso, atrasado, gargalo por etapa, rodada parada) | [CRIAR] sobre `order_status_history`, `table_session_events` [EXISTE] |
| Detectores M02 Despacho (pronto sem entregador, acúmulo, sugestão de lote, saída demorando) | [CRIAR] sobre `deliveries`, `delivery_runs`, `delivery_run_events` [EXISTE] |
| Detectores M03 Estoque básicos (sem estoque, abaixo do mínimo) | [CRIAR] |
| Detector M05 contas a vencer/vencidas | [CRIAR] sobre `payables` [EXISTE] |
| Centro de Comando mobile-first (Agora, Alertas, Histórico) | [CRIAR] |
| Contador no menu (`badge` do `PanelShell` [EXISTE]) e cartão no Início (evolução do Radar [EXISTE]) | [PARCIAL] |
| Alerta sonoro só para gravidade crítica (reuso de `docs/NEW_ORDER_SOUND.md`) | [PARCIAL] |
| Pausa por loja; pausa global no MASTER | [CRIAR] |
| Resumo do dia **dentro do Centro de Comando** (sem e-mail ainda) | [CRIAR] |

Critérios: sinais com os 5 campos e evidência; sem duplicados; resolução automática; isolamento e permissões no
`test:db`; checagem visual local em desktop e celular; `EXPLAIN` dos detectores aceitável.

## Onda 2 — Aprovação humana (Nível 3) (complexidade: média)

| Item | Situação |
|---|---|
| `autopilot_actions` (proposta → aprovada → executada/falhou → desfeita) com idempotência | [CRIAR] |
| Ações: `mark_sold_out_today` (0033 [EXISTE]), `prepare_delivery_run` (0036/0037 [EXISTE]), `prioritize_kitchen`, `pin_payable_reminder` | [CRIAR] usando funções existentes |
| Tela "Para aprovar" e histórico de ações; auditoria em `audit_logs` [EXISTE] | [CRIAR] |
| Detectores M03 de previsão (consumo médio em `stock_movements` [EXISTE]) e baixa movimentação | [CRIAR] |

Critérios: só quem tem a permissão aprova; reexecutar não duplica; estado reconferido na execução; desfazer funciona;
nada automático.

## Onda 3 — Inteligência empresarial (complexidade: média/alta)

| Item | Situação | Infra |
|---|---|---|
| M04 Comercial: picos e horários fracos, produtos em alta/queda, ticket médio, clientes que sumiram (CONNECT CRM [EXISTE]) | [CRIAR] | — |
| M05 Financeiro: variação de faturamento, despesas recorrentes, pendências antigas | [CRIAR] | — |
| M06 Equipe: sobrecarga por setor/etapa/horário (sem dados individuais) | [CRIAR] | — |
| Camada generativa: explicação de sinal e resumo do dia, com cota/teto/fallback | [CRIAR] reusando o núcleo de IA do NEXA [EXISTE no branch] | chave de IA; sem `pg_net` = pedido pela tela |
| Teto global e consumo no MASTER | [CRIAR] | — |
| Resumo por e-mail | [CRIAR] | **provedor de e-mail transacional** (hoje só existe o Supabase Auth, `docs/EMAILS.md`) + disparo (`pg_net` no go-live ou Edge Function agendada) |

## Onda 4 — Agentes com IA (complexidade: alta)

- Síntese comercial em texto; rascunhos de campanha/promoção no CONNECT CRM (`crm_campaigns`, `promotions` [EXISTE]),
  nunca enviados sem aprovação.
- Previsões estatísticas por dia/hora (média móvel/sazonalidade simples, sem LLM), rotuladas como estimativa.
- Fila de geração no modelo da `nexa_event_queue` [EXISTE] quando `pg_net` estiver ativo.
- Reavaliar agentes com ferramentas somente leitura, com base em métricas de utilidade.

## Onda 5 — Autonomia controlada (Nível 4) (complexidade: média; risco: alto)

- `autopilot_policies`: por ação, modo (desligada / sugere / pede aprovação / automática) e limites (horário, quantidade
  por dia, só reversíveis).
- Execução automática só da lista permitida; nunca dinheiro, cancelamento, contato com cliente, preço ou pausa da loja.
- Regras personalizadas pelo dono (limites e sensibilidade), revisão periódica dos detectores.

## Futuro (fora das ondas)

Notificações push (pós-Onda 3), WhatsApp para o dono via NEXA (modelos aprovados pela Meta), ficha técnica/insumos,
tarefas para funcionários, integração com a ponte n8n [EXISTE, desligada].

## Dependências e decisões pendentes

| Pendência | Quando | Dono |
|---|---|---|
| `pg_net` em produção | go-live (junto do NEXA) | proprietário |
| Provedor de e-mail transacional | antes do resumo por e-mail (Onda 3) | proprietário |
| Valores da cota por loja e do teto global | antes da Onda 3 | proprietário |
| Calibragem dos limites com dados reais (somente leitura, sem alterar dados) | Onda 1 | técnica |

## Viável na v1 (Ondas 0–2) sem infraestrutura adicional

Atrasos e acúmulo na cozinha, pronto sem entregador, sugestão de Despacho em Lote, sem estoque/abaixo do mínimo/falta
prevista, contas a vencer, Centro de Comando, contador no menu, cartão no Início, alerta sonoro, resumo do dia no app e
ações com aprovação. **Depende de infra adicional:** textos com IA disparados pelo banco, resumo por e-mail, push,
WhatsApp para o dono e execução automática.
