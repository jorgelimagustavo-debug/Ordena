# ORDENA Design System

Documento oficial do sistema visual do ORDENA®: tokens, componentes, regras de uso e acessibilidade.
Ele consolida as Fases A a G (dez/2026). O histórico e as decisões de cada fase estão em
[`docs/PROGRESS.md`](PROGRESS.md), e a auditoria que originou o plano está em
[`docs/design-system/FASE-A-AUDITORIA.md`](design-system/FASE-A-AUDITORIA.md).
Catálogo vivo das peças, estados e bloqueios por plano nos 3 temas: `npm run storybook` (guia em [`docs/STORYBOOK.md`](STORYBOOK.md)).

| Onde está | O quê |
|---|---|
| `src/index.css` (`@theme`) | Todos os tokens: cores, tipografia, raios, elevação, movimento e foco |
| `src/components/ui.tsx` | Peças comuns: botões, campos, cartões, estados, diálogos, menus e toasts |
| `src/lib/notify.tsx` | Ponto único de notificações (Sonner): `notify.success/error/warning/info/copy` e a área `<Notifications />` |
| `src/lib/motion.ts`, `src/components/motion.tsx` | Padrões de movimento (Motion): presets, `MotionProvider`, `Reveal`, `Presence` |
| `src/components/ui/` (`button.tsx`, `dialog.tsx`, `field.tsx`), `src/lib/utils.ts`, `components.json` | Base shadcn/ui (camada 2): `buttonVariants` (cva) com `asChild` (Radix Slot), primitivos `Dialog*` (Radix), `Field`/`FieldControl` (padrão FormControl) e `cn` (clsx) |
| `src/components/dialogs.tsx` | Aparência de `Modal`, `Drawer` e da confirmação sobre o `Dialog` da base; pedaço separado do bundle |
| `src/components/PanelShell.tsx` | Estrutura dos painéis: barra lateral, trilho no tablet, atalhos e gaveta no celular |
| `src/components/AppShell.tsx` / `src/pages/master/MasterShell.tsx` | Painel do estabelecimento (claro) e painel MASTER (escuro) |
| `src/components/gates.tsx` | Recursos por plano: `FeatureGate`, `LockedFeature`, `LimitMeter`, `useAction` |
| `/app/<loja>/design-system` | Referência viva: rota interna, fora do menu e sem dados |
| `docs/marca/` | Logotipo, ícone e símbolo em SVG |

---

## 1. Marca

| Elemento | Valor | Token |
|---|---|---|
| Laranja oficial | `#EA580C` | `brand-600` (escala 50, 100, 500, 600, 700) |
| Grafite | `#1C1917` | `ink` |
| Papel (fundo das páginas) | `#FAFAF9` | `paper` |
| Fonte | Manrope 400–800, servida pelo próprio site (`@fontsource`, sem CDN) | `font-sans` |
| Logotipo | Plus Jakarta Sans 800, só no logotipo | `font-logo` |
| Ícones | Lucide (`lucide-react`), traço padrão, `size-4` no texto e `size-5` em botões só de ícone | — |

**Papel das cores:**
- Grafite é o botão primário do painel (sóbrio).
- O laranja fica para destaques, CTAs públicos e de conversão, item atual e foco.
- Não use emoji na interface: use ícones Lucide. O emoji só aparece em textos enviados por WhatsApp.

## 2. Tokens

### Cores de estado
Os tokens semânticos têm os mesmos valores da paleta Tailwind que as telas já usavam. Adotá-los não muda a aparência: dá nome ao papel de cada cor.

| Papel | Tons disponíveis | Equivale a | Uso |
|---|---|---|---|
| `success` | 50, 200, 600, 700 | emerald | Pago, entregue, liberado |
| `warning` | 50, 200, 600, 700, 800 | amber | Atenção, atraso, limite perto do fim |
| `danger` | 50, 200, 600, 700 | red | Erro, cancelado, ação destrutiva |
| `info` | 50, 200, 600, 700 | sky | Orientação neutra |

Tons intermediários adicionados em 15/12/2026, com o mesmo valor da paleta de origem (para trocar cores cruas sem mudar a tela): `success` 100/300/500/800/900, `warning` 100/300/400/500/700/900/950, `danger` 300/500/800, `info` 300/400/900. Use-os só onde os tons principais não servem (ícone sobre fundo escuro, anel de foco, toast).

**Padrão de cada tom:**
- `50` é o fundo suave.
- `200` é a borda.
- `600` é o ícone ou destaque.
- `700`/`800` é o texto, com contraste AA sobre `50` e sobre branco.

### Superfícies, linhas e texto
| Token | Valor | Uso |
|---|---|---|
| `surface` | `#FFFFFF` | Cartões, modais |
| `paper` | `#FAFAF9` | Fundo de página |
| `line` | = stone-200 | Divisórias e borda de cartões |
| `line-strong` | `#948D88` | Borda de campos (3,3:1 sobre branco, WCAG 1.4.11) |
| `muted` | = stone-500 | Texto secundário |

**Texto sobre fundo claro:**
- Use `text-ink` ou `text-stone-800` para o principal.
- Use `text-stone-600`/`stone-500` para o secundário.
- **Nunca use `stone-400` ou mais claro para texto.** Esses tons servem só para ícones decorativos e estados desabilitados.

