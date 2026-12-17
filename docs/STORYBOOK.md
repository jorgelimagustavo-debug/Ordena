# Storybook do ORDENA®

Catálogo isolado das peças visuais do app, com a mesma identidade (Manrope, cores e tokens de `src/index.css`,
alvos de toque) e **sem conexão com o Supabase**. Serve para revisar componentes, estados e bloqueios por plano
nos 3 ambientes visuais sem login, sem loja e sem dados reais.

## Comandos

| Comando | O que faz |
|---|---|
| `npm run storybook` | Modo de desenvolvimento em http://localhost:6006 (recarrega a cada alteração) |
| `npm run build-storybook` | Build estático em `storybook-static/` (fora do git), para validação e CI |
| `npm run typecheck:stories` | Checa os tipos das histórias e da configuração (`stories/tsconfig.json`) |

## Versões

Storybook **11.0.5** (`storybook`, `@storybook/react-vite`, `@storybook/addon-docs`, `@storybook/addon-a11y`), só em
`devDependencies` e com versão fixa. Peers conferidos antes de instalar: Vite `^6.3 || ^7 || ^8`, React `^18 || ^19`,
TypeScript `^5.9 || ^6 || ^7`. Nenhum aviso de peer e 0 vulnerabilidades na instalação.

Limitação conhecida: com TypeScript 7, o Storybook 11 não gera a tabela automática de props (docgen) e mostra um aviso
no build. A correção sugerida por ele troca o pacote `typescript` do projeto por TS 6, o que mexeria no toolchain do
build de produção; por isso o docgen fica desligado (`reactDocgen: false`) e os controles vêm de `args`/`argTypes`
declarados nas histórias. O build conclui normalmente.

Atualização (15/12/2026): desde a etapa 4 o pacote `typescript` é o TS 6 (o `tsc` do build continua TS 7, via
`@typescript/native`). Reativar o docgen foi testado e não gerou tabela útil, porque as histórias declaram o componente
em poucos lugares; ele continua desligado.

## Como está montado

```
.storybook/
  main.ts          framework react-vite, addons, mocks e o plugin de fontes do Tailwind (abaixo)
  preview.tsx      fontes e src/index.css do app, decoradores (tema, plano, rotas + toasts), viewports, ordem
  frames.tsx       molduras dos 3 temas, feitas com as peças reais (PanelShell, Logo)
  mocks/
    supabase.ts    substitui @/lib/supabase: nenhuma URL, chave ou chamada de rede
    tenant.tsx     substitui @/lib/tenant: plano, limites e permissões de exemplo por história
stories/
  Introducao.mdx   visão geral e tabela de cobertura
  exemplos.ts      TODOS os dados de exemplo (nomes genéricos, nunca usados pelo app)
  kit/*.stories.tsx, Estados, Planos, Navegacao, Marca, Noturno, Fundamentos
```

### Sem Supabase e sem segredos
- `@/lib/supabase` e `@/lib/tenant` são trocados por alias só no Storybook; qualquer consulta devolve
  `{ data: null, error: { code: 'storybook' } }`.
- `envDir` aponta para `.storybook/mocks/` (pasta sem `.env`), então `VITE_SUPABASE_*` nunca entram no build.
- Verificado no `storybook-static/`: nenhuma ocorrência do id do projeto, de `sb_publishable_`, `sb_secret_`, JWT ou
  `supabase.co`; nenhuma requisição a outro host ao abrir as 83 histórias.

### O bundle de produção não muda
- O Tailwind 4 escaneia o projeto inteiro. Para as classes das histórias não entrarem no CSS do app, `src/index.css`
  tem `@source not "../stories"` e `@source not "../.storybook"`.
- Só no Storybook, um plugin em `.storybook/main.ts` remove essas duas linhas ao carregar o `index.css`, para as classes
  das histórias existirem lá.
- Conferido: o `dist/` gerado agora é idêntico, arquivo a arquivo (sha256), ao do commit anterior.

### Temas (botão "Tema" na barra)
| Tema | Onde aparece no app | Como o Storybook mostra |
|---|---|---|
| Claro | painel do estabelecimento, vitrine, login | fundo `paper` |
| Escuro | painel MASTER | `PanelShell tone="dark"` real; conteúdo sobre `paper`, como no app |
| Noturno | home pública e descoberta de lojas | fundo `night-950`, texto `night-text`, peças de `discovery/` |

Uma história pode fixar o tema com `parameters: { theme: 'noturno' }`. O kit de `ui.tsx` foi feito para fundo claro;
por isso os estados noturnos usam as peças próprias da descoberta (`StoresSkeleton`, `Notice`, `NightButton`,
`StoreCard`), e os bloqueios de plano no noturno aparecem sobre uma superfície `paper`, com nota: o app não mostra
bloqueio de plano nas telas noturnas.

