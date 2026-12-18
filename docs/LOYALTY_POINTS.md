# Programa de pontos

O Programa de pontos faz parte do CONNECT CRM. Cada pedido **entregue** rende pontos ao cliente, e a loja troca esses pontos por prêmios: um cupom de uso único (código `PTS-…`) ou um brinde entregue no balcão.

- **Planos:** só **PRO** e **MASTER**. Usa o recurso de plano `crm`, que já existia. Nenhum plano, preço, versão ou direito foi alterado.
- **Dados:** os pontos vêm só de pedidos reais com cliente cadastrado. Não há crédito retroativo nem dado fictício.
- **Começa desligado:** cada loja liga o programa quando quiser.

## Onde fica

| Lugar | Rota | O que faz |
|---|---|---|
| CONNECT CRM › Pontos | `/app/:slug/crm/pontos` | Chave para ligar e desligar, regra (pontos por R$ 1 e pedido mínimo), 4 indicadores do mês (pontos dados, pontos trocados, resgates e saldo em aberto) e a lista de prêmios (criar, editar, ativar e desativar). |
| Perfil do cliente | `/app/:slug/crm/clientes/:id` | Card "Programa de pontos": saldo, extrato, **Resgatar prêmio**, **Ajustar** e **Desfazer resgate**. |
| Configurações | `/app/:slug/configuracoes` | Card "Programa de pontos" com o estado e a regra atual, e o atalho para a tela de Pontos. No BASIC, mostra o selo "Disponível no PRO e MASTER", a chave bloqueada e o convite de upgrade. |

## Regras

- **Crédito:** quando o pedido muda para `delivered`. Vale `floor((subtotal − desconto) × pontos por R$ 1)`. A taxa de entrega não conta.
  - Só credita se o pedido tem cliente, a loja tem o recurso `crm`, o programa está ligado e o valor atinge o pedido mínimo da regra.
  - Exemplo: regra de 1,5 ponto por R$ 1 e pedido de R$ 80 → 120 pontos.
- **Sem duplicar:** cada pedido rende pontos uma única vez (índice único por pedido). Entregar de novo não credita outra vez.
- **Estorno:** se um pedido entregue deixar de ser `delivered`, os pontos dele são estornados uma única vez. Hoje `update_order_status` não permite mudar um pedido entregue, então isso só acontece por correção direta no banco.
- **Falha não trava o pedido:** se o cálculo de pontos falhar, a mudança de status do pedido segue normalmente e o banco registra um aviso.
- **Saldo:** é a soma do livro-razão. Nunca fica negativo.
- **Validade dos pontos:** os pontos não expiram nesta versão.

## Prêmios e resgate

| Tipo | O que gera |
|---|---|
| Desconto em R$ (`fixed`) | Cupom `PTS-XXXXXXXX` com o valor |
| Desconto em % (`percent`) | Cupom com a porcentagem (1 a 100) |
| Entrega grátis (`free_delivery`) | Cupom de entrega grátis |
| Brinde no balcão (`gift`) | Nenhum cupom. A equipe entrega o brinde e o resgate fica no extrato |

- **Cupom do resgate:**
  - uso único (`max_uses = 1`);
  - pedido mínimo do prêmio;
  - válido até 23:59:59 do último dia, no fuso da loja (1 a 365 dias).
- **Envio:** depois do resgate, a tela mostra o código, um botão **Copiar** e **Enviar cupom pelo WhatsApp**. O envio é atendimento ao cliente, então não exige a autorização de marketing. O texto não é guardado.
- **Exige o recurso `coupons`:** prêmios com cupom só podem ser resgatados quando a loja tem esse recurso (PRO e MASTER já têm). Brindes não precisam.
- **Desfazer resgate:** devolve os pontos e desativa o cupom. Fica bloqueado se o cupom já foi usado, e cada resgate só pode ser desfeito uma vez.
- **Ajuste manual:** de −100.000 a +100.000 pontos, com motivo obrigatório (3 a 200 caracteres). O saldo final não pode ficar negativo.
- **Linha do tempo:** cada resgate gera uma interação no perfil do cliente (`coupon` ou, no caso de brinde, `note`).

## Banco (migração 0039, aditiva)

Arquivo: `supabase/migrations/20261219010000_ordena_0039_loyalty_points.sql`.