### Tipografia
Use a escala do Tailwind (`text-xs` … `text-4xl`) ou a escala semântica.

| Token | Tamanho |
|---|---|
| `text-display` | 36 px |
| `text-h1` | 24 px |
| `text-h2` | 18 px |
| `text-h3` | 15 px |
| `text-body` | 14 px |
| `text-caption` | 12 px |

**Pesos:**
- 400 no texto.
- 500/600 em rótulos e títulos de cartão.
- 700/800 em títulos e números de destaque.
- Números em tabelas e valores usam a classe `tabular` (algarismos de largura fixa).

### Raios, elevação e movimento
| Token | Valor | Uso |
|---|---|---|
| `rounded-control` | 8 px | Botões, campos, itens de menu |
| `rounded-card` | 12 px | Cartões, alertas, estados vazios |
| `rounded-sheet` | 16 px | Modais e folhas (`rounded-t-sheet` no celular) |
| `shadow-e1` | — | Apoio (cartão em destaque) |
| `shadow-e2` | — | Flutuante (menu, toast) |
| `shadow-e3` | — | Modal e gaveta |
| `--duration-fast` / `--duration-base` | 120 ms / 200 ms | Com `ease-ordena` |

Não use `rounded-lg/xl/2xl`, `border-stone-200`, `bg-stone-900`, `text-stone-900` nem `emerald/red/amber-*` quando houver token equivalente. A varredura da Fase G zerou esses usos.

A entrada de diálogos, gavetas e menus é do Motion (presets abaixo); os avisos são do Sonner; o esqueleto (`ui-skeleton`) e a vitrine (`sf-*`) continuam em CSS. Tudo respeita **reduzir movimento**: o `MotionProvider` usa `reducedMotion="user"`, o Sonner tem regra própria e as animações CSS são desligadas por media query.

### Movimento (Motion, camada 1 — 17/12/2026)

| Preset (`src/lib/motion.ts`) | Duração | Onde |
|---|---|---|
| `fade` | 200 ms | fundo de `Modal`, `Drawer` e confirmação |
| `sheetUp` / `dialogIn` (`sheetOrDialog()`) | 200 ms | `Modal` e confirmação: sobe de baixo no celular, cresce de leve a partir de 40rem |
| `drawerIn` | 200 ms | `Drawer` |
| `pop` | 120 ms | `Menu` |
| `rise` (`Reveal`, `stagger(i)`) | 200 ms | confirmação da Equipe, `LoadError`, pedido novo chegando na fila |

Regras: use `m.*` (o `LazyMotion` em modo `strict` recusa `motion.*`); diálogos, gavetas e menus animam **só a entrada**, e o fechamento é imediato (o foco volta na hora e nada fica por cima capturando cliques); saída animada só dentro de `<Presence>`, onde nada depende do elemento sumir na hora. Os recursos de animação (~28 KB gzip) ficam num pedaço separado do bundle (`motion-features`), pedido quando o app monta.

### Base shadcn/ui (camada 2 — 17/12/2026)

Adoção cirúrgica, com a API das telas intacta (`Button`, `Modal`, `Drawer`, `confirmAction` continuam iguais):

| Peça | O que mudou | Ganho |
|---|---|---|
| `cn` (`src/lib/utils.ts`) | Passa a usar `clsx` (aceita objetos e listas, como no shadcn). `ui.tsx` reexporta | Mesmo texto de classes do `cn` anterior: nenhuma mudança visual |
| `buttonVariants` (`src/components/ui/button.tsx`) | Variantes do botão em `cva`, com as **mesmas classes**; `Button` ganhou `asChild` (Radix Slot) e `ButtonLink` usa `asChild` | Um lugar só para a aparência do botão; aparência de botão em links sem `<button>` dentro de `<a>` |
| `Dialog*` (`src/components/ui/dialog.tsx`) | `Modal`, `Drawer` e a confirmação passaram para o Radix Dialog, com os mesmos presets do Motion | Fundo `inert` (fora do Tab e do leitor de tela) com o diálogo aberto, regiões `aria-live` poupadas (os avisos continuam anunciados e clicáveis); camadas empilhadas (Esc e clique fora só no topo); trava de rolagem do Radix; o código próprio de foco (`useDialog`, `focusables`) saiu |
| `Field` (`src/components/ui/field.tsx`) | No padrão `FormControl` do shadcn: a dica e o erro saem de dentro do `<label>` e ganham `id`; `Input`, `Textarea` e `Select` dentro do `Field` recebem `aria-describedby` (erro, ou dica) e `aria-invalid` quando há erro; `FieldControl` (Slot) faz o mesmo para outro controle (ex.: `<input type="file">` do Wizard). O que a tela passar explicitamente (`aria-invalid`, `aria-describedby`) vale mais e é somado | O nome do campo passa a ser só o rótulo e o erro é anunciado como descrição ("Troco para, inválido, Informe só números"), em vez de a dica e o erro virarem parte do nome. Mesmo visual (212/212 capturas iguais) e sem dependência nova |

