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

## 3. Barra lateral em 3 grupos (feito)

| Grupo | Itens (só aparecem com a permissão; recurso fora do plano aparece com cadeado) |
|---|---|
| (sem grupo) | Início |
| **Operação do Dia** | Pedidos, Comandas e mesas, Cozinha, Central de Despacho, Entregas, Minhas entregas |
| **Gestão** | Resumo do dia, ORDENA Insight, Relatórios, Análises, Financeiro, Contas a pagar, Cardápio, Combos, Estoque, Promoções, Cupons, Clientes, CONNECT CRM, WhatsApp e divulgação |
| **Configurações e Conta** | Configurar loja, Configurações, Equipe, Plano e assinatura |

Rótulos, rotas e permissões de cada item continuam os mesmos; mudou só o grupo e a ordem. O rodapé continua com
"Ver loja pública", "Painel MASTER" (só equipe da plataforma) e "Sair". Os testes que conferem grupos foram
atualizados no mesmo commit (`e2e-nav`, `tests/e2e/nav.spec.ts`, `e2e-comandas`, `e2e-tables`, `e2e-payables`).

## 4. Próximas etapas propostas (não feitas)

1. Levar `Panel`, `Metric` e `StoreStatus` para Pedidos, Cozinha, Resumo do dia e Relatórios.
2. Cartão "Agora na operação" (mesas ocupadas, comandas abertas, entregas em rota e reservas), com leituras próprias
   e protegidas pela RLS.
3. Fonte: continua Manrope (decisão desta etapa). Trocar para Inter/SF muda todas as telas.

## Verificação (local, 21/12/2026)

- typecheck (app, E2E e Storybook) limpo; ESLint com 39 avisos (o mesmo número do `main`); vitest 576/576 (9 novos).
- `scripts/ui-mock/inicio.mjs` (Supabase todo simulado; Android Pixel 7 e computador 1440 px, com pedidos e com o dia
  zerado): 42/42.
- Banco local (Supabase CLI), build do branch:
  - Playwright 42 ok (6 pulados); `e2e-nav` 174/174 (3 grupos); `e2e-ui` 70/70; `e2e-shift` 32/32;
    `e2e-insight` 43/43 (cartão do Radar no Início com 3 alertas e link do Insight); `e2e-payables` 55/55 (aviso no
    Início e link "Ver contas a pagar"); `e2e-staff` 49/49 (cozinha e entregador na barra de baixo); `e2e-orders`
    48/48; `e2e-tables` 52/52; `e2e-dispatch` 132/132;
  - `e2e-owner` 38/39: a falha é a conhecida "barra de hoje", a mesma do `main`;
  - `e2e-wizard` 28/29: falha a prévia do link (depende da função de borda da Vercel, que não existe no
    preview local). No `main`, o mesmo teste dá 27/29;
  - `e2e-comandas` para em "Histórico com filtros" também no `main`: o filtro "hoje" usa a data do navegador
    (UTC) e a bateria rodou depois das 21h de Brasília. Não tem relação com o redesign.
- O primeiro E2E com o banco achou dois contratos que o Início novo tinha quebrado (título "Início" exato e gráfico
  com nome "Gráfico de vendas dos últimos 7 dias"); os dois foram restaurados.
- Sem mudança no banco, nas permissões, nos planos, nos preços, no ORDENA Insight, no PostHog ou no n8n. Nada
  publicado: só o branch `feat/redesign-inicio` foi enviado.

## Revalidação sobre o `main` com a Fase 4 publicada (21/12/2026)

- O branch foi rebaseado sobre o `main` atual (`5916390`: Comandas fase 4 em produção, migração 0046). Só dois arquivos
  eram mexidos pelos dois lados: `docs/PROGRESS.md` (as duas entradas mantidas) e `scripts/e2e-tables.mjs` (juntou
  sozinho: a Fase 4 mudou os passos de impressão, o redesign só o nome do grupo "Operação do Dia").
- **Sem conflito com cozinha e impressão:** a Fase 4 não criou rota nem item de menu. A impressão incremental, o
  "Entregue ao cliente" e a impressão automática vivem dentro de `Tables.tsx` (Comandas e mesas), e `/app/cozinha`
  continua o mesmo item. Na barra lateral nova, "Comandas e mesas" e "Cozinha" ficam em Operação do Dia, e a barra de
  baixo do celular mantém Início, Pedidos, Cozinha e Menu. O Início não lê nem grava nada das tabelas novas da 0046.
- Erro de lint herdado do `main`: `scripts/e2e-cozinha.mjs` tinha uma variável sem uso (`suco`), que deixava o
  `main` com 1 erro de ESLint. A variável foi removida neste branch (o produto continua sendo criado).
- Resultados (build do branch rebaseado, banco local com a 0046):
  - typecheck (app, E2E e Storybook) limpo; ESLint 0 erros e 39 avisos; vitest 590/590 (576 + 14 da cozinha);
  - mock do Início 42/42;
  - Playwright 42 ok (6 pulados); `e2e-nav` 174/174; `e2e-ui` 70/70; `e2e-insight` 43/43 (Radar no Início);
    `e2e-payables` 55/55; `e2e-staff` 49/49; `e2e-orders` 48/48; `e2e-tables` 52/52; **`e2e-cozinha` 47/47**
    (impressão incremental, reimpressão, "Entregue ao cliente" e `/app/cozinha` com o menu novo);
  - `e2e-owner` 38/39: a falha conhecida "barra de hoje", a mesma do `main`;
  - `e2e-comandas`: 38 passos ok e parada em "Histórico com filtros", a mesma falha do `main` (filtro "hoje" pela
    data UTC do navegador; a bateria rodou depois das 21h de Brasília).
  - Na primeira rodada, o Playwright teve 3 falhas "fetch failed" porque o servidor local de convites não subiu (erro
    no roteiro de teste). Com o servidor no ar, deu 42 ok.
  - Limpeza do QA local: 0 lojas e 0 contas restantes.
- Situação: publicado.

## Publicação (21/12/2026)

- Merge por fast-forward do `main` (e do `fase-h-wip`) para `439529b`. Deploy de produção
  `dpl_9QND9S7F4oWTq5WWwsmeQhUFaasN` READY em www.ordenaapp.com.br. Nenhuma migração.
- Antes e depois: retrato do banco idêntico (morge, `teste-basic-d2b941`, planos, preços, ORDENA Insight, papel Garçom,
  pedidos, Financeiro e comandas); backup `pre-redesign-5916390.bundle`; Vercel só com as variáveis do Supabase
  (PostHog e n8n desligados).
- Produção, só leitura: bundle sem segredos nem rastros de teste; navegação pública e `/app`, `/app/pedidos`,
  `/app/mesas` e `/app/cozinha` sem erros de JavaScript; mock do Início contra o bundle publicado 42/42 (Supabase
  simulado, sem chamada ao projeto real). Nenhum dado de teste gravado.
