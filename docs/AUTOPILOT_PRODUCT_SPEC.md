# ORDENA AUTOPILOT® — Especificação do produto

> Situação: **planejamento aprovado** (arquitetura e ondas aprovadas pelo proprietário em 22/12/2026).
> Nada do AUTOPILOT está implementado. Este documento descreve o produto; a arquitetura, a IA, a segurança e as
> ondas estão em `AUTOPILOT_ARCHITECTURE.md`, `AUTOPILOT_AI_AGENTS.md`, `AUTOPILOT_SECURITY.md` e `AUTOPILOT_ROADMAP.md`.
>
> Convenção usada em todos os documentos do AUTOPILOT:
> - **[EXISTE]** — está no repositório (com o caminho/tabela que comprova).
> - **[PARCIAL]** — existe algo reaproveitável, mas não cobre o que o AUTOPILOT precisa.
> - **[CRIAR]** — ainda não existe.

## 1. Visão

O AUTOPILOT é a **inteligência operacional nativa** do ORDENA: acompanha a operação da loja, identifica problemas e
oportunidades, explica o porquê com evidências, recomenda ações e — de forma progressiva e sempre autorizada — executa
ações operacionais. Não é um chatbot nem um painel com IA: é um **motor de sinais** (regras determinísticas sobre os dados
reais da loja) com uma camada **opcional** de IA generativa para explicar e resumir.

Slogan: **TECNOLOGIA QUE TRABALHA POR VOCÊ.**

## 2. Decisões comerciais fechadas

1. **Gratuito nos três planos** (BASIC, PRO, MASTER), sem assinatura adicional.
2. **Cada módulo e cada ação só aparece onde o plano da loja já inclui o recurso de origem** (motor de recursos
   `feature_catalog`/`plan_entitlements`/`tenant_entitlements` [EXISTE]) **e onde o usuário tem a permissão**
   (`private.has_permission(tenant, permission)` [EXISTE]). Ex.: Inteligência de Estoque só com `inventory_management`;
   Inteligência Financeira só com `financial_management` e para quem tem `financial.view`.
3. **Cota de IA:** a camada generativa tem **cota mensal baixa por loja** e **teto global configurável no MASTER**. Ao
   acabar a cota (ou falhar o provedor), o AUTOPILOT usa **em silêncio** o texto determinístico do motor de sinais — o
   alerta nunca quebra nem some.
4. **Sem `pg_net` nas Ondas 0, 1 e 2:** tudo roda no banco via `pg_cron` [EXISTE em produção]. `pg_net` é pendência do
   go-live (mesma decisão do NEXA).
5. **Sem notificações push na v1** (pós-Onda 3). Canais da v1: Centro de Comando, contador no menu, cartão no Início
   (evolução do Radar), alerta sonoro existente e resumo por e-mail (ver dependência em §7).
6. O **ORDENA NEXA** continua um produto pago e independente (atendimento ao cliente no WhatsApp). O AUTOPILOT **nunca fala
   com o cliente final**.

## 3. Módulos

Cada módulo é um conjunto de **detectores** (regras) que produzem **sinais**; alguns sinais trazem uma **ação proposta**.

### M01 — Inteligência da Cozinha (recurso de origem: `order_management`; permissão: `orders.view` / `kitchen.view`)
| Sinal | Regra (determinística) | Dados |
|---|---|---|
| Cozinha acumulando | pedidos em `confirmed`/`preparing` acima da média da mesma faixa horária das últimas 4 semanas, ou acima de um limite configurável | `orders`, `order_status_history` [EXISTE] |
| Pedido com risco de atraso | tempo decorrido ≥ 80% do estimado e ainda não `ready` | `estimateFor`/`orderTiming` (`src/lib/orderQueue.ts`) e `lateOrders` (`src/lib/radar.ts`) [EXISTE no navegador — levar ao servidor] |
| Pedido atrasado / muito atrasado | mesmas regras do Radar (`CRITICAL.lateBy = 15`, `pending = 20`, `noEstimate = 120`) | `src/lib/radar.ts` [EXISTE] |
| Gargalo por etapa | tempo mediano `confirmed→preparing` ou `preparing→ready` hoje × histórico | `order_status_history` [EXISTE] |
| Produto sobrecarregando | produto presente em ≥ X% dos pedidos em preparo agora | `order_items` [EXISTE] |
| Rodada de mesa parada | rodada enviada há muito tempo sem "servida" | `table_session_events`, `table_round_prints` [EXISTE] |