Decisões e regras:
- **Sem `tailwind-merge`.** Medido: +9 KB gzip no bundle principal e **49 de 212 capturas do Storybook mudavam** (ele remove `leading-none` antes de `text-lg`, que no Tailwind 4 continua valendo e mexia na altura do logotipo, e troca qual classe vence em conflitos que hoje o CSS resolve). Para sobrepor o padrão de um componente, prefira uma variante (`cva`) a uma classe que concorre com outra do mesmo grupo.
- **Diálogos num pedaço separado.** O Radix Dialog (~15 KB gzip) fica em `dialogs-*.js` (13,7 KB gzip), pedido quando o navegador fica ocioso (`requestIdleCallback`, a partir do `ToastProvider`) ou, no máximo, quando o primeiro diálogo abre. Bundle principal: +1,0 KB gzip; vitrine (`Storefront`): sem mudança.
- **Foco ao fechar.** O Radix devolve o foco ao `Dialog.Trigger`, que não usamos (os diálogos abrem por estado). O `DialogContent` guarda quem tinha o foco já na 1ª renderização (antes de o fundo ficar `inert`) e devolve a ele ao fechar, se ainda existir e se o foco não estiver em outro diálogo.
- **Clique fora.** O Radix passa a ouvir o clique fora logo depois de montar o diálogo; testes automáticos devem esperar o diálogo assentar (~300 ms) antes de clicar fora. Uma pessoa não consegue clicar tão rápido.
- **Não adotados agora** (sem ganho claro), conferidos um a um: `DropdownMenu` — o `Menu` só aparece na referência viva, já tem setas, Home/End, Esc com foco de volta e clique fora, e o Radix traria o posicionamento flutuante (~10 KB) sem tela que use; `Select` e `Checkbox` — os nativos são os melhores no celular (roda do iOS, teclado do sistema) e já têm nome via `Field`; `Switch` e `Tabs` — não há interruptor nem abas no app (os filtros são botões com `aria-pressed`, semântica correta para alternância; `Tabs` exigiria painéis); `AlertDialog` — a confirmação já é `role="alertdialog"` sobre o `Dialog`, com foco inicial em Cancelar nas ações destrutivas; o `AlertDialog` do Radix bloquearia o clique fora, que hoje cancela (comportamento coberto pelos testes); `SegmentedControl` e tooltip (o app usa `title`). Componentes novos devem nascer em `src/components/ui/` sobre Radix + `cva`, como estes.

### Arrastar para reordenar (dnd kit, camada 3 — 17/12/2026)

`SortableList` (`src/components/ui/sortable.tsx`) sobre `@dnd-kit/core` 6.3.1, `@dnd-kit/sortable` 10.0.0 e `@dnd-kit/utilities` 3.2.2 (versões fixas, 0 vulnerabilidades). A tela passa a lista, a chave, o nome lido em voz alta e `onReorder(novaLista)`; cada linha recebe `drag.handle({ label })` para pôr a alça onde quiser. As setas "Mover … para cima/baixo" continuam ao lado: são a alternativa de um passo e o que os testes usam.

| Onde | Grava | Por quê |
|---|---|---|
| Cardápio → produtos dentro da categoria | RPC `reorder_products` (mesma da seta), ordem otimista e recarga | Levar um item do fim ao topo era N toques na seta |
| Despacho → paradas de uma saída em montagem | RPC `delivery_run_reorder`, ordem otimista até o servidor responder | Montar a rota na ordem das ruas |
| Despacho → revisão da saída (modal) | Estado local, gravado ao confirmar | Idem, antes de criar a saída |

**Avaliado e deixado de fora**: categorias (cartões grandes com os produtos dentro: arrastar exigiria listas aninhadas e rolar a página segurando o cartão; as setas resolvem), mover pedido entre saídas (o menu atual é mais certeiro no toque do que arrastar entre colunas) e mesas/zonas de entrega (não há reordenação hoje; seria funcionalidade nova).

Regras:
- **Só a alça arrasta** e só ela tem `touch-none`; tocar e deslizar no resto da linha rola a tela normalmente. Sensores: ponteiro (mouse, caneta e toque) a partir de 4 px e teclado. Movimento travado na vertical.
- **Teclado**: Tab até a alça, Espaço/Enter pega, ↑/↓ move, Espaço/Enter solta, Esc cancela. Instruções e anúncios em português ("Você pegou Calabresa, na posição 3 de 3.", "Calabresa ficou na posição 1 de 3."), numa região `aria-live` dentro da própria lista, para funcionar também dentro de diálogos Radix (fundo inerte).
- **Alça**: `button` com `aria-roledescription="item arrastável"` e nome "Arrastar X para mudar a ordem"; 32 × 32 px com mouse e 32 × 44 px no toque (a mesma regra de altura dos botões). No Cardápio, no celular, a alça fica em cima da caixa de seleção para não tirar largura do nome do produto.
- **Esc num diálogo**: com a alça pega (`aria-pressed=true`), o `DialogContent` ignora o Esc (o dnd kit cancela o arraste e o modal continua aberto); a checagem fica em `drag-role.ts`, sem dependências, para o pedaço `dialogs` não carregar o dnd kit.
- **Sem permissão** (`disabled`): a alça aparece desativada ou nem aparece; erro ao gravar volta à ordem do servidor com aviso.
- **Bundle**: o dnd kit fica no pedaço `sortable` (15,3 KB gzip), pedido só pelo Cardápio e pelo Despacho; bundle principal e vitrine sem mudança.

