# Auditoria técnica — Evolução da Engenharia de Software (Etapa 1)

Data: 15/12/2026. Base: main `ca3aa2c` (código igual a `5f70d4f`). Somente leitura: nenhuma alteração de banco, RLS,
planos, morge ou funcionalidade. Fontes: repositório, `/docs` (13 documentos, 2.614 linhas), banco de produção
(consultas de leitura e advisors do Supabase) e a bateria E2E da publicação da etapa 5.

## 1. Mapa do projeto

| Item | Situação |
|---|---|
| Stack | React 19.3, TypeScript 7 (strict, `noUnused*`), Vite 8, Tailwind 4 (`@theme` em `src/index.css`), react-router 7, supabase-js 2.120, lucide-react. Só 7 dependências de produção |
| Código | 16,1 mil linhas em `src`: 42 páginas (25 do estabelecimento, 8 MASTER, 9 públicas), 15 componentes, 61 arquivos em `lib` (31 módulos + 30 testes) |
| Rotas | `App.tsx`: tudo com `lazy`. Públicas (`/`, `/lojas`, `/pedidos`, auth, legal, `/pedido/:token`, `/:slug`), `/app/:slug/*` (24 telas dentro do `AppShell`, guardadas por `RequireAuth` + `TenantRoute`), `/master/*` (7 telas, `RequirePlatform`) |
| Layouts | `PanelShell` (base), `AppShell` (claro), `MasterShell` (escuro), `discovery/shell` (tema noturno da home) |
| Kit de UI | `components/ui.tsx` (483 linhas, 29 exports: Button, Field, Input/Select/Textarea, Card, Badge, Skeleton*, LoadError, Empty, Alert, Modal, Drawer, confirmAction, PageHeader, Stat, Menu, SegmentedControl, Table, Toast) + `gates.tsx` (FeatureGate, LockedFeature, LimitMeter, useAction) |
| Dados | `useData` (carga + recarga, só a resposta mais nova vale), `useTenant` (plano, permissões, limites), `useAuth`. Tempo real por `supabase.channel` nas telas operacionais |
| Servidor | Sem backend próprio. 37 migrações, RPCs `security definer` com `search_path=''`, schema `private` fora da API, 6 Edge Functions, `api/loja.ts` (prévia de link da loja na Vercel), pg_cron das assinaturas |
| Testes | `vitest` 338 testes (só lógica pura, ambiente node); `npm run test:db` com 16 arquivos SQL (Postgres 16 + shim); 17 suítes E2E em `scripts/e2e-*.mjs` (1.043 verificações) + prévia de links (24); simulações de cobrança e de importação por IA |
| Ferramentas | `npm run build` = `tsc -b && vite build`. **Sem ESLint, Prettier, CI, Storybook ou Playwright no `package.json`** |

## 2. O que já funciona (com evidência)

- **Isolamento entre estabelecimentos**: RLS ligada em 52/52 tabelas públicas (101 políticas), chaves compostas
  `(tenant_id, id)`, gatilho `prevent_tenant_change`, escritas sensíveis só por RPC. As duas tabelas com RLS e sem
  política (`directory_hidden`, `tenant_order_counters`) são de propósito: acesso só por função. Os 7 `security definer`
  executáveis por `anon` são a API pública intencional (vitrine, cotação, pedido, acompanhamento, diretório, slug, wa.me).
- **Planos e permissões**: checados no banco (`P0402`/`P0403`/`42501`), o front só exibe (`FeatureGate`, `useAction`).
  Hashes de planos, entitlements e permissões da morge iguais antes/depois de cada publicação.
- **Fluxos cobertos por E2E real em produção** (bateria de 15/12): navegação 180, UI 70, dono vazio 53, turno 32,
  impressão 32, pedidos 48, vitrine 71, cardápio 38, importação 62, assistente 30, equipe 49, dono com dados 39,
  público 77, pausa 32, mesas 52, despacho 125, rotas 53.
- **Procedimento de publicação maduro**: bundle de backup, baseline de hashes, fast-forward do main, bateria em lojas
  `qa-*`, backup por dono + exclusão protegida, morge-check e registro no PROGRESS.
- **Design System documentado** (`DESIGN-SYSTEM.md`, rota viva `/app/<loja>/design-system`), contratos de nomes
  acessíveis usados pelos E2E, alvos de toque ≥ 44 px verificados no celular.