Ação proposta (Onda 2): **priorizar** pedidos próximos do limite (só reordena a visão da fila; não muda status).
Limitação real: **não há tempo de preparo por produto nem estações de cozinha** [CRIAR, opcional — Onda 0].

### M02 — Inteligência de Despacho (`delivery_management`; `deliveries.view`)
| Sinal | Regra | Dados |
|---|---|---|
| Pronto sem entregador | pedido `ready` + `delivery` sem `deliveries` há > N min | `orders`, `deliveries` [EXISTE] |
| Acúmulo de entregas | prontos para entrega > entregadores ativos × capacidade | `couriers`, `delivery_dispatch_settings.max_stops` [EXISTE] |
| Sugestão de Despacho em Lote | ≥ 2 prontos na mesma região (`zone_id`) | `delivery_zones`, `delivery_runs` [EXISTE] |
| Saída demorando | `delivery_runs` `dispatched` acima do tempo da região | `delivery_runs`, `delivery_run_events` [EXISTE] |
| Gargalo cozinha → expedição | tempo `ready → out_for_delivery` acima do histórico | `order_status_history` [EXISTE] |

**Sem GPS e sem rastreamento** (decisão já registrada em `docs/DESPACHO_EM_LOTE.md`). Sequência de paradas: sugerida pela
região e pela ordem de prontidão, nunca por distância real.
Ação proposta (Onda 2): **preparar uma saída** (`delivery_runs` em `open`, com as paradas) para o responsável revisar e
despachar — o AUTOPILOT nunca despacha nem escolhe entregador sozinho.

### M03 — Inteligência de Estoque (`inventory_management`; `inventory.view`)
| Sinal | Regra | Dados |
|---|---|---|
| Sem estoque | `track_stock` e `stock_qty ≤ 0` | `products` [EXISTE]; já é regra do Radar |
| Abaixo do mínimo | `stock_qty ≤ estoque mínimo` | **estoque mínimo por produto [CRIAR — Onda 0]** |
| Falta prevista | `stock_qty / consumo médio diário (14 dias)` < N dias | `stock_movements` (`reason = 'sale'`) [EXISTE] |
| Baixa movimentação | sem venda em 30 dias e com estoque | `stock_movements` [EXISTE] |
| Inconsistência | ajuste/perda acima do usual; estoque negativo | `stock_movements` (`adjustment`, `loss`) [EXISTE] |

Ação proposta (Onda 2): **marcar "esgotado até meia-noite"** (`sold_out_until`, mecanismo da migration 0033 [EXISTE]).
Fora do escopo: ficha técnica/ingredientes (o estoque é por produto, não por insumo) — "relacionar demanda com
ingredientes" depende de ficha técnica [CRIAR, futuro].

### M04 — Inteligência Comercial (sempre; dados de pedidos; `reports.view` para detalhes)
Horários de pico e de baixa (média por dia da semana e hora, 4–8 semanas), produtos em alta/queda, ticket médio × histórico,
clientes que sumiram (CONNECT CRM [EXISTE]), sugestão de combo (pares de produtos frequentes em `order_items`), sugestão
de campanha para horário fraco.
Ação proposta (Onda 4): **rascunho** de campanha no CONNECT CRM (`crm_campaigns` [EXISTE]) ou de promoção
(`promotions` [EXISTE]) — nunca publicada nem enviada sem aprovação.
Regra: com poucos dados, dizer "ainda sem dados suficientes" (mesmo critério do Insight, `TOP_MIN_ORDERS = 3`).

