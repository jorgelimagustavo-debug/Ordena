# ORDENA Design System — Fase A: Auditoria Visual Completa

> Aprovado em 10/12/2026 (plano B→G e decisões 1–3: botão primário grafite no painel e laranja nos CTAs públicos; menu agrupado em Operação, Cardápio, Vendas & Clientes, Financeiro & Relatórios, Loja & Equipe; página interna de referência sem link no menu e sem dados reais).

Modo somente leitura. Nenhum arquivo do repositório e nenhum dado do banco foi alterado. HEAD analisado: `484a80f`. A loja morge só foi aberta para visualização, sem nenhuma escrita.

---

## 1. Inventário

### Páginas
| Área | Páginas |
|---|---|
| Pública | Landing, Entrar, Criar conta, Esqueci/Redefinir senha, Onboarding, Escolha de loja (TenantPicker), Legal |
| Cardápio público | Storefront (794 linhas: vitrine, produto, carrinho, checkout), OrderTracking (acompanhamento) |
| Proprietário/gestão | Dashboard, Pedidos, Resumo do dia, Cozinha, Entregas, Cardápio, Importar cardápio, Combos, Promoções, Cupons, Estoque, Clientes, CRM, Financeiro, Relatórios, Análises, Equipe, Divulgação, Assistente (Wizard), Configurações, Assinatura |
| Funcionários | As mesmas telas do painel, filtradas por permissão (Pedidos, Cozinha, Entregas) |
| Entregador | CourierPanel |
| MASTER | MasterShell, Dashboard, Estabelecimentos, Detalhe do estabelecimento, Planos, Simulador, Auditoria, Configurações da plataforma |

### Componentes compartilhados
- **`ui.tsx`:** cn, Button (primary/secondary/ghost/danger), Field, Input, Textarea, Select, Checkbox, Card, Badge, Spinner, Empty, Modal, PageHeader, Stat, Toast, Table, `confirmAction`.
- **`gates.tsx`:** FeatureGate, LockedFeature, LimitMeter, ActionProvider.
- **Outros:** AppShell, Logo/LogoMark/PoweredBy, PreparingBanner, LegalLinks.

Os Ciclos 1 a 5 ficaram consistentes entre si: Pedidos com cartões e urgência, Impressão, Resumo do dia. Porém usam padrões locais, como o seletor segmentado e cartões feitos à mão, que ainda não existem como componentes.

---

## 2. Tokens, tipografia e cores

### Tipografia: problema principal
- O `index.css` declara `--font-sans: "Inter"`, mas **a Inter nunca é carregada**. Confirmei no navegador: só a Plus Jakarta Sans 800 (logo) é baixada. Na prática o texto usa a fonte do sistema: San Francisco no iPhone, Roboto no Android e Segoe no Windows. Por isso o produto muda de aparência em cada aparelho.
- **Manrope** não existe no projeto. Proposta: auto-hospedar via `@fontsource/manrope` com os pesos 400, 500, 600, 700 e 800, apenas o subconjunto latin, e `font-display: swap`. Custo estimado de 5 × ~15–20 kB em woff2, baixados sob demanda por peso. Nenhuma chamada a CDN externo.
- O logotipo continua em Plus Jakarta Sans 800, com tracking de -4%, conforme `docs/marca/LEIA-ME.txt`, e não muda.
- **Escala de tamanhos atual:** text-sm 259, text-xs 182, text-lg 20, text-2xl 12, text-xl 9, text-base 6. Há também tamanhos arbitrários: `text-[10px]` ×4, `text-[11px]` ×2 e `text-[15px]` ×4.
- **Pesos:** medium 129, semibold 94, bold 17, extrabold 1. Não há hierarquia clara de títulos: PageHeader, títulos de cartão e títulos de modal usam pesos diferentes.

### Cores
| Oficial (manual da marca) | Hex | No código |
|---|---|---|
| Grafite | #1C1917 | stone-900 (usado no botão primário e no texto) |
| Laranja | #EA580C | brand-600 (usado só 16 vezes) |
| Papel | #FAFAF9 | stone-50 (fundo) |