### Plano, permissões e rotas por história
```tsx
export const Bloqueado: Story = {
  parameters: {
    tenant: { features: { crm: false }, source: 'plan', permissions: ['crm.view', 'subscription.view'] },
    route: '/app/loja-exemplo/crm', // rota inicial do MemoryRouter
    theme: 'claro',
  },
  render: () => <FeatureGate feature="crm" permission="crm.view">…</FeatureGate>,
}
```
`tenant` aceita `features`, `limits` (`{ max, used, enabled? }`, `max: null` = ilimitado), `permissions`, `source`
(`'no_valid_subscription'` simula assinatura inativa) e `loading`. Para ações que passam pelo motor de planos, use
`respostaBanco()` de `stories/exemplos.ts` com o mesmo formato de erro do banco (`P0402` limite, `P0403` recurso).

## Catálogo

| Seção | Conteúdo |
|---|---|
| Introdução | visão geral e cobertura do pedido |
| Fundamentos | a página interna `/app/<loja>/design-system`, sem alterações (cores, tipografia, raios, sombras, tokens noturnos) |
| Kit de UI | Botões, Campos (Input, Textarea, Select, Checkbox, barra de pesquisa), Superfícies (Card, Badge, Stat, PageHeader, Table, paginação, ícones), Carregamento/vazio/erro (inclui `LoadError` com recarga em andamento e tempo limite, `StaleDataAlert` e o padrão de erro por seção das telas operacionais), Diálogos (Modal, Drawer, confirmAction), Arrastar (dnd kit: produtos da categoria, sem permissão, erro ao gravar, paradas da saída, revisão no modal), Menus e seleção (Menu, SegmentedControl), Avisos e notificações (Alert, toast) |
| Estados obrigatórios | carregando, vazio, erro, sucesso e desativado × claro, escuro e noturno (3 visões completas + 15 individuais) |
| Planos e permissões | liberado, carregando, bloqueado pelo plano, assinatura inativa, sem permissão, sem acesso à assinatura, limites (abaixo de 80%, ≥ 80%, 100%, ilimitado), ações P0402/P0403 com o modal real (abre sozinho), cada bloqueio nos 3 temas |
| Navegação | `PanelShell` do estabelecimento e do MASTER, desktop e celular |
| Telas/Equipe | peças do cadastro e convite de funcionários (`src/components/team.tsx`): como funciona, cartões por função, confirmação com copiar/WhatsApp, erro, carregando, vazio e desatualizado |
| Marca | `Logo` (4 tamanhos, claro e escuro), `LogoMark`, `PoweredBy` |
| Noturno | `NightButton`/`NightLink`, `Eyebrow`, `SectionHeader`, `CategoryTile`, `StoreCard`, `StoreLogo`, `OpenStatus`, `ComandaEdge`, `BenefitStrip`, `Steps` |

Os 29 exports de `src/components/ui.tsx` estão cobertos. Não existem no app, e por isso **não foram inventados**:
tooltip (usa-se o atributo `title`), avatar de usuário, paginação, barra de pesquisa e dropdown como componentes
próprios. Paginação e pesquisa aparecem como os padrões que as telas já usam; o `Menu` é o dropdown do kit.

Ficam de fora de propósito os componentes que leem dados (pausar loja, esgotado, banner de preparo, telas inteiras,
`AppShell` com sessão): no Storybook eles só mostrariam o erro do mock. Extraí-los em peças puras é trabalho das
próximas etapas, sem mudar comportamento.

## Como adicionar uma história
1. Crie `stories/<Seção>.stories.tsx` (ou em `stories/kit/`), com `title` na seção certa.
2. Use só componentes reais de `src/`; dados novos vão para `stories/exemplos.ts`, com nome de exemplo.
3. Se a tela depende do plano, declare `parameters.tenant`; se depende do tema, `parameters.theme`.
4. Rode `npm run typecheck:stories` e `npm run build-storybook`; confira a aba *Accessibility*.
5. Não importe `@/lib/auth`, `useData` ou telas que consultam o banco sem antes extrair a parte visual.

## Validação desta entrega (15/12/2026)
- `npm run build-storybook`: concluído; 83 histórias + introdução.
- As 83 histórias abertas uma a uma no Chromium: 0 erros de JavaScript, 0 erros no console, 0 requisições externas.
- Fontes carregadas: Manrope 400–800 e Plus Jakarta Sans 800 (logotipo).
- `npm run storybook -- --ci --smoke-test`: aprovado.
- `npm run build`: concluído; `dist/` idêntico ao do commit anterior (sha256 de todos os arquivos).
- `npx vitest run`: 338/338. `npm run typecheck` e `npm run typecheck:stories`: sem erros.