### Tema noturno (Fase H: home pública e descoberta de lojas)
É usado **apenas** na home (`/`) e na descoberta de lojas. O cardápio de cada loja (`/:slug`), o checkout, o acompanhamento e os painéis continuam claros.

**Identidade:**
- grafite profundo com o laranja oficial e brilho suave (`shadow-glow`);
- títulos em Manrope 800 com a palavra-chave em laranja;
- a **borda serrilhada da comanda**, o símbolo do logotipo, como motivo gráfico (`ComandaEdge`);
- ícones de categoria desenhados para o ORDENA (`CategoryIcon`), sem emoji.

O logotipo oficial (comanda + "ordena.") não muda.

| Token | Valor | Uso |
|---|---|---|
| `night-950` | `#0C0A09` | Fundo da página |
| `night-900` | `#141110` | Faixas e seções |
| `night-800` | `#1C1816` | Cartões |
| `night-700` | `#272220` | Chips e fundo de ícones |
| `night-line` | `#3A332E` | Bordas decorativas (sem exigência de contraste) |
| `night-line-strong` | `#6F6660` | Borda de campos (≥ 3:1 sobre 950–800) |
| `night-text` / `night-soft` / `night-muted` | `#FAFAF9` / `#D6D3D1` / `#A8A29E` | Texto principal, apoio e secundário (todos AA sobre 950–700) |
| `brand-400`, `brand-500` | `#FB923C`, `#F97316` | Laranja em texto e ícones sobre o escuro |
| `success-400` | `#34D399` | "Aberto agora" sobre o escuro |

**Regras de contraste** (verificadas por `src/lib/contrast.test.ts`, que lê os valores reais do `index.css`):
- o CTA laranja com texto branco tem 3,56:1, então só pode ser usado com **texto grande** (≥ 19 px em negrito). É o `nightButtonClass('cta')`;
- para texto menor sobre o laranja, use grafite (4,9:1);
- não ponha campos sobre `night-700`, porque a borda fica abaixo de 3:1.

**Componentes** (`src/components/discovery/night.tsx`):
- `NightButton`/`NightLink`: `cta` com 52 px de altura, `secondary` e `ghost` com 44 px;
- `Eyebrow`, `SectionHeader` (título com "Ver todas");
- `CategoryTile`: botão de filtro com `aria-pressed`, ou link;
- `OpenStatus`: "Aberto agora"/"Fechado agora", calculado pelo servidor;
- `StoreLogo`: sem logotipo, mostra a inicial e nunca uma imagem inventada;
- `StoreCard`, `BenefitStrip`, `Steps` (lista ordenada), `ComandaEdge`.

