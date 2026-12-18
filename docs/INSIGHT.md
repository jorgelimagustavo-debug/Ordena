# ORDENA Insight (Radar da operação)

Centro de monitoramento da loja, no painel do estabelecimento. Ele lê os **dados reais** da própria loja e mostra três coisas: pedidos que passaram do tempo, produtos com problema e o resumo do dia.

**O que o Insight não faz nesta versão:**
- não grava nada;
- não cria tabela, migração, RPC nem Edge Function;
- não usa IA nem dependência nova;
- não usa dados de demonstração.

## Onde fica

| Local | O que mostra |
|---|---|
| **Menu › Operação › ORDENA Insight** (`/app/:slug/insight`) | A tela completa: indicadores, alertas do Radar, pedidos atrasados, produtos com atenção e resumo de hoje. |
| **Início** (cartão "ORDENA Radar") | Só os 3 alertas mais importantes e um link para o Insight. Os números do dia não se repetem, porque o Início já mostra "Pedidos hoje" e "Vendas hoje". |

**Por que uma tela própria:** a tela do Insight não repete o Início nem o Resumo do dia. Cada indicador tem um link para a tela que já resolve o problema: a fila de Pedidos, o Cardápio ou o Resumo do dia e fechamento.

## Dados usados (tabelas que já existiam)

| Uso | Tabela e campos | Política (RLS) |
|---|---|---|
| Pedidos em aberto | `orders` (`id, number, status, fulfillment, zone_id, created_at`), até 500, com status `pending`, `confirmed`, `preparing`, `ready` ou `out_for_delivery` | `orders_select`: `orders.view` |
| Pedidos de hoje e mais vendido | `orders` com `order_items(product_id, combo_id, name, quantity)`, dentro da janela do dia no fuso da loja (`tenants.timezone`, a mesma do Resumo do dia), paginado | `orders.view`; os itens seguem a política `order_items_select` |
| Tempo estimado | `tenant_settings.estimated_minutes` e `delivery_zones.estimated_minutes` | já liberado para membros da loja |
| Produtos | `products` (`name, description, price, image_path, is_active, sold_out_until, track_stock, stock_qty`) com `product_addon_groups(min_select, product_addons(price, is_active))`, até 2000 | `products_select`: `products.view` ou `inventory.view` |

**Isolamento entre lojas:** toda consulta filtra por `tenant_id` da loja aberta e passa pela RLS. O canal de tempo real (`radar-<tenant_id>`) escuta só `orders` com `tenant_id=eq.<loja>`, e a RLS do Realtime filtra de novo.

**Links diretos:** os links `?pedido=` e `?produto=` buscam o registro com o mesmo filtro. Um id de outra loja não abre nada, como o teste E2E confere.

## Regras (`src/lib/radar.ts`, funções puras e testadas)

As regras reaproveitam as das telas que já existiam, para os números do Insight baterem com os delas.

- **Pedido atrasado.** Usa `estimateFor` e `orderTiming` (`lib/orderQueue`), as mesmas regras da fila de Pedidos e da Cozinha.
  - **Atrasado:** passou do tempo estimado da loja. Em entrega, vale o tempo da região, se ela tiver um.
  - **Prioridade alta:** atraso de 15 min ou mais, ou aguardando confirmação há 20 min ou mais.
  - **Sem tempo estimado configurado:** o pedido só entra depois de 2 h em aberto.
  - **Ficam de fora:** concluídos e cancelados.
- **Produto indisponível.**
  - **Desativado:** `is_active = false`. É uma sugestão para conferir.
  - **Esgotado hoje:** `sold_out_until` ainda no futuro.
  - **Sem estoque:** `track_stock` com `stock_qty ≤ 0`. Só conta se o plano tem o recurso `inventory_management`, a mesma regra que o servidor usa no pedido.
- **Cadastro incompleto.** Vale só para produtos ativos.
  - **Sem preço:** prioridade alta. O preço considerado é o que o cliente vê na vitrine (`displayPrice`, "a partir de", com adicionais obrigatórios ativos).
  - **Sem descrição.**
  - **Sem foto.**
- **Resumo do dia.**
  - **Recebidos:** todos os pedidos do dia, inclusive os cancelados, que são informados à parte.
  - **Concluídos:** pedidos com status `delivered`.
  - **Faturamento registrado:** soma dos pedidos não cancelados. É o mesmo valor de `summarize().sales` (Resumo do dia) e de `dashboard_summary.today_sales` (Início).
  - **Mais vendido:** soma das quantidades dos pedidos válidos, agrupada por produto, combo ou nome. Só aparece com **3 pedidos válidos ou mais**; antes disso a tela diz "Ainda sem dados suficientes". Empates são citados.
- **Alertas (níveis).** Ordem de prioridade:
  1. Prioridade alta (vermelho): pedidos muito atrasados e produtos sem preço.
  2. Atenção (âmbar): pedidos atrasados e produtos indisponíveis agora.
  3. Sugestão (cinza): sem foto, sem descrição e desativados.

  Cada alerta leva à seção da tela, ou, no Início, à fila de Pedidos ou ao Cardápio.

