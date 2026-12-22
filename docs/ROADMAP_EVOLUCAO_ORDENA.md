# ORDENA® — Roadmap de Evolução

> Documento oficial de planejamento, consolidado em 22/12/2026. **Não é uma lista de entregas aprovadas para execução:**
> cada onda depende de autorização expressa do proprietário.
>
> Convenção de situação (verificada no repositório, sem suposições):
> - **[EXISTE]** — está no `main`/produção, com a evidência indicada.
> - **[PARCIAL]** — existe algo, mas com lacuna relevante.
> - **[BRANCH]** — implementado e testado num branch, **não publicado**.
> - **[NÃO EXISTE]** — ainda não há código.

---

## 1. Visão geral do ORDENA

**Posicionamento.** O ORDENA é um SaaS multiestabelecimento para negócios locais de alimentação (pizzaria, hamburgueria,
restaurante, sorveteria, cafeteria e outros) que reúne vitrine e pedidos online, operação (cozinha, mesas, despacho,
entregadores), gestão (financeiro, estoque, CRM, relatórios) e inteligência artificial. A visão é ser um **ecossistema
inteligente para negócios locais**, não apenas um cardápio digital.
Slogan: **ORDENA® — TECNOLOGIA QUE TRABALHA POR VOCÊ.**

**Stack.** Vite + React + TypeScript + Tailwind; Supabase (Postgres com RLS por `tenant_id`, Auth, Storage, Realtime,
Edge Functions, `pg_cron`); Vercel (ordenaapp.com.br); Mercado Pago (assinaturas); Gemini (importação de cardápio).

**Regras desta fase (planejamento).**
- Sem auditoria final/pente-fino, sem merge no `main`, sem deploy e sem alteração em produção até autorização expressa.
- Sem alterar código, banco, configurações ou branches existentes; documentação só em branches dedicados de docs.
- Não remover funcionalidades, não usar dados fictícios em produção, preservar a loja morge e as lojas reais.

**Estado do ORDENA NEXA (add-on pago de atendimento no WhatsApp).**
| Onda | Conteúdo | Situação |
|---|---|---|
| 1 | Base comercial: contratação, pagamento, renovação, cancelamento, telas da loja e GESTÃO NEXA | [EXISTE] em produção (migration 0047), **vendas fechadas** (`accepting_new = false`) |
| 2 | WhatsApp Cloud API (webhook com HMAC), fila em tabela, NEXA AI CORE com adaptador Gemini | [BRANCH] `feat/nexa-wave-2` → `feat/nexa-wave-3` (migration 0048) |
| 3 | Central de atendimento, pedidos com confirmação explícita (SIM/NÃO) e valores 100% do banco, retry/agendamento | [BRANCH] `feat/nexa-wave-3` @ `6d437e4` (migration 0049) |
| Destaque | Card no menu, banner no Início e controles no MASTER (desligados por padrão) | [BRANCH] `feat/nexa-wave-3` @ `097333d` (migration 0050) |

Pendências do go-live do NEXA: credenciais da Meta e do provedor de IA, `pg_net` + secrets do Vault, decisões comerciais
(franquias, planos elegíveis, retenção) — ver `docs/nexa/PROGRESS.md` no branch.

**Estado do ORDENA AUTOPILOT® (inteligência operacional, gratuita nos três planos).** Arquitetura e ondas **aprovadas**,
nada implementado. Especificação completa em 5 documentos no branch `docs/autopilot-spec` @ `cd86bb3`:
`AUTOPILOT_PRODUCT_SPEC.md`, `AUTOPILOT_ARCHITECTURE.md`, `AUTOPILOT_AI_AGENTS.md`, `AUTOPILOT_SECURITY.md`,
`AUTOPILOT_ROADMAP.md`.

---

## 2. Os seis blocos de desenvolvimento