**Páginas** (Fase H.3):
- `/` é a página inicial de descoberta (`src/pages/public/Home.tsx`): hero com a comanda da marca, benefícios, lojas reais com filtro por categoria e busca, "Como funciona" e chamada para lojistas. Exporta `NightHeader` e `NightFooter`, que têm "Para lojistas" no topo e no rodapé;
- **página do lojista dentro da inicial (Fase H, ajuste da home — publicada em 11/12/2026):** a antiga página clara `/para-lojistas` (`Landing.tsx`) foi incorporada à `/` como `MerchantSection` (`components/discovery/merchants.tsx`, `section#para-lojistas`, aberta por `ComandaEdge`): mesmos textos, os 4 benefícios e os planos (`#planos`) lidos do servidor (`fetchPublicPlans` + `feature_catalog`), com Mensal/Anual, carregamento, erro com "Tentar de novo" e comparativo. O topo não tem botão de demonstração nem "Ver lojas": "Conhecer o ORDENA" vai direto a `/cadastro` e "Ver planos" rola até `#planos`. `/para-lojistas` continua reservado e redireciona para `/#para-lojistas` (links antigos seguem funcionando); "Para lojistas" no cabeçalho e no rodapé aponta para a seção;
- `/lojas` é a página de categorias e lojas (`Stores.tsx`, Fase H.4, publicada em 11/12/2026): busca sem acento (nome, tipo, bairro, cidade), categorias reais com contagem exata, filtro de cidade só quando há mais de uma cidade real, filtros rápidos "Abertas agora", "Entrega" e "Retirada" (com contagem que respeita os demais filtros), grupos "Abertas agora"/"Fechadas agora". Os filtros ficam na URL (`?categoria=&cidade=&q=&aberto=1&entrega=1&retirada=1`); valores que não existem nas lojas reais são ignorados. Regras em `filterStores` (`src/lib/discovery.ts`), cobertas por `scripts/ui-mock/stores.mjs`;
- a moldura comum (`NightPage`, cabeçalho, barra inferior, rodapé, carregamento, esqueleto e avisos) fica em `src/components/discovery/shell.tsx`;
- **"Pedir de novo" e "Suas lojas" (11/12/2026, só no aparelho — publicado):** ao enviar um pedido, os itens (produto/combo, opções, observação, quantidade, preço da hora) ficam só no navegador, junto do atalho de `/pedidos` (`lib/deviceOrders`); nenhum dado pessoal vai junto. Toda leitura passa por `sanitizeLines` (`lib/reorder`): item inválido ou adulterado é descartado e o pedido segue na lista, sem "Pedir de novo". "Pedir de novo" abre `/<slug>?repetir=<token>` (o token tem de ser da mesma loja) e mostra um resumo (modal claro da vitrine) com os itens que ainda existem, no preço de hoje, e um quadro "O que mudou" (`warning`): saiu do cardápio, esgotado, opção obrigatória mudou (não entra; escolher de novo), opção opcional saiu (entra sem ela) e mudança de preço. "Colocar no carrinho" soma ao carrinho (nunca apaga) e "Agora não" não mexe em nada; o servidor recalcula tudo no envio. Na inicial, `YourStores` (tema noturno) lista até 6 lojas onde o aparelho já pediu, com a inicial da loja (sem logo inventado), data do último pedido e "Pedir de novo" no último pedido com itens; some para quem nunca pediu. Em `/pedidos`, pedidos com itens trocam "Ver cardápio" por "Pedir de novo";
- **inicial sem lista de lojas (11/12/2026):** a `/` tem topo, Como funciona e a seção do lojista; a lista "Lojas no ORDENA" fica só em `/lojas`. O atalho de teclado da inicial é "Ir para o conteúdo";
- **lojas fora da listagem:** lojas com slug `qa-` (QA) nunca entram na descoberta (0032); a descoberta (`/` e `/lojas`) usa só `list_public_stores()`, que ignora as lojas em `directory_hidden` (decisão da plataforma, a loja não percebe nada e continua em `/<slug>`). Com a lista vazia, as duas páginas mostram o vazio honesto "As primeiras lojas estão chegando" com o convite ao lojista; nunca lojas de exemplo;
- **navegação do consumidor (Fase H.5 — publicada em 11/12/2026):** no celular e no tablet (< `lg`), `BottomNav` fixa embaixo com Início · Lojas · Pedidos (alvos de 64 px, item ativo em `brand-400` com fundo `brand-600/20` e `aria-current`), acima de `env(safe-area-inset-bottom)`. `NightPage` dá o respiro inferior `calc(4rem + env(safe-area-inset-bottom))` e as laterais da área segura (iPhone deitado). A barra some na hora em que um campo de texto ganha foco (teclado aberto) e só volta 300 ms depois de sair do campo, para nunca aparecer embaixo do dedo. No computador (≥ `lg`) os mesmos destinos ficam no cabeçalho e não há barra. As páginas claras (cardápio da loja, checkout, cadastro, painéis) não usam a barra;
- `/pedidos` (`DeviceOrders.tsx`): "Pedidos neste aparelho", só do `localStorage` (`src/lib/deviceOrders.ts`, entradas validadas, no máximo 30), gravado pela vitrine ao concluir o pedido. Andamento e valor vêm do servidor (`get_order_public`, só leitura). Estados: vazio, carregando ("Atualizando andamento…"), pedido não encontrado, sem conexão (mostra o salvo e avisa, atualiza sozinho quando a conexão volta). "Remover" pede confirmação e só tira o atalho deste aparelho. Coberto por `scripts/ui-mock/pedidos.mjs`;
- filtros rápidos (`QuickChip` em `Stores.tsx`): pílulas de 44 px com `aria-pressed`, ícone, rótulo e contagem; quebram linha no celular em vez de rolar para o lado. Campos de busca e cidade com 48 px, fonte de 16 px e borda `night-line-strong`; o "x" nativo da busca no iPhone fica oculto (o "Limpar filtros" cumpre esse papel);
- títulos de grupo ("Abertas agora (n)", "Fechadas agora (n)") em caixa-alta `night-muted`, só quando há lojas abertas e fechadas ao mesmo tempo;
- os dados vêm só de `list_public_stores()` (migração 0029, somente leitura): lojas ativas, publicadas, com cardápio digital e **não de teste**. Imagens só da própria loja (capa e logotipo) ou da marca;
- estados obrigatórios: carregando (esqueleto), erro com "Tentar de novo", vazio honesto ("As primeiras lojas estão chegando"), 1 loja (cartão destacado, sem filtros) e várias. Coberto por `scripts/ui-mock/home.mjs`.

**Dados da descoberta** (`src/lib/discovery.ts`): só campos públicos de vitrine (`PublicStore`). O cartão mostra tempo estimado, entrega/retirada e bairro/cidade quando a loja cadastrou. **Não existem e não são exibidos:** nota, avaliações, distância, notificações e perfil do consumidor.

## 3. Componentes (`src/components/ui.tsx`)