- **Segurança de front**: só chave publicável, nenhum `dangerouslySetInnerHTML`, nenhum `console.log`, cabeçalhos
  `nosniff`/`DENY`/`Permissions-Policy` (geolocalização bloqueada) na Vercel, `.env*` e bundles fora do git.

## 3. O que precisa de melhoria

### 3.1 Defeitos e lacunas de estado (prioridade alta)
| # | Achado | Onde | Efeito |
|---|---|---|---|
| A1 | Erro de carga ignorado: `useData` devolve `error`, mas as telas não mostram | `Orders`, `Dispatch`, `Deliveries` (e públicas `DeviceOrders`, `OrderTracking`, `Onboarding`, `Stores` sem estado de erro próprio) | Queda de rede parece "nenhum pedido" na fila, na Central e em Entregas |
| A2 | Ações concorrentes sem padrão comum | cada tela controla o "gravando" do seu jeito: `Menu` desativa os botões; a Central ignorava o clique sem aviso até `5f70d4f` | O mesmo clique perdido pode reaparecer em telas novas |
| A3 | Telas sem `<Empty>` (revisar quais têm lista ou indicador que pode vir vazio) | `Dashboard`, `Crm`, `Reports`, `Analytics`, `Team`, `MenuImport` | Possível tela em branco sem orientação para loja nova |
| A4 | Recarga sem tempo limite | `useData` + `supabase-js` sem timeout | Uma requisição presa mantém botões em "carregando" |

### 3.2 Consistência técnica e visual
- Rótulos e mapas duplicados: `one()` em `Dispatch` e `Deliveries`; rótulos de status em `whatsapp.ts`, telas e
  `dispatch.ts`; motivos de ocorrência em `dispatch.ts` e `courierRoute.ts` (este já reaproveita, mas o padrão não é geral).
- 30 usos de cores cruas do Tailwind (`red/amber/emerald-*`) em 10 arquivos, inclusive `gates.tsx` e `ui.tsx`, fora dos
  tokens `danger/warning/success`.
- 76 `<button>` nativos em 23 arquivos ao lado de `Button`/`IconButton` (parte é legítima: chips, cartões clicáveis).
- Arquivos grandes demais para revisar e testar: `Storefront` (901), `Dispatch` (604), `Tables` (563), `ui.tsx` (483).
- Tipos do banco escritos à mão (não há `supabase gen types`): renomear coluna só aparece em E2E.
- Comentários `eslint-disable` existem, mas o ESLint não está instalado: as regras de hooks não são verificadas.
- O `pointer-coarse:min-h-11` do botão base vence classes `min-h-*` (achado da etapa 5; contornado com `h-*`).

### 3.3 Testes e fluxo
- E2E em scripts próprios: 20 cópias de `ok`, 13 de `must`, 8 de `flat`, 5 de `login`; Playwright vem de
  `/opt/node22/lib/node_modules` (1.63.0, fora do `package.json`). Sem relatório, trace, paralelismo ou repetição.
- A bateria (`battery-h.sh`), o provisionamento de QA, o backup e o morge-check vivem fora do repositório.
- Vitest só em lógica pura: nenhum teste de componente (estados, foco, teclado).
- Sem CI: typecheck, testes e build só rodam quando alguém roda. Prévia da Vercel do `fase-h-wip` protegida (302),
  então não serve para E2E automático sem token de bypass.
- Nomes dos arquivos de migração locais (`20261213…`, `20261214…`) diferem das versões registradas em produção
  (última `20261212193235`): conhecido, mas sem nota que explique.

### 3.4 Banco (só registro, sem mudança nesta fase)
- Advisors de desempenho: 4 chaves estrangeiras sem índice (`menu_import_items` ×2, `table_sessions` ×2), 17 tabelas
  com políticas permissivas múltiplas no SELECT (padrão `*_select` + `*_write`), 11 índices nunca usados.
- Advisor de segurança: proteção contra senhas vazadas desligada (já listada em `SECURITY.md`; ação do proprietário no
  painel do Supabase, se o plano permitir).

### 3.5 Acessibilidade e mobile
- Boa base (contratos de nomes, foco, 44 px, sem rolagem lateral nas suítes). Faltam: verificação automática (axe) em
  todas as telas, teste de teclado nos diálogos (`Modal`, `Drawer`, `Menu`) e contraste do tema noturno em componentes
  isolados.

