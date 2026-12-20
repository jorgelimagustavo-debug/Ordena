# Arquitetura

```
Navegador (React 19 + Vite + Tailwind 4)          Vercel (SPA estática + cabeçalhos de segurança)
   │  supabase-js com chave publicável (anon)
   ▼
Supabase
 ├─ Auth ............ contas (proprietário, funcionários, admins da plataforma)
 ├─ PostgREST ....... tabelas com RLS + RPCs (funções SQL) — toda regra de negócio
 ├─ Realtime ........ orders, order_status_history, deliveries
 ├─ Storage ......... bucket tenant-public (imagens; pasta = id do estabelecimento)
 ├─ Edge Functions .. billing-checkout, mercadopago-webhook, staff-invite, admin-test-users
 └─ pg_cron ......... process_subscriptions a cada 15 min (renovação, inadimplência, suspensão)
                                   │
                                   ▼
                             Mercado Pago (sandbox → produção)
```

## Camadas
- **`public`**: tabelas expostas pela API, todas com RLS. Escritas sensíveis (assinatura, cobrança, exceções,
  membros, pedidos) não têm política de escrita: passam apenas por RPCs `security definer` que validam tudo.
- **`private`**: funções auxiliares do motor (`effective_entitlements`, `has_feature`, `has_permission_for`, `can_perm`,
  `consume_limit`, ciclo de vida da assinatura). Não é exposto pela API. Todas com `search_path=''`.
- **Edge Functions**: única parte que usa a chave de serviço; sempre validam o chamador antes.

## Perfis
| Perfil | Onde está | O que acessa |
|---|---|---|
| Platform Owner / Admin | `platform_admins` | Painel `/master`. Não lê pedidos nem clientes de estabelecimentos reais (LGPD). Migrar assinaturas e aprovar pagamento manual: só Owner. |
| Proprietário | `tenant_users.is_owner` | Tudo o que o plano libera no seu estabelecimento |
| Gerente, Atendente, Garçom, Cozinha, Entregador | `tenant_users` + `roles` | Permissões do papel ∩ recursos do plano (Garçom, 0042: só comandas e mesas) |

## Rotas do frontend
- Públicas: `/`, `/entrar`, `/cadastro`, `/redefinir-senha`, `/:slug` (loja), `/pedido/:token` (acompanhamento).
- Estabelecimento: `/app/:slug/...` (pedidos, cozinha, entregas, minhas-entregas, cardápio, combos, promoções,
  cupons, estoque, clientes, crm, financeiro, relatórios, análises, equipe, configurações, assinatura).
- Plataforma: `/master` (estabelecimentos, planos, simulador, auditoria, configurações).

## Decisões
- **Sem backend próprio**: regras no Postgres reduzem a superfície e garantem a mesma checagem para qualquer cliente.
- **Erros padronizados**: limite → SQLSTATE `P0402`, recurso fora do plano → `P0403` (detalhe JSON com plano sugerido),
  permissão → `42501`. O frontend abre o aviso de upgrade a partir desses códigos.
- **Preço sempre recalculado no servidor** (`price_order`); o carrinho do navegador é só uma sugestão.

## Despacho em Lote (saídas)
Detalhes e plano em [`DESPACHO_EM_LOTE.md`](DESPACHO_EM_LOTE.md).
- **Um só sistema de entregas:** a saída (`delivery_runs`) agrupa linhas de `deliveries`; não há tabela paralela de "pedidos do lote". Montar, ordenar e confirmar reaproveitam `assign_delivery` e `courier_update_delivery`, então status do pedido, histórico e acompanhamento seguem as mesmas regras do despacho individual.
- **Telas:** Central de Despacho (`pages/app/Dispatch.tsx`, rota `despacho`: filtros, sugestões por bairro/região, revisão, montar, ordenar, trocar entregador, despachar pela loja, imprimir folha com LOTE, avisar, resolver pendências, concluídas do dia), Entregas (atribuição individual, entregadores e um resumo com acesso à Central; leitura comum em `components/DeliveryRuns.tsx`), capacidade em Configurações e Minhas entregas (`CourierPanel`: conferir por código/QR, confirmar a saída, paradas na ordem da loja). Tempo real em `deliveries` e `delivery_runs`.
- **Código do talão:** número do pedido + dígito Luhn, calculado igual no banco (`private.dispatch_code`) e no app (`src/lib/dispatchCode.ts`). QR gerado pelo próprio app (`src/lib/qr.ts`, sem dependência), levando só `/app/<loja>/minhas-entregas?conferir=<código>`.
- **Sem GPS:** a ordem das paradas é a da loja; navegação por link do app de mapas a partir do endereço digitado.
- **Planejado (etapas 3–7):** Central de Despacho como página própria, eventos do lote, ocorrências por parada, histórico; nenhuma dependência nova sem aprovação.