### M05 — Inteligência Financeira (`financial_management`; `financial.view`)
Contas a vencer/vencidas (`payables` + aviso antecipado da 0041 [EXISTE]), variação de faturamento (pedidos/`financial_transactions`
[EXISTE]), despesas recorrentes que subiram (`payable_rules` [EXISTE]), lançamentos pendentes há muito tempo.
Regra: **só valores registrados**. Previsões são sempre rotuladas como estimativa.
Ação proposta (Onda 2): **lembrete** (sinal fixado no topo) — nunca pagar, lançar ou alterar valores.

### M06 — Inteligência da Equipe (`employee_management`; `employees.view`)
Sobrecarga **por setor e por etapa** (cozinha, expedição, salão), horários que pedem mais gente (volume × histórico),
etapas com acúmulo. **Nunca ranking ou monitoramento individual** (ver `AUTOPILOT_SECURITY.md` §6).
"Criar tarefas para funcionários" depende de uma entidade de tarefas [CRIAR, futuro].

## 4. Centro de Comando (experiência)

Tela própria, mobile-first, identidade do ORDENA com selo AUTOPILOT [CRIAR]:
- **Agora:** situação geral (uma frase), cozinha, despacho, pedidos em risco.
- **Alertas** por gravidade, cada um com: **o que aconteceu · por que importa · impacto possível · ação recomendada ·
  "o AUTOPILOT pode fazer isso"** (botão quando houver ação e permissão).
- **Para aprovar:** ações propostas (Nível 3).
- **Histórico:** sinais resolvidos e ações executadas (quem aprovou, quando, resultado, desfazer quando possível).
- **Configurações:** módulos ligados, sensibilidade, políticas de autonomia (Onda 5), pausar o AUTOPILOT.

Pontos de contato: contador no menu (padrão já usado em Contas a pagar — `badge` do `PanelShell` [EXISTE]), cartão no
Início (evolução do cartão "ORDENA Radar" [EXISTE]), alerta sonoro só para gravidade crítica (`docs/NEW_ORDER_SOUND.md`
[EXISTE]).

## 5. Autonomia progressiva

| Nível | Nome | O que acontece | Onda |
|---|---|---|---|
| 1 | Observação | detecta e registra sinais | 1 |
| 2 | Recomendação | explica e sugere | 1 |
| 3 | Aprovação humana | prepara a ação; executa só com aprovação de quem tem a permissão | 2 |
| 4 | Execução controlada | executa ações da lista permitida, dentro de limites definidos pelo dono | 5 |

Nunca automáticas (sempre aprovação explícita): dinheiro, apagar dados, cancelar pedido, comunicar cliente, pausar a loja.

## 6. Relação com o ORDENA NEXA

| | AUTOPILOT | NEXA |
|---|---|---|
| Público | dono e equipe | cliente final no WhatsApp |
| Preço | grátis nos 3 planos | add-on pago |
| Natureza | sinais, recomendações, ações internas | conversa, atendimento, pedidos com confirmação |

Integrações sem conflito: produto esgotado pelo AUTOPILOT sai da oferta do NEXA (os dois leem o mesmo cardápio);
transbordos e comprovantes do NEXA (`nexa_human_handoffs` [EXISTE no branch `feat/nexa-wave-3`]) viram sinais no Centro
de Comando; ambos compartilham o núcleo de IA e o controle de custo.

## 7. Dependências conhecidas

- **Resumo por e-mail:** o ORDENA **não tem envio de e-mail transacional** hoje — todos os e-mails saem pelo Supabase Auth
  (`docs/EMAILS.md`). O resumo precisa de um provedor de e-mail (secret no servidor) e de um disparo: com `pg_net`
  (go-live) ou chamado por uma Edge Function agendada. Até lá, o resumo diário fica **dentro do Centro de Comando**.
- **WhatsApp para o dono:** só com NEXA contratado e modelos aprovados pela Meta (fora da v1).

## 8. Critérios de conclusão do produto (v1 = Ondas 0–2)

- Sinais de M01, M02, M03 (com mínimo) e M05 funcionando com dados reais, sem IA e sem `pg_net`.
- Nenhum sinal duplicado; todo sinal com evidência numérica e os 5 campos.
- Ações do Nível 3 executadas só por quem tem a permissão, idempotentes e auditadas.
- Isolamento entre lojas e permissões provados no `test:db`; morge intacta; nada de dados fictícios.