### 3.6 Documentação desatualizada
- `ARCHITECTURE.md`: rotas sem `mesas`, `despacho`, `resumo`, `cardapio/importar`, `lojas`, `pedidos`; lista de Edge
  Functions sem `menu-import-extract`; Realtime sem `delivery_runs`; trecho "Planejado (etapas 3–7)" já entregue.
- `DATABASE_SCHEMA.md`: faltam `dining_tables`, `table_sessions`, `menu_imports`, `menu_import_items`,
  `tenant_print_settings`, `directory_hidden`.
- `PROJECT_PLAN.md`: tabela de fases ("telas escritas e compiladas", "Implantação pendente") e riscos ("sem repositório
  GitHub", "Projeto 02") de antes da produção.
- `PROGRESS.md` com 930 linhas: histórico útil, difícil de consultar.

## 4. Plano das Etapas 2 a 6

Regras para todas: trabalho no `fase-h-wip`; a bateria atual (`scripts/e2e-*.mjs`) continua sendo a oficial até a
nova cobrir o mesmo número de verificações; nenhuma mudança de banco; dependências novas só de desenvolvimento
(`devDependencies`), sem efeito no bundle de produção (conferido pelo hash dos chunks); cada etapa fecha com
typecheck, 338+ unitários, `test:db`, build e as 17 suítes verdes.

### Etapa 2 — Playwright Test (estrutura, sem reescrever tudo de uma vez)
> Andamento (15/12/2026): passos 1 a 3 feitos no `fase-h-wip` (`ui`, `nav` e prévia do link migradas, com as mesmas verificações). Detalhes em `tests/e2e/README.md`.

1. `@playwright/test` fixado em **1.63.0** (a mesma versão do navegador instalado) e `playwright.config.ts` com projetos
   `desktop`, `iphone-13` e `iphone-se`, `baseURL` por `BASE_URL`, trace e vídeo só em falha, relatório HTML fora do git.
2. `e2e/support/`: fixtures que substituem as 20 cópias (`ok` → `expect.soft`, `until` → `expect.poll`, `login`,
   `open`, `toast`, cliente Supabase por conta QA lida de `QA_*_FILE`). Nenhuma chave de serviço nos testes.
3. Primeiro lote **só leitura**: páginas públicas, login, vitrine e prévia de links (porta de `e2e-public`, `e2e-nav` e
   `check-link-preview`). Contagem de verificações igual à suíte antiga antes de trocar.
4. Migração suíte a suíte (ordem: `ui` → `owner` → `menu` → `orders` → `staff` → `tables` → `dispatch` → `routes`).
   Por duas publicações, as duas versões rodam lado a lado; só então a antiga sai.
5. `scripts/battery.sh`, provisionamento (SQL com hashes gerados na hora, sem senhas no repositório), backup e
   exclusão protegida e `morge-check` entram no repositório, parametrizados e sem credenciais.
6. Acessibilidade automática com `@axe-core/playwright` (dependência nova, **pede aprovação**) em cada tela coberta.

### Etapa 3 — Storybook (catálogo vivo do Design System)
1. Antes de instalar: confirmar a versão do Storybook compatível com Vite 8 e React 19 (`@storybook/react-vite`). Se não
   houver, parar e trazer a alternativa.
2. Usa o mesmo `vite.config.ts` e o `index.css` (tokens reais); **sem Supabase**: provedores falsos de
   `Auth`/`Tenant`/`Toast` com dados de fixture marcados como exemplo (nunca em produção).
3. Histórias primeiro para `ui.tsx` (29 peças) e `gates.tsx`, cada uma com os estados **carregando, vazio, erro,
   sucesso, desativado**, temas claro, escuro (MASTER) e noturno, e viewports de celular.
4. Depois: `PanelShell`, `DeliveryRuns`, `StorePause`, `SoldOutToggle`, componentes da descoberta e os cartões do
   entregador (`StopCard`/`RouteCard`, extraídos sem mudar o comportamento).
5. Addons de acessibilidade e de interação (teclado nos diálogos). `storybook-static` fora do git; publicação num
   projeto separado da Vercel é **decisão do proprietário**. A rota `/app/<loja>/design-system` fica até o Storybook
   cobrir tudo que ela mostra.

> Andamento (15/12/2026): passos 1 a 3 e o `PanelShell` e a descoberta do passo 4 feitos no `fase-h-wip` (Storybook 11.0.5,
> 83 histórias, sem Supabase, bundle de produção idêntico). `DeliveryRuns`, `StorePause`, `SoldOutToggle` e os cartões do
> entregador dependem da extração das partes visuais. Detalhes em `docs/STORYBOOK.md`.

### Etapa 4 — Qualidade
1. ESLint 9 (flat config) com `typescript-eslint`, `react-hooks` e `jsx-a11y`, primeiro como relatório, com erros só em
   arquivos novos; sem reformatação em massa (Prettier só se aprovado, num commit isolado).
2. Corrigir as lacunas A1–A4 (só tela): `LoadError` com "Tentar de novo" mantendo os últimos dados nas três telas
   operacionais; um `useBusyAction` comum (botões desativados enquanto outra ação grava, como em `5f70d4f`); estados
   vazios faltantes; tempo limite na recarga. Cada correção com história no Storybook e verificação E2E.
3. Unificar duplicações (`one()`, rótulos de status em `lib/`), trocar cores cruas por tokens e quebrar `Storefront`,
   `Dispatch` e `Tables` em componentes menores sem mudar nomes acessíveis (os contratos E2E protegem).
4. Tipos gerados do banco (`supabase gen types`, só leitura do esquema) adotados aos poucos.
5. Testes de componente (`@testing-library/react` + `jsdom`, **pede aprovação**) para Modal, Menu, Drawer e formulários.
6. Banco: registrar índices de FK e políticas múltiplas como proposta de migração futura, para aprovação separada.

> Andamento (15/12/2026, `fase-h-wip`): passo 1 feito (ESLint 9 como diagnóstico: 0 erros, 45 avisos listados em
> `docs/PROGRESS.md`); passo 2 feito nas três telas operacionais (`LoadError` por seção, `StaleDataAlert` mantendo os
> últimos dados, `useBusy` comum e tempo limite de 20 s em `useData`), com histórias e `tests/e2e/load-errors.spec.ts`;
> do passo 3, só as cores cruas viraram tokens. Quebra de `Storefront`/`Dispatch`/`Tables` e os passos 4 a 6 seguem pendentes.

### Etapa 5 — Fluxo de desenvolvimento
1. GitHub Actions em push/PR para `fase-h-wip` e `main`: `npm ci`, typecheck, lint, vitest, `test:db` (Postgres 16 no
   runner), build e Storybook build; Playwright só leitura contra o build local.
2. E2E com escrita na CI: Supabase local (`supabase start`) com as 37 migrações e contas criadas no próprio banco
   descartável; produção continua manual, no procedimento atual.
3. Para E2E na prévia da Vercel: token de bypass da proteção como secret do GitHub (**ação do proprietário**).
4. Proteção do `main` (só fast-forward com CI verde) e modelo de PR: **ação do proprietário** no GitHub.
5. `npm run check` reunindo tudo; nota no repositório explicando as versões das migrações.

### Etapa 6 — Documentação
1. Atualizar `ARCHITECTURE.md`, `DATABASE_SCHEMA.md` e `PROJECT_PLAN.md` (achados da seção 3.6).
2. `docs/TESTES.md`: pirâmide (unitário, SQL, componente, Storybook, E2E), como provisionar QA, exclusão protegida,
   morge-check e o procedimento de publicação.
3. `CONTRIBUTING.md`: branches, commits, checklist de tela nova (DS §7) com história e E2E obrigatórios.
4. `DESIGN-SYSTEM.md` apontando para o Storybook; `PROGRESS.md` com índice e histórico antigo em arquivo separado.

### Ordem e dependências
Etapa 2 (passos 1–3) e Etapa 4 (passo 1, só relatório) podem andar juntas; Storybook (3) antes das correções de estado
(4.2) para cada correção nascer com história; CI (5) depois de lint e Playwright existirem; documentação (6) fecha cada
etapa e consolida no fim.

### Decisões que dependem do proprietário
- Aprovar `@axe-core/playwright`, `@testing-library/react` + `jsdom` e Prettier (todas só de desenvolvimento).
- Onde publicar o Storybook (projeto separado na Vercel ou só local/CI).
- Token de bypass da prévia da Vercel e proteção do `main` no GitHub.
- Proteção contra senhas vazadas no Auth do Supabase.