| Peça | Para quê | Regras |
|---|---|---|
| `Button`, `buttonClass(variant)`, `ButtonLink` | Ações e links com cara de botão | Base `buttonVariants` (cva). `asChild` aplica a aparência ao filho (ex.: `<Button asChild><Link …/></Button>`). Variantes `primary` (grafite), `secondary`, `ghost`, `danger`. `loading` desabilita e mostra o spinner. **44 px em tela de toque** (`pointer-coarse:min-h-11`). Esse mínimo é uma media query e vence `min-h-*` na tela; para um botão maior no toque, use altura fixa (`h-12`, `h-14`), como no painel do entregador |
| `IconButton` | Botão só com ícone | `label` obrigatório (vira `aria-label` e `title`). 40 px no mouse, 44 px no toque |
| `Field` + `Input` / `Textarea` / `Select` | Formulários | `Field` envolve o campo num `<label>` (o rótulo sempre existe); dica e erro ficam fora dele e são ligados ao campo por `aria-describedby`, com `aria-invalid` no erro (`FieldControl` para outros controles). Fonte de **16 px no celular e no toque** (sem zoom automático no iPhone), 44 px de altura no toque |
| `Checkbox` | Caixa com rótulo | Área clicável de 44 px no toque, `accent-ink` |
| `Card` | Superfície com título e ações | `min-w-0`: uma tabela larga rola dentro do cartão em vez de alargar a página. As ações quebram linha no celular |
| `Table` | Tabelas | Rolagem horizontal própria. No celular, prefira uma lista de cartões (`md:hidden` e `hidden md:block`), como em Estabelecimentos e Auditoria |
| `Stat` | Número-chave com rótulo e dica | Valores com `tabular` |
| `Badge` | Etiqueta de status | Tons `green`, `amber`, `red` (mapeados para `success`, `warning`, `danger`), mais `stone`, `blue`, `sky`, `violet`, `teal`, `orange` |
| `Alert` | Aviso dentro da página | Tons `success`, `warning`, `danger`, `info`. **`danger` usa `role="alert"`; os demais usam `role="status"`.** `action` para "Tentar de novo" |
| `PageHeader` | Título da página (`h1`), subtítulo e ações | Um por página |
| `PageSkeleton`, `SkeletonList`, `Skeleton` | Carregamento | Usam `role="status"` com texto para leitor de tela |
| `LoadError` | Falha ao carregar, sem dados na tela | `role="alert"`. Explica, diz que nada foi alterado e oferece "Tentar de novo" (carregando até a recarga terminar; `onRetry` pode devolver uma promessa) |
| `StaleDataAlert` | A recarga falhou, mas a tela já tinha dados | `Alert` `warning` (`role="status"`): mantém a lista e avisa que pode estar desatualizada, com "Tentar de novo". Use em telas que se atualizam sozinhas |
| `Empty` | Estado vazio | Diz o que é a área e o que fazer; ação opcional |
| `Modal`, `Drawer` | Diálogos | Base Radix (`src/components/ui/dialog.tsx`). Prendem o foco, fecham com Esc (só o do topo) e devolvem o foco ao fechar; o fundo fica `inert` enquanto abertos. Folha inferior no celular |
| `confirmAction({title, message, confirmLabel, tone})` | Confirmação | Substitui `window.confirm` (que fica só como reserva sem provedor). Use `tone: 'danger'` para ações destrutivas |
| `Menu`, `SegmentedControl` | Menu de ações e alternância | `Menu` navega por teclado (setas, Home/End, Esc). `SegmentedControl` usa botões nativos com rótulo de grupo |
| `notify.*` (`src/lib/notify.tsx`) / `useToast()` | Retorno curto após uma ação | Um ponto só (Sonner, no topo e ao centro). `success`/`info` 3,5 s; `error`/`warning`/com ação 7 s; hover pausa, mas sai no máximo 5 s depois. `action` para "Desfazer"; `copy(texto)` copia e avisa; `id` atualiza o mesmo aviso. Erro anuncia como `alert`. Telas antigas: `toast(texto, tom)`, mesmo cartão. Não use para informação que precisa ficar visível |
| `Spinner` | Indicador dentro de botões e verificações curtas | **Não use como estado de página inteira** (use `PageSkeleton`) |
| `TeamHowItWorks`, `RolePicker`, `RolePermissions`, `AccessCard` (`src/components/team.tsx`) | Cadastro e convite de funcionários | Função em cartões com rádio nativo (nome curto como nome acessível, descrição em `aria-describedby`); permissões em `<details>` recolhido; confirmação com resumo, mensagem pronta, "Copiar acesso" e "Enviar no WhatsApp" (`wa.me`) |
| `useBusy()` (`src/lib/useBusy.ts`) | Uma ação por vez na tela | `run(chave, fn)` ignora o clique se outra ação está em andamento; `busy` diz qual (para `loading` no botão certo) e `blocked(chave)` desativa os demais. Libera sempre: sucesso, erro ou tempo limite (30 s, `onTimeout`) |

### Estruturas (shells)
**`PanelShell`** monta os dois painéis:
- desktop: barra lateral;
- tablet em retrato: trilho de ícones com "Abrir menu completo";
- celular: barra inferior com 4 atalhos e "Menu" (gaveta).

**Painéis que usam a estrutura:**
- `AppShell`: painel do estabelecimento, claro, com grupos Operação / Cardápio / Vendas & Clientes / Financeiro & Relatórios / Loja & Equipe.
- `MasterShell`: painel da plataforma, tom escuro, com a etiqueta MASTER.

O item atual recebe `aria-current="page"`.

## 4. Regras de uso

1. **Toda tela que carrega dados tem quatro estados:**
   - carregando: `PageSkeleton`/`SkeletonList`;
   - erro: `LoadError` com "Tentar de novo";
   - vazio: `Empty` com orientação;
   - preenchido.

   Nunca deixe um carregando que não termina nem um texto vermelho solto. Se a tela já tinha dados e a atualização falhar, mantenha os dados e mostre um `Alert` `warning` (exemplo: acompanhamento do pedido).
