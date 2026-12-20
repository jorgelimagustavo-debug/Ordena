# Redesign da interface (celular e computador)

Objetivo: no celular, **operação rápida**; no computador, **painel de gestão**. Mesma linguagem visual e os mesmos
componentes nos dois. Sem mudança no banco, nas regras de negócio, nas permissões ou nos planos.

## 1. Estrutura atual (análise)

| Camada | Onde | Situação |
|---|---|---|
| Rotas | `src/App.tsx` | `/app/:slug/*` dentro de `AppShell`; o Início é a rota índice (`Dashboard.tsx`). |
| Casca | `src/components/PanelShell.tsx` + `AppShell.tsx` | Uma lista de navegação para 3 larguras: barra de atalhos embaixo + gaveta (celular), trilho de ícones (tablet) e barra lateral com grupos (≥ 1024 px). Rodapé com "Ver loja pública", "Painel MASTER" e "Sair". |
| Design System | `src/index.css` (tokens) + `src/components/ui.tsx` + `components/ui/*` (shadcn) | Grafite `ink`, papel `paper`, laranja da marca, estados `success`/`warning`/`danger`/`info`, raios `control`/`card`/`sheet`, sombras `e1–e3`, fonte Manrope. |
| Início (antes) | `Dashboard.tsx` | 4 cartões iguais, Radar, gráfico de 7 dias e uso do plano. Mesma montagem no celular e no computador, sem ações rápidas, sem período e sem últimos pedidos. |
| Dados | `dashboard_summary`, `report_sales`, `useRadar` | Já existem e respeitam a RLS por loja. O redesign só os reaproveita. |

## 2. Nova estrutura de componentes e páginas

```
src/lib/dashboard.ts              cálculos puros do Início (período, série diária, ticket médio, comparação com ontem,
                                  cozinha, itens de atenção) + dashboard.test.ts
src/components/dashboard.tsx      peças do Início, reutilizáveis nas outras telas:
  Panel                           superfície padrão (cartão branco, raio sheet, sombra e1)
  StoreStatus                     selo Loja aberta / Pedidos pausados / Loja fechada
  QuickActions                    3 ações do celular (Novo pedido, Ver pedidos, Compartilhar loja)
  Metric                          indicador (rótulo, valor, dica, tendência, destaque laranja)
  PendingHero                     destaque do celular para "Aguardando confirmação"
  EmptyToday                      dia zerado + "Compartilhar loja pública"
  SalesChart                      barras de 7/30 dias, hoje em destaque, tabela para leitor de tela
  AttentionList / RecentOrders    "O que precisa de atenção agora" e "Últimos pedidos"
  shareStore()                    menu nativo de compartilhar ou cópia do link
src/pages/app/Dashboard.tsx       uma página, uma grade: a ordem e o tamanho mudam com a largura
```

Montagem do Início:

- **Celular (< 1024 px):** topo com o nome e a situação da loja → ações rápidas → "Aguardando confirmação" em
  destaque (ou o empty state) → Pedidos, Vendas, Recebido e Em preparo (2×2) → atenção + Radar → gráfico de 7 dias
  → últimos 4 pedidos → Resumo do dia → uso do plano. Barra de baixo: **Início, Pedidos, Cozinha, Menu**.
- **Computador (≥ 1024 px):** cabeçalho com período (Hoje / 7 dias / 30 dias), "Resumo do dia e fechamento",
  "Ver loja pública", "Painel MASTER" (só equipe da plataforma) e "Novo pedido" → 5 métricas em linha (Pedidos,
  Vendas, Ticket médio, Recebido, Aguardando) → gráfico + últimos pedidos à esquerda, atenção + Radar e uso do plano
  à direita.

Regras de dados (nada inventado):

- "Hoje" vem do `dashboard_summary`; 7 e 30 dias, do `report_sales`, só para quem tem `reports.view`. Sem essa
  permissão, aparecem só "Hoje" e "7 dias" (série do Início), e o recebido do período fica "—".
- Ticket médio sem pedidos = "—". A comparação "vs ontem" só aparece quando ontem teve movimento.
- "Em preparo" = confirmados + em preparo, a partir dos pedidos em aberto do Radar. Sem `orders.view`, o cartão vira
  "Em andamento" com o número do servidor.
- Os últimos pedidos mostram só o primeiro nome do cliente, nunca o telefone. A lista exige `orders.view`.
- "Novo pedido" abre `Pedidos?novo=1`, que abre o mesmo lançamento manual de antes, só com `orders.create`.

Contratos mantidos para os testes: título "Início", link "Resumo do dia e fechamento", aviso do Contas a pagar,
texto "ORDENA Radar" com até 3 alertas (`radar-alert-*`) e o link "Abrir o ORDENA Insight".

## 3. Próximas etapas propostas (não feitas)

1. **Barra lateral do computador em 3 grupos** (Operação do dia, Gestão, Configurações e conta): muda os grupos
   conferidos em `e2e-nav` e `tests/e2e/nav.spec.ts`. Fazer junto com a atualização desses testes.
2. Levar `Panel`, `Metric` e `StoreStatus` para Pedidos, Cozinha, Resumo do dia e Relatórios.
3. Cartão "Agora na operação" (mesas ocupadas, comandas abertas, entregas em rota e reservas), com leituras próprias
   e protegidas pela RLS.
4. Fonte: hoje é Manrope (marca). Trocar para Inter/SF é uma decisão de marca, porque muda todas as telas.

## Verificação

- `scripts/ui-mock/inicio.mjs`: Supabase todo simulado, Android (Pixel 7) e computador (1440 px), com pedidos e com
  o dia zerado. São 42 verificações e capturas de tela.
- `src/lib/dashboard.test.ts`: 9 testes.