## Validação da etapa 4 (15/12/2026)
- 4 histórias novas (erro de carga, tempo limite, dados desatualizados, tela operacional) e o estado "erro" com o aviso de
  dados desatualizados: **87 histórias**.
- `npm run build-storybook`: concluído. As 87 abertas no Chromium: 0 erros de JavaScript ou console, 0 requisições externas.
- Nenhum segredo nem endereço do Supabase em `storybook-static/`.

## Validação da tela Equipe (15/12/2026)
- 12 histórias em `Telas/Equipe`: **99 histórias**. `build-storybook` concluído; todas abertas no Chromium com 0 erros e 0
  requisições externas; as de Equipe sem rolagem lateral a 375 px.

## Validação da camada 1: Sonner + Motion (17/12/2026)
- 7 histórias novas: `Kit de UI/Notificações (Sonner)` (demonstração com os 4 tons, "Desfazer", copiar link, aviso atualizado por id, fila de 6 mostrando 4, API antiga `useToast()`; cartões parados para conferir cor e contraste) e `Kit de UI/Movimento (Motion)` (presets com "Repetir", modal/gaveta/confirmação/menu reais, lista com entrada e saída, `Reveal` e erro de carga, movimento reduzido): **106 histórias**.
- `MotionProvider` entrou no decorador `withApp` de `.storybook/preview.tsx`, junto do `ToastProvider`.
- `build-storybook` concluído. No Chromium (desktop e iPhone 13): 0 erros e 0 requisições externas; avisos aparecem na região "Notificações", erro com `role="alert"`, "Desfazer" executa, "Fechar aviso" fecha, copiar coloca o link na área de transferência, a fila mostra 4; o modal entra com escala (desktop) ou subindo (celular), termina sem transformação, o foco vai para o diálogo e volta ao botão no Esc, e com "reduzir movimento" não há transformação.

## Validação da camada 2: base shadcn/ui (17/12/2026)
- 5 histórias novas em `Kit de UI/Base shadcn`: `Botão como link` (`asChild`), `Diálogo composto` (peças `Dialog*`), `Modal com aviso e confirmação`, `Estados: foco, desativado e erro` (anel de foco, os 4 botões desativados, carregando; campos com dica, com erro que some ao corrigir, desativados e arquivo via `FieldControl`, cada um com a leitura do leitor de tela) e `Modal com erro de campo` (salvar vazio mostra o erro, marca `aria-invalid` e leva o foco ao campo): **111 histórias**.
- Comparação de pixels `main` × branch, todas as histórias que já existiam, em 1280 px e 390 px: **212/212 capturas idênticas** (inclusive os campos, que mudaram de estrutura).
- Varredura das 111 histórias no Chromium: 0 erros, 0 avisos no console e 0 requisições externas.
- Diálogos (comportamento + axe) **70/70** no branch (no `main`, 50/52: faltavam as 2 checagens de "fundo isolado"); histórias novas de estados e de erro de campo **32/32** (desktop e iPhone; axe sem violações; Esc devolve o foco a "Nova mesa").

## Validação da camada 3: arrastar com dnd kit (17/12/2026)
- 5 histórias novas em `Kit de UI/Arrastar (dnd kit)`: `Produtos da categoria`, `Sem permissão` (alças e setas desativadas), `Erro ao gravar` (volta à ordem anterior com aviso de erro), `Paradas da saída` e `Revisão no modal` ("Revisar saída (3)" abre o modal com a lista): **116 histórias**. Dados de exemplo só no Storybook; a ordem atual aparece em `data-testid="ordem"`.
- O que conferir: arrastar pela alça (⋮⋮) com o mouse; no modo celular, tocar e arrastar a alça move o item, e deslizar no resto da linha rola a tela; pelo teclado, Tab até a alça, Espaço pega, ↑/↓ move, Espaço solta e Esc cancela (no modal, Esc com o item pego cancela o arraste e o modal continua aberto); o anúncio em português aparece para o leitor de tela; as setas continuam funcionando.
- No Chromium (desktop e iPhone 13), `dnd-check` **38/38**: mouse, toque real (eventos de toque do Chromium), teclado, Esc, anúncio, setas, axe sem violações, sem permissão, erro revertendo, paradas e modal; 0 erros no console e 0 requisições externas.
- Varredura das 116 histórias: 0 erros, 0 avisos e 0 requisições externas. Diálogos 70/70. Comparação de pixels com o `main` nas histórias que já existiam: **212/212 capturas idênticas**.
- Achado durante os testes: no Chromium, o print de página inteira do Playwright desfaz a emulação de toque (`pointer: coarse`) do iPhone; medidas de alvo de toque devem ser feitas antes desse print.