| Bloco | Escopo |
|---|---|
| **01 — Inteligência Artificial** | ORDENA NEXA, ORDENA AUTOPILOT®, importação de cardápio por IA, análises preditivas, agentes e automações inteligentes |
| **02 — Operação** | Pedidos, cozinha, balcão, mesas/comandas, Central de Despacho, entregadores, despacho em lote, taxas e rotas, notificações e automações operacionais |
| **03 — Gestão Empresarial** | Financeiro, contas a pagar, caixa, estoque, CRM CONNECT, relatórios, indicadores, funcionários, inteligência de vendas |
| **04 — Experiência do Cliente** | Vitrine, cardápio, checkout, acompanhamento, reservas, mobile, personalização, fidelidade/cupons, comunicação com a loja |
| **05 — Funcionários e Produtividade** | Painéis (cozinha, garçom, balcão, entregador), permissões, impressões, atalhos, comunicação interna |
| **06 — Ecossistema ORDENA** | Multiestabelecimento, planos e recursos, cobrança, MASTER, integrações externas, novos segmentos e modelos comerciais |

---

## 3. Funcionalidades existentes

Levantamento factual feito no repositório em 22/12/2026 (código do `main`, igual ao dos branches fora do NEXA).

### Bloco 01 — IA
| Funcionalidade | Situação | Evidência |
|---|---|---|
| Importação de cardápio por IA (PDF/foto) com validador anti-invenção e teto de gasto | [EXISTE] | `supabase/functions/menu-import-extract`, migrations 0025/0026 |
| NEXA Onda 1 | [EXISTE] | 0047, `src/pages/app/Nexa.tsx`, `src/pages/master/NexaAdmin.tsx` |
| NEXA Ondas 2–3 e Destaque | [BRANCH] | 0048–0050, `supabase/functions/nexa-*`, `_shared/nexa-ai-core.ts` |
| ORDENA Insight (Radar) — regras determinísticas no navegador | [EXISTE] | `src/lib/radar.ts`, `src/pages/app/Insight.tsx`, `docs/INSIGHT.md` |

### Bloco 02 — Operação
| Funcionalidade | Situação | Evidência |
|---|---|---|
| Gestão de pedidos (vitrine e manual) | [EXISTE] | `orders`, `order_status_history`, `place_order`, `Orders.tsx` |
| Cozinha com ticket | [EXISTE] | `Kitchen.tsx`, `KitchenPrint.tsx`, 0046 |
| Mesas e comandas (abrir, rodadas, conta, pagamento, transferência) | [EXISTE] | 0034, 0042, 0044, 0045, `Tables.tsx`, `TableBill.tsx` |
| Central de Despacho com capacidade | [EXISTE] | `Dispatch.tsx`, 0037, `delivery_dispatch_settings` |
| Despacho em lote (saídas, talão com QR) | [EXISTE] | `delivery_runs`, `delivery_run_events`, `docs/DESPACHO_EM_LOTE.md` |
| Entregadores ("Minhas entregas", "Minhas rotas") | [EXISTE] | `couriers`, `deliveries`, `CourierPanel.tsx` |
| Regiões de entrega com taxa, mínimo e tempo | [EXISTE] | `delivery_zones` |
| Pausa da loja e "esgotado hoje" | [EXISTE] | 0033 (`paused_until`, `sold_out_until`) |
| Impressão automática (80 mm, 58 mm, A4) | [EXISTE] | 0027, `tenant_print_settings`, `src/lib/printing.ts` |
| Alerta sonoro de novo pedido | [EXISTE] | `docs/NEW_ORDER_SOUND.md` |
| Resumo do dia e fechamento de turno | [EXISTE] | `ShiftSummary.tsx` |