2. **"Não encontrado" é um estado próprio:** um endereço inválido mostra `Empty` com o caminho de volta, nunca um carregando infinito.
3. **Ações que exigem motivo** (auditoria) usam `Modal` com `Textarea` rotulado e confirmação desabilitada até o motivo ter 3 caracteres. Não use `prompt()`.
4. **Ações destrutivas** usam `confirmAction` com `tone: 'danger'` e um rótulo de confirmação que diga o que acontece ("Apagar dados de teste").
5. **Busca e filtros** levam um ícone `Search` decorativo (`aria-hidden`) e um nome acessível (`aria-label` ou `Field`). Use `type="search"`.
6. **Links externos** avisam "(abre em nova aba)" para leitor de tela e mostram o ícone `ExternalLink`.
7. **Ícones que carregam sentido** (✓/✕ em listas de recursos) têm texto equivalente (`sr-only` ou `aria-label`). Ícones decorativos usam `aria-hidden`.
8. **Gráficos** têm `role="img"` com um `aria-label` que lista os valores. Barras em porcentagem precisam de uma coluna com altura definida (`h-full` com o miolo `flex-1 items-end`).
9. **Barras de uso** usam `role="progressbar"` com `aria-valuenow`.
10. **Dados fictícios** só existem dentro dos testes com Supabase simulado no navegador. Em produção, a interface mostra somente dados reais.

11. **Telas de operação no celular (Mesas):** cartões de mesa de pelo menos 100 px de altura em grade de 2 colunas no celular, com o estado inteiro no `aria-label` ("Mesa 1, ocupada há 35 min, 2 rodadas, R$ 76,00, 1 pronta para servir"). Lançamento em um toque por item; item com opção obrigatória abre as opções na mesma janela ("Voltar ao cardápio") e só adiciona com a escolha feita. O botão principal fica no rodapé fixo e resume a ação ("Enviar para a cozinha · 3 itens · R$ 70,00"); vazio, explica o que falta ("Escolha os itens da rodada"). Valores mostrados antes do envio são estimativa; o total da comanda vem sempre do servidor.

12. **Saída em lote (Entregas e Minhas entregas):** a ordem das paradas é sempre a da loja (setas Subir/Descer), nunca por distância ou GPS. No celular do entregador, o quadro "Saída para conferir" vem antes das entregas, com campo de código e botão de pelo menos 48 px; o botão principal diz o que falta ("Faltam 2 para conferir") até tudo ser conferido. Código e QR só no talão de entrega; o QR é SVG gerado pelo próprio app (`src/lib/qr.ts`), sem imagem nem serviço externo.

## 5. Acessibilidade (critérios verificados nos E2E)

| Critério | Regra | Como é garantido |
|---|---|---|
| Zoom no iPhone | Campos com fonte ≥ 16 px no celular e no toque | `inputCls` (`text-base sm:text-sm pointer-coarse:text-base`); medido em e2e-public e ui-mock/master |
| Área de toque | ≥ 44 × 44 px em tela de toque | `Button`, `IconButton`, `Checkbox`, campos e fechar aviso/toast com `pointer-coarse:*`; medido no iPhone 13 e no iPad Mini |
| Foco visível | Contorno de 2 px em `brand-600` (3,6:1 sobre branco, 4,9:1 sobre grafite) | `:focus-visible` global. É proibido `outline-none` sem substituto (só contêineres de diálogo com `tabIndex=-1`) |
| Contraste | Texto AA (4,5:1). Bordas de campo e ícones com sentido ≥ 3:1 | `line-strong` nos campos. Textos secundários em `stone-500` ou mais escuro |
| Rótulos | Todo campo tem nome acessível | `Field`/`<label htmlFor>`/`aria-label`. O botão de mostrar senha não usa a palavra "senha" (contrato `getByLabel('Senha')`) |
| Anúncios | Erros como `alert`, avisos e carregamento como `status` | `Alert`, `PageSkeleton`, toasts |
| Movimento | Respeita `prefers-reduced-motion` | Animações `ui-*` e `sf-*` |
| Teclado e leitor de tela | Diálogos prendem o foco e devolvem ao fechar; com diálogo aberto o resto da página fica `inert` (fora do Tab e do leitor de tela), menos os avisos (`aria-live`). Menus com setas | `Modal`, `Drawer`, `confirmAction` (Radix), `Menu` |
| Sem rolagem lateral | Nenhuma página passa da largura da tela | Verificado em todas as telas nas suítes de navegação e no MASTER simulado |

## 6. Contratos dos testes E2E

