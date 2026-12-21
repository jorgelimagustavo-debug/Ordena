# Testes E2E com Playwright Test

Etapa 2 da evolução da engenharia (ver `docs/AUDITORIA_ENGENHARIA.md`). A **bateria oficial continua sendo
`scripts/e2e-*.mjs`** até cada suíte migrada ter o mesmo número de verificações e rodar lado a lado por duas
publicações. Só então a antiga sai.

## Comandos

| Comando | O que faz |
|---|---|
| `npm run test:e2e` | Todos os testes, em todos os projetos |
| `npm run test:e2e:file -- <arquivo ou filtro> [opções]` | Testes específicos. Ex.: `npm run test:e2e:file -- tests/e2e/ui.spec.ts --project=iphone-13` ou `npm run test:e2e:file -- nav.spec.ts -g MASTER` |
| `npm run test:e2e:ui` | Modo visual (UI mode). Num servidor sem tela: `npm run test:e2e:ui -- --ui-host=127.0.0.1 --ui-port=9323` |
| `npm run test:e2e:report` | Abre o relatório HTML da última execução (`playwright-report/`) |
| `npm run test:e2e:types` | Confere os tipos dos testes e helpers |
| `npm run test:e2e:remote` | O antigo `test:e2e` (backend, `scripts/e2e-remote.mjs`), com o nome novo |

## Projetos

`desktop` (1280×860), `iphone-13` e `iphone-se` (3ª geração) rodam tudo. `ipad-mini`, `ipad-pro-11` (trilho no
retrato) e `ipad-mini-paisagem` rodam só a navegação. Todos usam o Chromium instalado (revisão 1243, a mesma do
`@playwright/test` 1.63.0), como a bateria antiga.

Em falha ficam captura, trace, vídeo e contexto do erro em `test-results/`, e o relatório em `playwright-report/`.
As duas pastas estão no `.gitignore`: podem conter telas de lojas de QA.

## Variáveis (nenhum segredo no código)

| Variável | Para quê |
|---|---|
| `BASE_URL` | Onde o app está (padrão `http://localhost:4173`) |
| `ENV_FILE` | Arquivo com `VITE_SUPABASE_URL` e a chave **pública** `VITE_SUPABASE_PUBLISHABLE_KEY` (padrão `.env.local`). Chave secreta ou `service_role` é recusada |
| `QA_SLUG` | Loja de QA (`qa-*`/`teste-*`, marcada como teste; a morge é recusada) |
| `QA_OWNER_FILE` | JSON `{email,password}` do dono de QA, **fora do repositório** (dentro dele é recusado) |

Sem `QA_SLUG`/`QA_OWNER_FILE`, os testes que entram numa loja são pulados. A prévia do link é pulada em
`localhost`, porque depende da função `api/loja.ts` da Vercel.

## Helpers (`tests/e2e/helpers/`)

| Arquivo | Conteúdo |
|---|---|
| `fixtures.ts` | `test` do projeto: opção `layout` (mobile, rail, desktop) e fixture `qa` com as travas |
| `qa.ts` | Travas de escopo (`assertQaSlug`, `assertQaStore`), leitura das credenciais e cliente com a chave pública |
| `checks.ts` | `check(nome, condição, detalhe)` (verificação nomeada, não interrompe), `until`, `flat` |
| `page.ts` | `watchPage` (erros de JS, diálogos nativos, escritas no banco), `loginUI`, foco, rolagem, `isCurrent` |
| `env.ts` | Leitura do ambiente e recusa de chave administrativa |
| `checks-reporter.ts` | Totaliza as verificações por suíte e projeto, no formato "N/M verificações aprovadas" |
| `qa-local.mjs` | Provisionamento e limpeza **só no Supabase local** |

## Rodar no Supabase local