### Bloco 03 — Gestão Empresarial
| Funcionalidade | Situação | Evidência |
|---|---|---|
| Financeiro (receitas/despesas) | [EXISTE] | `financial_transactions`, `Financial.tsx` |
| Contas a pagar, folha e aviso antecipado | [EXISTE] | `payables`, `payable_rules`, `payroll_payees`, 0040/0041 |
| Estoque por produto com movimentações | [EXISTE] | `products.stock_qty`, `stock_movements`, `Inventory.tsx` |
| CONNECT CRM (clientes, segmentos, aniversários, recuperação, campanhas com envio manual por `wa.me`) | [EXISTE] | 0038, `src/pages/app/crm/*`, `docs/CONNECT_CRM.md` |
| Programa de pontos | [EXISTE] | 0039, `docs/LOYALTY_POINTS.md` |
| Relatórios (vendas, CSV) e análises | [EXISTE] | `report_sales`, `Reports.tsx`, `Analytics.tsx` |
| Equipe, papéis e permissões personalizadas | [EXISTE] | `roles`, `role_templates`, `role_permissions`, `staff-invite`, `Team.tsx` |

### Bloco 04 — Experiência do Cliente
| Funcionalidade | Situação | Evidência |
|---|---|---|
| Vitrine com logo, capa e cor | [EXISTE] | `Storefront.tsx`, 0022/0023 |
| Cardápio com adicionais e combos | [EXISTE] | `categories`, `product_addon_groups`, `combos` |
| Checkout, cupons e promoções | [EXISTE] | `place_order`/`price_order`, `coupons`, `promotions` |
| Acompanhamento do pedido | [EXISTE] | `OrderTracking.tsx` (`public_token`) |
| Pedir de novo e "Suas lojas" | [EXISTE] | `DeviceOrders.tsx` |
| Diretório público de lojas | [EXISTE] | 0029, `Stores.tsx` |
| Reservas (registradas pela equipe) | [EXISTE] | 0043, `Reservations.tsx` |

### Bloco 05 — Funcionários e Produtividade
| Funcionalidade | Situação | Evidência |
|---|---|---|
| Painéis de cozinha, garçom e entregador | [EXISTE] | `Kitchen.tsx`, `Tables.tsx`, `CourierPanel.tsx` |
| Permissões por chave (catálogo `permissions`) e perfis restritos (Garçom, Cozinha, Entregador) | [EXISTE] | `permissions`, `private.has_permission`, `base_role` |
| Impressões (pedido, cozinha, conta, talão de despacho) | [EXISTE] | `printing.ts`, `ticket.ts`, `tableBill.ts` |
| Atalhos no celular (barra inferior, ações rápidas) | [EXISTE] | `PanelShell.tsx`, `components/dashboard.tsx` |

### Bloco 06 — Ecossistema
| Funcionalidade | Situação | Evidência |
|---|---|---|
| Multiestabelecimento por conta | [EXISTE] | `tenant_users`, `TenantPicker.tsx` |
| Planos BASIC/PRO/MASTER, motor de recursos, teste de 3 dias, upgrade, simulador | [EXISTE] | 0002, 0016, 0021, `docs/PLANS_ENGINE.md` (valores do documento são de demonstração) |
| Cobrança de assinatura via Mercado Pago | [EXISTE] (cobrança real ainda não liberada) | `billing-checkout`, `mercadopago-webhook` |
| Painel MASTER (lojas, planos, auditoria, simulador, GESTÃO NEXA) | [EXISTE] | `src/pages/master/*` |
| Ponte n8n e PostHog | [PARCIAL] — prontos, **desligados** | `n8n-bridge`, `docs/N8N.md` |

---

## 4. Melhorias pendentes (evolução do que já existe)