Os testes dependem de **textos e nomes acessíveis**, não de classes CSS. Ao mudar o visual:
- **Mantenha** os rótulos dos campos (`Senha`, `E-mail`…), os nomes dos itens de navegação (`Indicadores`, `Estabelecimentos`, `Planos e recursos`, `Simulador`, `Auditoria`, `Parâmetros`…), `navLabel` ("Menu MASTER"), botões como "Tentar de novo", "Entregue", "Peguei o pedido", "Abrir mesa", "Lançar itens", "Fechar conta", "Marcar como servida" e "Liberar mesa", as listas "Mesas do salão", "Rodadas da mesa" e "Cardápio", o `data-testid="total-mesa"`, e os títulos `h1` das páginas.
- **Minhas rotas (`e2e-routes.mjs`, `e2e-dispatch.mjs`, `e2e-staff.mjs`):** o artigo "Rota LOTE-XXXX"; os itens "Entrega do pedido #N" (paradas ativas) e "Parada N: pedido #X, <desfecho>" (encerradas); o grupo "Navegação até a parada N" (ou "até o pedido #N") com os links "Abrir a parada N no Google Maps", "Abrir a parada N no Waze" e o botão "Copiar o endereço da parada N" (na avulsa, "…o pedido #N…"); quando o endereço é inválido, botões desativados "Google Maps indisponível: …"/"Waze indisponível: …"; o campo "Código do talão da parada" com o botão "Abrir parada"; o diálogo "Não entregue: pedido #N" com o grupo de rádio "Motivo da ocorrência" (Cliente ausente, Endereço incorreto, Recusada, Problema na entrega) e o botão "Registrar ocorrência"; a lista "Rotas de hoje encerradas" com itens "LOTE-XXXX: <situação>".
- **Central de Despacho (`e2e-dispatch.mjs`):** item de menu e `h1` "Central de Despacho"; o grupo "Filtros dos pedidos" com os campos "Bairro", "Região", "Horário do pedido" e "Pagamento"; o grupo "Status do pedido" ("Prontos (N)", "Em preparo (N)", "Todos"); a lista "Pedidos prontos para sair" (caixas `#N`); o bloco "Sugestões de agrupamento" com botões "Selecionar N pedidos do bairro|da região <nome>"; o botão "Revisar saída (N)" e o diálogo "Revisar saída" (campo "Entregador da saída" com opções "<nome> · <situação>", lista "Ordem das paradas", botões "Criar saída" / "Adicionar à LOTE-XXXX"); a lista "Situação dos entregadores" (itens "<nome>: <situação>"); as regiões "LOTE-XXXX de <entregador>" com "Subir/Descer o pedido #N", "Tirar o pedido #N da saída", "Despachar pela loja", "Imprimir folha", "Trocar entregador" (diálogo "Trocar entregador da LOTE-XXXX", campo "Novo entregador"), "Desfazer saída", "Reimprimir folha", os grupos "Resolver o pedido #N" ("Nova tentativa", "Voltar para a loja", "Cancelar pedido"), os links "Avisar o cliente do pedido #N pelo WhatsApp" ("Avisado (N×)"); o cartão "Concluídas hoje" com "Reimprimir a folha da LOTE-XXXX". Em Configurações, "Máximo de paradas por saída" e "Salvar capacidade"; em Entregas, o cartão "Saídas em lote" e o link "Abrir a Central de Despacho"; no entregador, a região "Saída para conferir", o campo "Código do talão", os botões "Conferir" e "Confirmar saída · N pacotes" e o parâmetro `?conferir=` do QR. No talão, o bloco "CÓDIGO DA SAÍDA".
- **Suítes:** `scripts/e2e-*.mjs`, rodadas em lojas `qa-*` isoladas, nunca na morge. O painel MASTER e a tela de divulgação são testados com o **Supabase simulado no navegador** (`scripts/ui-mock/master.mjs` e `divulgacao.mjs`): nenhum acesso de administrador é dado a nenhuma conta e nenhuma chamada sai para o projeto real.

## 7. Checklist para uma tela nova

- [ ] `PageHeader` com `h1` e, se fizer sentido, uma ação primária.
- [ ] Estados carregando, erro com "Tentar de novo", vazio com orientação, e "não encontrado" quando houver id na URL.
- [ ] Só tokens: `ink`/`paper`/`line`, `success`/`warning`/`danger`/`info`, `rounded-control`/`card`/`sheet`. Sem cor de estado crua.
- [ ] Ícones Lucide, sem emoji. Ícone com sentido tem texto equivalente.
- [ ] Campos via `Field` (16 px no toque). Botões via `Button` (44 px no toque).
- [ ] Tabela com versão em cartões no celular, ou dentro de `Card`/`Table` com rolagem própria.
- [ ] Testada no iPhone 13, no iPad Mini e no desktop: sem rolagem lateral, foco visível e navegação por teclado.
- **Alerta de pedido novo e atrasados no painel (12/12/2026, publicado em `caac2f8`):** aviso `role="status"` em `warning-50/200` com `BellRing` (pulso só com `motion-safe`), botões secundários compactos; selo `Badge amber` "novo" no cartão; botão de som `Volume2/VolumeX` com `aria-pressed`. Atrasado usa o `border-l-red-500`/`text-danger-700` já existentes da fila, com o texto "atrasado N min" (cor nunca é o único sinal).
- **Pausa da loja e esgotado hoje (12/12/2026, publicado em `bb93688`):** painel — aviso fixo `role="status"` em `danger-50/200/700` com `PauseCircle` e "Retomar agora" (`PlayCircle`, secundário compacto, 44 px no toque); "Pausar pedidos" abre `Modal` com 4 opções em botões secundários. Botão "Esgotou"/"Esgotado hoje" (`SoldOutToggle`): secundário pequeno com `aria-pressed`; marcado usa `danger-50/200/700`. Vitrine — selo "Pausada agora" no mesmo estilo de "Fechado agora" e o aviso de loja fechada com o texto da pausa; item esgotado hoje reaproveita o selo cinza "Esgotado" com o texto "Esgotado hoje" (o texto nunca depende só da cor).