- **Uso por família:** stone 597, white 99, amber 75, emerald 52, red 43, brand 16, sky 10, além de violet, blue, teal, green e orange avulsos. Existe também um `bg-[#e7f6e5]` fixo no código.
- **Não há tokens semânticos** (sucesso, aviso, erro, informação, superfície, borda). Cada tela escolhe sua cor: o "aviso" aparece em amber, orange ou yellow conforme a página.
- **O laranja oficial quase não aparece no painel.** O botão primário é grafite, enquanto a landing usa CTA laranja e o painel usa CTA grafite. Isso é aceitável se for intencional, mas precisa estar documentado como regra.
- **Cardápio público:** a cor da loja vem da configuração do estabelecimento (#E85A2C na morge). Essa cor é do cliente e deve continuar separada da paleta ORDENA.

### Espaçamento, raios e sombras
- **Raios:** rounded-lg 72, rounded-xl 55, rounded-full 30, rounded-2xl 17, rounded 12, rounded-md 8, rounded-3xl 2. São sete valores; proponho três: controle (8 px), cartão (12 px) e folha/modal (16 px), mais pill.
- **Sombras:** quase inexistentes (12 usos no total). A elevação é feita só com borda. Proponho três níveis: borda, flutuante (dropdown/toast) e modal.
- **Larguras de página:** o app usa `max-w-6xl` e o MASTER usa `max-w-7xl`. Os paddings de página variam.
- **Bordas:** stone-200 nos cartões e stone-300 nos inputs. O contraste dos inputs fica baixo, cerca de 1.5:1 sobre branco, abaixo do 3:1 que a WCAG pede para componentes.

### Ícones (Lucide)
- **Tamanhos:** size-4 domina com 76 usos, mas também aparecem 3, 3.5, 5, 6, 7 e 10.
- **Pares misturados para o mesmo sentido:** AlertTriangle e AlertCircle, Check e CheckCircle2, Store e Building2.
- A Cozinha usa o caractere unicode "⚠" em vez de ícone.
- `strokeWidth` só é personalizado no Storefront e no OrderTracking.
- **Proposta:** 16 px inline, 20 px em botões grandes e navegação, 24 px em destaques; stroke padrão de 2 (1.75 no público); um mapa semântico único de ícones.

---

## 3. Componentes duplicados e UI feita à mão
| Padrão | Ocorrências | Proposta |
|---|---|---|
| `<button>` cru | 51 em 19 arquivos (Storefront 19, Menu 5, Wizard 4); `<Button>` aparece 168 vezes | Button com variantes e `IconButton` |
| Seletor segmentado | 5 cópias (Landing, Equipe, Pedidos, Assinatura, Resumo) | `SegmentedControl` |
| Link com aparência de botão | gates, Dashboard, MenuImport, Wizard ×2 | `ButtonLink` |
| Cartão "rounded-xl border bg-white" | 13 cópias em 8 arquivos | usar `Card` |
| `<table>` cru | 8 (contra 17 `<Table>`) | `Table` responsivo (tabela no desktop, lista no celular) |
| `<input>` cru | 19 | Input/Checkbox/Radio/Switch |
| `window.confirm` | `confirmAction` (18 usos) e chamadas diretas no Simulador e em Planos do MASTER | `ConfirmDialog` acessível, que retorna Promise |
| Gaveta mobile | feita à mão no AppShell | `Drawer` |

---

## 4. Experiência mobile (iPhone, Android, tablet, desktop)

Capturas: iPhone 13, Galaxy S9+, iPad Mini e 1440×900, nas páginas landing, entrar, cadastro e loja.

| Métrica | Resultado |
|---|---|
| Overflow horizontal | 0 em todos |
| Erros JS | 0 |
| Escritas | 0 |
| Alvos de toque < 32 px | landing 3, entrar 3, loja 3, cadastro 5 (checkbox de termos 13 px, links de rodapé) |
| Menor fonte de input | entrar 14 px, cadastro 12 px, loja 16 px |

Inputs com fonte abaixo de 16 px fazem o **iOS dar zoom ao focar**: o `inputCls` usa text-sm, e isso afeta checkout, login e cadastro.

### Painel
- **Botão de menu do AppShell:** sem padding, com alvo de cerca de 24 px.
- **X de fechar a gaveta:** posicionado de forma absoluta em `left-60`, branco sobre o overlay. Fica deslocado e é pouco descobrível.
- **MASTER:** a barra superior não tem menu mobile. No celular os links se espremem e transbordam.
- **Tablets:** o painel não tem layout intermediário. Abaixo de `lg` vira gaveta, então no iPad em retrato a navegação some.

---

## 5. Interação
| Item | Situação atual | Proposta |
|---|---|---|
| Transições | Quase nenhuma (transition-colors ×6); animações só no Storefront (`sf-bump`/`sf-rise`) | Tokens de movimento (120/200 ms, ease-out) respeitando `prefers-reduced-motion` |
| Botões | Sem estado de carregamento padronizado (cada tela troca o texto) | `Button loading` com spinner e largura estável |
| Foco | `focus:outline-none` nos inputs anula o foco global | Anel de foco consistente em todos os controles |
| Carregamento | Só Spinner centralizado | Skeletons nas listas (Pedidos, Clientes, Cardápio, Dashboard) |
| Modais | Bottom sheet no celular sem animação; sem trap de foco; ESC parcial | `Modal`/`Sheet` com trap de foco, ESC, retorno de foco e animação |
| Menus | Não há dropdown/menu de ações; tudo vira botão solto | `Menu` (ações secundárias) |
| Estados vazios | `Empty` é uma caixa tracejada só com texto | Ícone + título + descrição + ação, nunca com dados fictícios |
| Toasts | Sem botão de fechar; sem variante de aviso | Variantes sucesso/erro/aviso/info, botão de fechar e `aria-live` |
| Alertas inline | Banners feitos à mão (PreparingBanner, "Antes de fechar", gates) | `Alert` com tons semânticos |

---

## 6. Análise por área

### Painel MASTER
- **Shell:** a barra superior não tem versão mobile e a largura (`max-w-7xl`) é diferente do app.
- **Planos e Simulador:** `window.confirm` nativo em ações sensíveis, como alterar plano oficial. Precisa de diálogo explícito com resumo do impacto.
- **Tabelas:** densas e sem versão em lista no celular; os filtros não têm aparência padronizada.
- **Pontos positivos:** dados reais, sem números fictícios. Isso será mantido.

### Painel do proprietário
- **Dashboard:** usa Stat simples; os KPIs têm estilos diferentes dos do Resumo do dia (Ciclo 5). Vale unificar em `StatCard`.
- **Navegação:** a lista lateral é longa, com mais de 20 itens sem agrupamento. Proposta de grupos: Operação (Pedidos, Resumo, Cozinha, Entregas), Cardápio, Vendas & Clientes, Financeiro & Relatórios, Loja & Equipe.
- **Configurações e Cardápio:** formulários longos sem seções fixas e sem barra de salvar persistente.
- **Assinatura:** o seletor segmentado está duplicado; os cartões de plano são diferentes dos da landing.

### Funcionários (Pedidos, Cozinha, Entregas)
- **Pedidos (Ciclo 4):** é a melhor tela hoje e serve de referência para urgência, ação principal e impressão.
- **Cozinha:**
  - **bug visual:** pedido no salão (`dine_in`) aparece como "retirada";
  - o tempo de espera não se atualiza sozinho;
  - não há indicação de urgência;
  - usa o caractere "⚠".
- **Entregas:** cartões com outro estilo e status em badges de cores diferentes das de Pedidos.

### Entregadores (CourierPanel)
- **Telefone:** aparece cru ("+55…"), sem máscara e sem botão de ligar/WhatsApp com alvo grande.
- **"Não entregue":** a ação não pede confirmação, então um toque acidental já registra a falha.
- **Recentes:** a lista mostra o status interno "failed" sem tradução.
- **Botões:** precisam de pelo menos 48 px, porque o uso é na rua, com uma mão.

### Cardápio digital público (Storefront)
- **Visual:** é a parte mais polida, com animações e cor da loja.
- **Código:** 19 `<button>` crus e estilos próprios.
- **Fonte:** usa a do sistema; com Manrope fica igual em iPhone e Android.
- **Navegação:** cabeçalho e chips de categoria funcionam; alvos de toque de 3 itens ficam abaixo de 32 px.
- **Desempenho:** o bundle público precisa continuar leve. A Manrope entra só com os pesos usados.

### Checkout e acompanhamento
- **Checkout:** os campos usam 14 px e causam zoom no iOS. Os erros de validação aparecem de formas diferentes.
- **OrderTracking:** a linha do tempo é boa, mas o estado "cancelado" e o "aguardando confirmação" precisam de mais destaque e de texto claro.

### Login e cadastro
- **Pontos positivos:** layout limpo, centralizado e coerente com a marca.
- **Problemas:**
  - inputs de 14 px no login e de 12 px no cadastro, com zoom no iOS;
  - checkbox de termos com 13 px;
  - links "Esqueci minha senha" e "Criar conta" com alvo pequeno;
  - borda de input com baixo contraste;
  - não há botão de mostrar/ocultar senha;
  - o botão não mostra estado de carregamento padronizado.

---

## 7. Plano do ORDENA Design System (Fases B → G)

### Princípios que valem para todas as fases
- **Mudança só visual:** nada muda em Supabase, RLS, migrations, regras de negócio ou planos oficiais. A camada de impressão (ticket.ts/printing.ts) fica intocada.
- **Marca preservada:** ORDENA®, logotipo e cores oficiais continuam como estão. O laranja #EA580C vira o token `brand`, o grafite #1C1917 vira `ink` e o papel #FAFAF9 vira `paper`.
- **Zero dados fictícios:** estados vazios e skeletons nunca mostram números inventados.
- **Contratos E2E preservados:** os textos e aria-labels existentes ficam iguais, por exemplo:
  - "Confirmar pedido", "Imprimir comanda", "Reimprimir comanda", "Registrar pedido", "Total";
  - "Números do período", "Pagamentos por forma", "Etapas da fila", "Imprimir fechamento".
- **Fluxo de cada fase:**
  1. backup e tag git;
  2. typecheck, vitest, test:db, test:billing, test:ai e audit;
  3. E2E (print, orders, shift) em loja isolada qa-*, local e produção;
  4. limpeza de QA;
  5. checagem dos hashes da morge;
  6. registro em `docs/PROGRESS.md`.
- **Orçamento de bundle:** o bundle principal pode crescer no máximo +8 kB gzip (sem contar fontes). Fontes só em woff2 latin.
- **Entrega gradual:** um commit por fase, cada um revertível sozinho.

### Fase B — Fundações (tokens e fonte)
- **Manrope:** instalar `@fontsource/manrope` com os pesos 400 a 800 e trocar `--font-sans`; a Plus Jakarta continua só no logo.
- **Tokens no `@theme`:**
  - cores semânticas: ink, paper, brand, surface, border, muted, success, warning, danger, info;
  - tipografia: display, h1, h2, h3, body, small, caption;
  - raio: control, card, sheet;
  - elevação: 0, 1, 2, 3;
  - movimento: duração e easing.
- **Bordas e foco:** borda de input com contraste ≥ 3:1 e anel de foco global consistente.
- **Página interna `/app/<loja>/design-system` (só para dev):** catálogo vivo dos tokens e componentes, fora da navegação e sem dados.
- **Risco baixo:** a mudança é visual e global. Os E2E não dependem da fonte.

### Fase C — Componentes centrais
- **Componentes a fazer ou refazer em `ui.tsx` (ou `components/ui/*`):**
  - Button (incluindo estado loading), IconButton, ButtonLink;
  - Input, Textarea, Select, Checkbox, Radio, Switch e PasswordInput, todos com 16 px no celular;
  - Card, Badge/StatusBadge (mapa único de status de pedido), StatCard;
  - SegmentedControl, Tabs;
  - Modal/Sheet com trap de foco, ConfirmDialog (substitui `window.confirm`), Menu, Drawer;
  - Toast (variantes e botão de fechar), Alert;
  - Skeleton, EmptyState, Table responsiva.
- **Mapa único de ícones** Lucide e de tamanhos.
- **Compatibilidade:** as APIs atuais continuam funcionando, então a migração das telas é incremental.
- **Testes:** testes unitários de Modal/ConfirmDialog (foco e ESC) e de StatusBadge.

### Fase D — Shells e navegação
- **AppShell:**
  - navegação agrupada;
  - gaveta acessível com alvos de 44 px e o X dentro do painel;
  - modo trilho (só ícones) para tablet;
  - cabeçalho com loja, plano e usuário.
- **MasterShell:** menu mobile, mesma largura e mesmo padrão do AppShell.
- **Páginas:** PageHeader padronizado (título, descrição, ações) e larguras unificadas.

### Fase E — Telas do proprietário, funcionários e entregadores
- **Ordem de migração para os componentes da Fase C:**
  1. Dashboard
  2. Pedidos (ajuste fino, mantendo o contrato)
  3. Resumo
  4. Cozinha
  5. Entregas
  6. CourierPanel
  7. Cardápio, Combos, Promoções, Cupons, Estoque
  8. Clientes, CRM
  9. Financeiro, Relatórios, Análises
  10. Equipe, Divulgação, Assistente, Configurações, Assinatura
- **Correções incluídas:**
  - Cozinha: rótulo de salão, tempo que se atualiza e urgência;
  - CourierPanel: telefone formatado, botões de ligar/WhatsApp, confirmação de "Não entregue" e status traduzido;
  - formulários longos: barra de salvar fixa.
- **Execução em sub-lotes** (operação, catálogo, gestão), cada um com o fluxo completo de validação.

### Fase F — Público: cardápio, checkout, acompanhamento e autenticação
- **Storefront:** botões crus migram para componentes, mantendo a cor da loja e as animações atuais.
- **Checkout:** inputs de 16 px, validação inline uniforme e botão "Registrar pedido" com estado de carregamento.
- **OrderTracking:** estados mais claros.
- **Landing, Entrar, Cadastro e Recuperação:** alvos de 44 px, mostrar/ocultar senha e estado de carregamento.
- **Validação:** link preview 21/21; Lighthouse de desempenho e acessibilidade no celular antes e depois; nenhuma escrita na morge (só visualização).

### Fase G — MASTER, polimento e regressão final
- **MASTER:**
  - telas passam a usar os componentes;
  - ConfirmDialog com resumo de impacto em Planos e Simulador (as regras não mudam);
  - tabelas viram lista no celular.
- **Varredura final para eliminar:**
  - `<button>` cru;
  - `window.confirm`;
  - cores fixas no código;
  - tamanhos de texto arbitrários.
- **Regressão completa:**
  - E2E (print, orders, shift);
  - capturas em 4 dispositivos, todas as telas, antes e depois;
  - axe (acessibilidade);
  - orçamento de bundle.
- **Documentação:** `docs/DESIGN-SYSTEM.md` com os tokens, os componentes e as regras de uso.

---

## 8. Riscos e mitigação
| Risco | Mitigação |
|---|---|
| Quebrar seletores dos E2E | Manter textos e aria-labels; rodar os 3 E2E em cada fase |
| Troca de fonte mudar quebras de linha (comanda/landing) | A impressão usa CSS próprio (`BASE_CSS`), fora do escopo; capturas antes e depois |
| Crescimento do bundle | Orçamento por fase, medido no build |
| Regressão no checkout real | Testar só em lojas qa-*; morge apenas visualização e checagem de hashes |
| Mudanças grandes difíceis de reverter | Um commit por fase ou sub-lote, com tag de backup |

## 9. Decisões que dependem de você
1. **Botão primário do painel:** continua grafite (como hoje, sóbrio, com laranja só em destaques) ou passa a ser laranja? Recomendo **grafite no painel e laranja em CTAs públicos e de conversão**, que é o padrão atual, só que formalizado.
2. **Navegação agrupada do painel (Fase D):** aprova os grupos propostos?
3. **Página `/app/<loja>/design-system`:** ok publicar como rota oculta, sem dados e sem link na navegação?