| Melhoria | Bloco | Situação | Lacuna real | Prioridade sugerida |
|---|---|---|---|---|
| Painel de balcão / PDV | 02/05 | [NÃO EXISTE] | só "Novo pedido" manual em `Orders.tsx` | P1 |
| Abertura e fechamento de caixa com saldo, sangria e suprimento | 03 | [PARCIAL] | há fechamento de turno (`ShiftSummary.tsx`), sem caixa com saldo | P1 |
| Estoque mínimo por produto | 03 | [NÃO EXISTE] | pré-requisito do AUTOPILOT (Onda 0) | P1 |
| Insumos e ficha técnica (baixa por ingrediente) | 03 | [NÃO EXISTE] | estoque é por produto | P2 |
| Fornecedores e compras | 03 | [NÃO EXISTE] | `stock_movements.reason = 'purchase'` sem cadastro de fornecedor | P3 |
| Taxa de entrega por distância/CEP | 02 | [PARCIAL] | `delivery_zones` por nome, sem geocodificação | P2 |
| Notificações do navegador | 02/05 | [NÃO EXISTE] | só som e tela aberta | P1 |
| Notificações push (app fechado) | 02/05 | [NÃO EXISTE] | sem service worker | P2 (pós-AUTOPILOT Onda 3) |
| Reserva online pelo cliente | 04 | [PARCIAL] | funções de reserva liberadas só para `authenticated` (equipe) | P1 |
| Aviso automático de status ao cliente | 02/04 | [PARCIAL] | hoje `wa.me` manual; automático depende do NEXA | P2 |
| Personalização ampliada da vitrine | 04 | [PARCIAL] | só logo, capa e uma cor | P3 |
| Atalhos de teclado nos painéis | 05 | [NÃO EXISTE] | — | P3 |
| Insight com histórico e regras no servidor | 01/03 | [PARCIAL] | regras só no navegador; vira o Nível 1 do AUTOPILOT | P1 (via AUTOPILOT) |
| Disparo de campanhas do CRM pelo WhatsApp oficial | 03 | [PARCIAL] | envio manual; depende do NEXA e de modelos aprovados | P3 |
| Mais relatórios no servidor (produtos, horários, canais) | 03 | [PARCIAL] | só `report_sales` | P2 |

---

## 5. Novas funcionalidades

| Funcionalidade | Bloco | Objetivo | Dependências | Prioridade sugerida |
|---|---|---|---|---|
| Pagamento online do cliente (Pix e cartão) | 04/06 | receber no checkout, reduzir calote e troco | gateway (Mercado Pago já integrado para assinaturas), conciliação no Financeiro, webhooks idempotentes | P1 |
| Avaliações de pedidos e da loja | 04 | reputação e retorno ao lojista | moderação, vínculo com pedido entregue (sem avaliação anônima sem pedido) | P2 |
| Comunicação interna e tarefas da equipe | 05 | recados, tarefas e passagem de turno | entidade de tarefas; base para ações do AUTOPILOT | P2 |
| Visão consolidada de rede (várias lojas) | 06 | dono com várias unidades vê tudo num painel | agregação respeitando RLS e permissões por loja | P2 |
| Nota fiscal (NFC-e) | 03/06 | obrigação fiscal | parceiro emissor, certificado digital por loja, regras por estado | P3 (avaliar demanda) |
| Integração com marketplaces (ex.: iFood) | 06 | centralizar pedidos de outros canais | APIs e homologação dos parceiros; novo valor em `orders.source` | P3 |
| Expansão para varejo e conveniência | 06 | novos segmentos | código de barras, variações (tamanho/cor), PDV, estoque por SKU | P3 |
| API pública / webhooks para parceiros | 06 | ecossistema de integrações | autenticação por chave, limites, versionamento (a ponte n8n é o embrião) | P3 |

---

## 6. Inovações com inteligência artificial

### ORDENA NEXA (add-on pago)
- **Ondas 1–3:** ver §1. Princípios já implementados: valores e resumos de pedido vindos 100% do banco, pedido só com
  "SIM" do cliente, comprovante de pagamento sempre vai para humano, ferramentas fechadas, nenhum segredo no frontend,
  isolamento por loja e bloqueio de Garçom/Cozinha/Entregador.