## ORDENA Comandas
Detalhes em [`COMANDAS.md`](COMANDAS.md).
- **Sem sistema paralelo:** comanda numerada e mesa são linhas de `dining_tables` (`kind`), cada abertura é uma `table_sessions` e cada rodada é um pedido normal (`orders.table_session_id`), com preço do servidor, cozinha, impressão, estoque e financeiro de sempre.
- **Tela:** `pages/app/Tables.tsx` (rota `mesas`, menu "Comandas e mesas") com abas Visão geral, Comandas, Mesas, Reservas e Histórico; regras puras em `src/lib/tables.ts` (situação da comanda e da mesa, busca, números, linha do tempo). Tempo real em `table_sessions`, `dining_tables` e `order_status_history`, mais recarga a cada 20 s.
- **Linha do tempo por gatilho:** os eventos nascem no banco, então também registram o que foi feito pelas funções antigas (`open_table`, `transfer_table`, `close_table`).
- **Conta e pagamento (0044):** `pages/app/TableBill.tsx` (diálogo "Fechar conta", desconto, taxa, estorno, fechar com saldo, configuração da taxa e impressão) com as regras puras e os modelos térmicos em `src/lib/tableBill.ts`. O servidor (`table_bill`) calcula consumo, desconto, taxa, total, pago e saldo; a tela só sugere a divisão. A impressão usa o mesmo `printHtml` do resto do painel (`kind: 'bill'`). O Financeiro recebe uma receita por pagamento; o gatilho de receita por pedido é desviado só dentro do fechamento da conta.
- **Transferências e correções (0045):** `pages/app/TableTransfer.tsx` ("Trocar de mesa" para mesa ou número de comanda, "Mover itens" e "Corrigir itens" no menu "Mais ações" da comanda, só para `tables.manage`) com as regras puras em `src/lib/tableTransfer.ts` (destinos, itens movíveis/corrigíveis, prévia da guarda de saldo e textos da linha do tempo, ligados ao `eventText`). Os itens vêm do mesmo `table_bill` da fase 2. O servidor (`transfer_session`, `move_table_items`, `correct_table_item`) valida tudo, trava as linhas e grava a linha do tempo; nada passa pelo Financeiro.
- **Cozinha e impressão (0046):** `pages/app/KitchenPrint.tsx` (`useKitchenPrinter`, `KitchenPrintBar` "Imprimir itens novos", `useRoundStates`, preferência do aparelho "Imprimir para a cozinha ao enviar") ligada à comanda em `Tables.tsx` (situação de impressão/entrega em cada rodada, "Entregue ao cliente", "Reimprimir") e ao "Lançar itens". O ticket é montado por `src/lib/kitchenTicket.ts` (puro, 80/58 mm, reaproveita `BASE_CSS`/`paperCss` de `ticket.ts`) e impresso pelo mesmo iframe oculto de `printing.ts` (`kind: 'kitchen'`). O servidor (`kitchen_print_rounds`) decide o que é novo e registra a impressão; `round_service_state` alimenta a tela; a entrega reaproveita `serve_table_round` e entra na linha do tempo por gatilho.
- **Reservas (0043):** aba em `pages/app/Reservations.tsx` (agenda do dia, formulário "Nova reserva", Sentar e configuração), com as regras puras em `src/lib/reservations.ts`. Os horários e as mesas livres são calculados no servidor, no fuso da loja (`reservation_slots`). A trava de conflito é um gatilho com *advisory lock*. Sentar reaproveita `private.open_session`, o mesmo caminho da abertura de mesa. O quadro mostra o aviso "Reserva HH:MM" nas mesas com reserva nas próximas 2 h.

## CONNECT CRM
Detalhes em [`CONNECT_CRM.md`](CONNECT_CRM.md).
- **Rota e navegação:** `pages/app/crm/` é uma rota com subrotas (`crm/*`) e uma só leitura de dados, `CrmProvider` com a RPC `crm_dataset`, compartilhada pelas 9 seções.
- **Bloqueio:** `FeatureGate feature="crm"` mais `crm.view` e `customers.view`. No banco, cada função checa de novo recurso, permissão e loja.
- **Onde roda cada regra:**
  - classificação (segmentos, VIP, aniversários) no navegador, em `src/lib/crm.ts` (pura e testada), com os critérios da loja (`crm_settings`);
  - agregados por período no SQL (`crm_period`), para não trazer pedidos ao navegador.
- **Integrações sem duplicar regra:**
  - clientes nascem do `place_order`, como antes;
  - cupons usam a tabela e a validação existentes;
  - a exclusão usa `erase_customer`;
  - WhatsApp só por `wa.me`, com registro do contato.
- **Peso:** um pedaço próprio carregado sob demanda (~83 KB, ~24 KB gzip); a página antiga `pages/app/Crm.tsx` foi removida.