```bash
npx supabase start   # na pasta com as migrações; anote API_URL, PUBLISHABLE_KEY e DB_URL
```
Gere o build apontando para o stack local, sirva com `vite preview` e crie a loja de QA:
```bash
LOCAL_SUPABASE_URL=http://127.0.0.1:54321 LOCAL_SUPABASE_PUBLISHABLE_KEY=<chave pública local> \
LOCAL_DB_URL=<DB_URL local> QA_DIR=/caminho/fora/do/repo \
node tests/e2e/helpers/qa-local.mjs provision l1     # imprime QA_SLUG e QA_OWNER_FILE
```
Para o `e2e-owner ... com-dados`, a loja precisa ter vendas **hoje** (a loja local nasce vazia). Semeie antes, pelo
caminho do app (o dono configura pela RLS e o pedido entra pela vitrine pública, com `place_order`):
`QA_OWNER_FILE=<arquivo do dono> node tests/e2e/helpers/qa-local.mjs seed-sales <QA_SLUG>`. Sem isso, o passo
"barra de hoje" falha com a mensagem de pré-condição, não como defeito do gráfico.
Rode com `BASE_URL`, `ENV_FILE` (do stack local), `QA_SLUG` e `QA_OWNER_FILE`. Para limpar:
`node tests/e2e/helpers/qa-local.mjs cleanup`. O script recusa qualquer endereço que não seja localhost/127.0.0.1.

## Homologação e produção

Os testes nunca usam chave administrativa. Em produção, contas e lojas de QA continuam sendo criadas e apagadas
pelo procedimento de publicação (provisionamento com hash de senha, backup por dono e exclusão protegida), e os
testes recebem só `QA_SLUG` e `QA_OWNER_FILE`.

## Suítes migradas

| Suíte nova | Origem | Verificações (antiga → nova) | Validação |
|---|---|---|---|
| `ui.spec.ts` | `e2e-ui.mjs` | 70 (iPhone 13 + desktop) → as mesmas 70 + 35 no iPhone SE | Supabase local, 15/12/2026 |
| `nav.spec.ts` | `e2e-nav.mjs` | 180 (5 tamanhos) → as mesmas 180 + 38 no iPhone SE | Supabase local, 15/12/2026 |
| `link-preview.spec.ts` | `check-link-preview.mjs` | 24 → 24 | ordenaapp.com.br (só leitura), 15/12/2026 |

## Suítes novas (sem equivalente antigo)

| Suíte | O que cobre | Verificações | Validação |
|---|---|---|---|
| `team.spec.ts` | Equipe: "Como funciona", cartões por função, permissões recolhidas e formulário (só leitura); carregando, erro e vazio simulados (`page.route`); no Supabase local, adicionar conta existente, duplo clique, copiar, wa.me, convite por e-mail (Mailpit), criar a senha pelo link, entrar como Entregador e revogar | 52 por projeto (desktop, iPhone 13, iPhone SE) | Supabase local, 15/12/2026 (312/312 repetido 2×) |
| `load-errors.spec.ts` | Pedidos, Central de Despacho e Entregas com falha de rede (requisição abortada) e servidor que não responde (tempo limite), só nas leituras (`page.route`): erro por seção, recuperação com "Tentar de novo", nenhuma escrita; no Supabase local, dados antigos mantidos com aviso após falha na recarga (edita um entregador da loja de QA) | 33 por projeto (desktop, iPhone 13, iPhone SE) | Supabase local, 15/12/2026 (198/198 repetido 2×) |

`team.spec.ts` lê o e-mail de convite no Mailpit do Supabase local (`MAILPIT_URL`, padrão `http://127.0.0.1:54324`). O link do
convite volta para a Site URL do stack local (`http://127.0.0.1:3000`), então rode o app nesse endereço. Se o runtime de
funções local não conseguir baixar dependências, sirva `supabase/functions/staff-invite/index.ts` com Deno e chaves locais e
aponte `STAFF_INVITE_URL` para ele (só local; o teste encaminha a chamada do navegador).

Os scripts antigos `e2e-orders.mjs`, `e2e-print.mjs` e `e2e-dispatch.mjs` também aceitam `ENV_FILE`, para rodar contra o
Supabase local com as mesmas chaves públicas do build.

Próximas, nesta ordem: `owner` (só leitura), `public`, `storefront`, `menu`, `orders`, `staff`, `tables`,
`dispatch`, `routes`.