- **Go-live do NEXA:** credenciais da Meta (app, App Secret, verify token, usuário do sistema, WABA/Phone Number ID),
  chave e modelo do provedor de IA, `NEXA_INTERNAL_SECRET`, `pg_net` + secrets do Vault (`nexa_worker_url`,
  `nexa_internal_secret`), franquias e preço publicados, abertura de vendas pelo MASTER.
- **Próximas evoluções:** modelos aprovados fora da janela de 24 h, opt-out, retenção/expurgo, resposta em áudio.

### ORDENA AUTOPILOT® (gratuito nos três planos)
- **Regras determinísticas primeiro:** motor de sinais em SQL, agendado por `pg_cron`; IA generativa só para explicar e
  resumir.
- **Ondas:** 0 pré-requisitos (estoque mínimo) · 1 fundação e sinais (cozinha, despacho, estoque, contas) · 2 ações com
  aprovação humana · 3 inteligência empresarial + camada generativa · 4 agentes com IA · 5 autonomia controlada.
- **Decisões fechadas:** módulo só onde o plano inclui o recurso de origem e o usuário tem a permissão; cota mensal baixa
  de IA por loja + teto global no MASTER com **fallback silencioso** para o texto determinístico; Ondas 0–2 sem `pg_net`;
  sem push na v1.
- **Relação com o NEXA:** AUTOPILOT é interno e nunca fala com o cliente; NEXA é o atendimento ao cliente. Compartilham
  o núcleo de IA e o controle de custo.

### Outras oportunidades com IA (sugestões, não aprovadas)
Descrição de produtos e sugestão de fotos na edição do cardápio; leitura de nota de compra para lançar estoque; resumo
semanal do negócio (via AUTOPILOT Onda 3).

---

## 7. Prioridades

| Prioridade | Significado |
|---|---|
| **P0** | bloqueia o lançamento comercial |
| **P1** | primeiro ciclo depois do lançamento (ou junto, se pronto e auditado) |
| **P2** | evolução de médio prazo |
| **P3** | expansão / estratégico, depende de demanda ou de parceiros |

### Antes do go-live (P0)
1. Pente-fino geral e auditoria de segurança (fase seguinte a este roadmap).
2. Validação da cobrança real das assinaturas (Mercado Pago) e limpeza do checklist pré-cobrança (função temporária
   `mp-diagnostic`).
3. Confirmação dos planos e preços oficiais (os do `docs/PLANS_ENGINE.md` são de demonstração).
4. Decisão sobre o NEXA no lançamento: publicar as Ondas 2–3 com credenciais, ou manter só a Onda 1 com vendas fechadas.
5. Decisão sobre `pg_net` em produção.

### Pós-lançamento
- **P1:** AUTOPILOT Ondas 0–2; estoque mínimo; balcão/PDV e caixa; pagamento online do cliente; reserva online;
  notificações do navegador.
- **P2:** AUTOPILOT Onda 3 (com provedor de e-mail); insumos e ficha técnica; taxa por distância/CEP; push; avaliações;
  comunicação interna e tarefas; visão de rede; mais relatórios; aviso automático de status (com NEXA).
- **P3:** AUTOPILOT Ondas 4–5; NFC-e; marketplaces; varejo e conveniência; API pública; fornecedores; personalização
  ampliada; atalhos de teclado; campanhas do CRM pelo WhatsApp oficial.

---

## 8. Dependências técnicas