## Permissões

| Perfil | O que vê |
|---|---|
| Proprietário / gerente | Tudo. |
| Perfil com `dashboard.view` e `orders.view`, sem `products.view` | Atrasos, faturamento e resumo. Não vê nada de produtos, porque a tela nem consulta e a RLS também bloquearia. |
| Perfil com `dashboard.view` e `products.view`, sem `orders.view` | Só produtos. |
| Cozinha, entregador (sem `dashboard.view`) | Não aparece no menu. Pelo endereço direto, aparece "Seu perfil não tem acesso ao Radar da loja", sem consultar nada. |
| Sem `products.edit` | Vê os produtos, mas sem o botão "Editar". |

`t.can()` também respeita o plano: sem o recurso `order_management` ou `product_management`, o bloco correspondente some.

## Atualização sem recarregar a página

- **Pedidos:** atualizam em tempo real pelo Supabase Realtime em `orders`, com espera de 0,8 s para juntar mudanças seguidas.
- **Relógio:** a cada 30 s, para o atraso crescer na tela.
- **Produtos:** a cada 60 s e quando a aba volta a ficar visível. A tabela `products` não está na publicação do Realtime e o Insight não a adiciona, para não mexer no banco.
- **Botão "Atualizar":** relê tudo.

## Arquivos

| Arquivo | Papel |
|---|---|
| `src/lib/radar.ts` | Regras puras: `lateOrders`, `productIssues`, `customerPrice`, `daySummary`, `topProduct`, `buildAlerts`. |
| `src/lib/radar.test.ts` | 15 testes unitários das regras. |
| `src/lib/useRadar.ts` | Consultas (RLS e `tenant_id`), permissões, tempo real e atualização periódica. |
| `src/components/Radar.tsx` | `AlertList`, `LevelBadge`, `Indicator` e `AllClear`, com o kit de UI e os tokens de cor da ORDENA. |
| `src/pages/app/Insight.tsx` | A tela. |
| `src/pages/app/Dashboard.tsx` | Cartão compacto "ORDENA Radar" no Início. |
| `src/App.tsx`, `src/components/AppShell.tsx` | Rota `insight` e item do menu (`dashboard.view`, grupo Operação). |
| `src/pages/app/Orders.tsx` | `?pedido=<id>` abre a janela do pedido. Se o pedido não está na aba atual, ele é buscado com o filtro da loja. Depois o parâmetro sai da URL. |
| `src/pages/app/Menu.tsx` | `?produto=<id>` abre a edição do produto, só com `products.edit`. Depois o parâmetro sai da URL. |
| `scripts/e2e-insight.mjs` | E2E contra o backend real, em lojas de QA. |

## Teste E2E (`scripts/e2e-insight.mjs`)

Usa duas lojas de QA novas, um membro com o papel Cozinha e um membro com um papel personalizado "só pedidos". O roteiro:

- **Preparação:** cria 5 produtos (completo, sem preço, sem foto, esgotado hoje e desativado) e 5 pedidos (concluído, em preparo, aguardando, cancelado e confirmado), mais um produto e um pedido na outra loja.
- **Valores do servidor:** confere os números com `dashboard_summary`.
- **Banco (RLS):** cada loja não lê a outra; o perfil "só pedidos" não lê produtos; a cozinha não lê pedidos nem produtos.
- **Tela:** confere os indicadores, a ordem dos alertas, a lista de produtos (o produto completo fica de fora) e o resumo (recebidos, concluídos, faturamento e mais vendido).
- **Links:** "Editar" abre o produto certo e "Abrir" abre o pedido certo. Um link com pedido de outra loja não abre nada.
- **Tempo real:** um pedido novo entra no resumo sem recarregar a página.
- **Atraso:** com tempo estimado de 1 min, só os pedidos em aberto aparecem.
- **Início:** o cartão aparece com 3 alertas.
- **Permissões e isolamento na tela:** o perfil "só pedidos" não vê nada de produtos; a cozinha não vê o menu nem a tela; a outra conta não vê nada desta loja, e o Insight dela mostra só os dados dela.
- **Erros:** nenhum erro de JavaScript.

```bash
QA_OWNER_FILE=… QA_OTHER_FILE=… QA_OTHER_SLUG=qa-… QA_KITCHEN_FILE=… QA_ORDERS_ONLY_FILE=… BASE_URL=… ENV_FILE=… node scripts/e2e-insight.mjs qa-<loja> <pasta>
```

## Próximos passos possíveis (fora desta versão)

- Pôr `products` na publicação do Realtime. Isso exige migração e só deve ser feito com autorização.
- Configurar limites por loja, como os minutos de "prioridade alta" e o mínimo para o mais vendido. Isso exige campo novo em `tenant_settings`.
- Mostrar a tendência contra o mesmo dia da semana anterior, usando `report_sales`, que já existe.