| Objeto | Para quê |
|---|---|
| `loyalty_settings` | Uma linha por loja: `enabled` (padrão desligado), `points_per_real` (0 a 100), `min_order_value`, `enabled_at`, `updated_by` |
| `loyalty_rewards` | Prêmios: nome, descrição, custo em pontos, tipo, valor, pedido mínimo, validade, ativo, ordem |
| `loyalty_ledger` | Livro-razão: `earn`, `reverse`, `redeem`, `refund`, `adjust`, com pedido, prêmio, cupom e autor |
| Gatilho `orders_loyalty` | Crédito na entrega e estorno quando o pedido sai de `delivered` |
| `loyalty_overview` | Regra, prêmios e indicadores do mês |
| `loyalty_save_settings` / `loyalty_save_reward` | Salvar a regra e os prêmios |
| `loyalty_customer` | Saldo, extrato (até 100 lançamentos) e prêmios ativos do cliente |
| `loyalty_redeem` | Resgate: confere a permissão, trava o cliente, confere o saldo e cria o cupom e o lançamento |
| `loyalty_cancel_redemption` | Desfaz um resgate cujo cupom ainda não foi usado |
| `loyalty_adjust` | Ajuste manual com motivo |

- **RLS:** ativa nas três tabelas desde a criação. Só há leitura, com `loyalty.view`. Ninguém grava direto: toda mudança passa pelas funções.
- **Funções:** `security definer`, `search_path` vazio, sem acesso para `anon`. Cada uma confere recurso, permissão e loja (`private.require_can`).
- **Isolamento:** chaves estrangeiras compostas `(tenant_id, id)` impedem apontar cliente, pedido, prêmio ou cupom de outra loja.
- **Auditoria:** a regra e os prêmios têm o gatilho `audit_row`. O livro-razão guarda quem fez cada resgate, ajuste e estorno.
- **Concorrência:** o resgate trava a linha do cliente (`FOR UPDATE`), então dois resgates simultâneos não gastam o mesmo saldo.
- **O que não mudou:** nenhuma tabela, função, política ou gatilho existente foi alterado. Nada é apagado.

## Permissões

| Permissão | Para quê | Quem recebe |
|---|---|---|
| `loyalty.view` | Ver a tela de Pontos, saldo e extrato | Gerente |
| `loyalty.redeem` | Resgatar prêmio e desfazer resgate | Gerente |
| `loyalty.manage` | Ligar o programa, mudar a regra e os prêmios | Gerente |
| `loyalty.adjust` | Ajustar pontos manualmente | Gerente |

- **Proprietário:** tem todas.
- **Gerentes:** as quatro entraram no modelo do gerente (lojas novas) e no papel "gerente" das lojas existentes, menos a morge e as lojas de teste (`is_test`, como a `teste-basic-d2b941`).
- **Atendente:** fica sem acesso, como no resto do CRM. O plano previa dar `loyalty.view` e `loyalty.redeem` ao atendente, mas ele não tem `crm.view` e não chega ao módulo. Se a loja quiser, pode dar as permissões a um papel personalizado.
- **Downgrade:** se a loja perder o recurso `crm`, o programa para de creditar e as funções recusam. Nada é apagado, e o saldo volta a aparecer se o plano voltar.

## Arquivos

| Arquivo | Conteúdo |
|---|---|
| `supabase/migrations/20261219010000_ordena_0039_loyalty_points.sql` | Banco |
| `supabase/tests/99_loyalty_points.sql` | 80 asserções de banco |
| `src/lib/loyalty.ts` e `loyalty.test.ts` | Regras da tela: cálculo, textos, validação dos formulários, estado do resgate |
| `src/pages/app/crm/Loyalty.tsx` | Tela de Pontos e card de Configurações |
| `src/pages/app/crm/LoyaltyProfile.tsx` | Card do perfil, resgate, ajuste e desfazer |
| `src/components/ui.tsx` | Novo componente `Switch` |
| `scripts/e2e-loyalty.mjs` | E2E (só Supabase local) |

## Testes

- **Banco (`npm run test:db`):** 80 asserções novas. Cobrem:
  - crédito só na entrega, sem duplicar, e estorno;
  - pedido mínimo e cálculo;
  - permissões e isolamento entre lojas;
  - BASIC e downgrade;
  - resgate, cupom único, validade no fuso da loja, desfazer e ajuste.
- **Unitários:** `src/lib/loyalty.test.ts` (10 testes).
- **E2E (`scripts/e2e-loyalty.mjs`, 35 verificações):**
  - ligar pela chave, salvar a regra e criar prêmios pela tela;
  - pedidos reais da vitrine entregues rendendo pontos, sem duplicar;
  - resgate com cupom `PTS-` e uso no checkout uma vez só;
  - ajuste, brinde e desfazer resgate;
  - card em Configurações;
  - isolamento entre lojas, BASIC bloqueado na tela e no banco;
  - celular sem rolagem lateral e console sem erros.

## Limitações e próximos passos

- **Vitrine:** o cliente ainda não vê o saldo nem resgata sozinho. Está fora desta versão.
- **Cupom:** o código não fica preso ao cliente. Quem tiver o código pode usá-lo uma vez.
- **Sem crédito retroativo:** pedidos entregues antes de ligar o programa não rendem pontos.
- **Pontos não expiram.**
- **Estorno:** só por correção direta no banco, enquanto `delivered` for um status final.