| Dependência | Situação | Afeta |
|---|---|---|
| `pg_net` em produção | **não instalado** (produção tem `pg_cron` e `supabase_vault`) | NEXA (tick chamando o worker), AUTOPILOT Ondas 3+, resumo por e-mail |
| Provedor de e-mail transacional | **não existe**: todos os e-mails saem pelo Supabase Auth (`docs/EMAILS.md`) | resumo do AUTOPILOT por e-mail, avisos ao lojista |
| Credenciais da Meta (WhatsApp Cloud API) | não configuradas | NEXA Ondas 2–3, avisos automáticos, campanhas oficiais |
| Chave e modelo do provedor de IA (Gemini) para NEXA/AUTOPILOT | só a importação de cardápio usa `GEMINI_API_KEY` | NEXA, AUTOPILOT Onda 3+ |
| Gateway para pagamento do cliente | Mercado Pago existe só para assinaturas | pagamento online |
| Service worker / push | não existe | push |
| Geocodificação (CEP/distância) | não existe | taxa por distância |
| Limites de planos e recursos | motor existe (`feature_catalog`, `plan_entitlements`, `tenant_entitlements`) | todo módulo novo precisa declarar o recurso de origem |
| RLS e permissões | padrão existe (`tenant_id`, `has_permission`, perfis restritos) | toda tabela/função nova: RLS ligada, escrita só por funções no servidor, testes no `test:db` |

---

## 9. Sequência recomendada de implementação

Padrão obrigatório de cada onda: branch próprio → validação local completa (typecheck, ESLint, vitest em UTC e
São Paulo, `test:db`, build, varredura do bundle, checagem visual) → docs → push só do branch → **autorização** antes de
publicar e de fazer merge.

| Etapa | Conteúdo | Entrada | Saída |
|---|---|---|---|
| **A — Pente-fino e lançamento** | itens P0 da §7 | este roadmap aprovado | auditoria concluída, cobrança real validada, decisões P0 registradas |
| **B — NEXA go-live** (se decidido) | publicar 0048–0050, funções, credenciais, `pg_net` | etapa A; credenciais e decisões do proprietário | smoke real com número de teste da Meta; vendas abertas pelo MASTER |
| **C — AUTOPILOT 0–2** | estoque mínimo, sinais, Centro de Comando, ações com aprovação | etapa A | critérios do `AUTOPILOT_ROADMAP.md` (sem duplicados, isolamento, permissões) |
| **D — Operação e caixa** | balcão/PDV, caixa, notificações do navegador | etapa A | fluxo de pedidos intacto; E2E do balcão |
| **E — Cliente** | pagamento online, reserva online | gateway definido | conciliação no Financeiro; webhooks idempotentes; sem cobrança real em testes |
| **F — AUTOPILOT 3 + e-mail** | inteligência empresarial, camada generativa, resumo por e-mail | provedor de e-mail, cota de IA, `pg_net` | fallback silencioso provado; custo dentro do teto |
| **G — Médio prazo (P2)** | insumos, CEP, push, avaliações, tarefas, visão de rede | prioridades revistas | por item |
| **H — Expansão (P3)** | AUTOPILOT 4–5, NFC-e, marketplaces, varejo, API pública | demanda e parceiros | por item |

As etapas C, D e E podem andar em paralelo se forem branches independentes, sem migrações conflitantes.

---

## 10. Critérios de conclusão (para autorizar o pente-fino final)

- [ ] Este roadmap revisado e aprovado pelo proprietário.
- [ ] Prioridades P0–P3 confirmadas, com a lista do que entra antes do go-live.
- [ ] Decisão registrada sobre o NEXA no lançamento (Ondas 2–3 publicadas ou não).
- [ ] Decisão registrada sobre `pg_net` em produção.
- [ ] Planos e preços oficiais confirmados.
- [ ] Branches pendentes inventariados (`feat/nexa-wave-3` @ `097333d`, `docs/autopilot-spec` @ `cd86bb3`, este branch de
      docs) com destino definido (publicar, manter ou arquivar).
- [ ] Baseline de testes verde no estado a auditar: `test:db` ALL OK, vitest em UTC e São Paulo, typecheck, ESLint sem
      erros, build e bundle limpo.
- [ ] Nenhuma funcionalidade marcada como concluída só por ter interface; nenhuma integração externa considerada ativa
      sem validação real.
- [ ] morge e lojas reais intactas; nenhum dado fictício em produção.
- [ ] Autorização expressa do proprietário para iniciar o pente-fino.
