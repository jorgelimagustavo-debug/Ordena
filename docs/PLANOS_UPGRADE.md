# Planos, upgrades e descontos — mapa atual e proposta (09/12/2026)

Modelo comercial: **assinatura fixa, sem comissão sobre pedidos** (não há nenhuma regra de comissão/taxa por pedido no
código ou no banco). A operação é autônoma: liberação só por pagamento aprovado pelo webhook validado (ou ação
administrativa registrada). Nada aqui altera a loja `morge` nem os planos oficiais.

## 1. Mapa do que existe hoje

### 1.1 Planos publicados (versão 2, vigente desde 06/12)

| Plano | Mensal | Anual (preço gravado) | Mensal × 12 | Desconto anual efetivo | Promo | Teste |
|---|---|---|---|---|---|---|
| BASIC | R$ 79,90 | R$ 815,00 | R$ 958,80 | R$ 143,80 (15,0%) | 0% | 3 dias |
| PRO | R$ 149,90 | R$ 1.529,00 | R$ 1.798,80 | R$ 269,80 (15,0%) | 0% | 3 dias |
| MASTER | R$ 249,90 | R$ 2.549,00 | R$ 2.998,80 | R$ 449,80 (15,0%) | 0% | 3 dias |

Recursos por plano (versão vigente):

| Recurso | BASIC | PRO | MASTER |
|---|---|---|---|
| Cardápio, pedidos, WhatsApp, clientes, entregas, financeiro, equipe | ✓ | ✓ | ✓ |
| CRM, cupons, promoções, combos, relatórios avançados, permissões personalizadas | — | ✓ | ✓ |
| Estoque, análises avançadas | — | — | ✓ |
| Produtos / categorias / funcionários / entregadores | 80 / 15 / 2 / 2 | 300 / 50 / 10 / 10 | ilimitado |

### 1.2 Cálculo de preço e descontos (`private.version_price`, migration 0008)

```
anual  = coalesce(price_yearly, price_monthly × 12 × (1 − yearly_discount_pct/100))
mensal = price_monthly
final  = (anual | mensal) × (1 − promo_discount_pct/100)
```

- `yearly_discount_pct` só entra no cálculo quando `price_yearly` é nulo. Hoje `price_yearly` está gravado e
  **coincide** com os 15%. O percentual serve só como rótulo.
- `promo_discount_pct` (hoje 0 em todas as versões) é aplicado **por cima** do anual.
- O preço é **congelado na assinatura** (`contracted_price` + `plan_version_id`). Uma versão nova não altera
  contratos existentes (teste "Versionamento" no `test:db`).
- Não existe cupom de desconto para a assinatura. A tabela `coupons` é dos cupons da **vitrine** da loja.

### 1.3 Elegibilidade e tipo da mudança (`private.plan_change_quote`)

| Estado atual | Tipo | Cobra agora | Quando vale |
|---|---|---|---|
| sem assinatura / `incomplete` | `new` | preço cheio | após pagamento |
| `trialing` | `trial_change` | **R$ 0** | imediato (só troca o plano do teste) |
| `expired` / `suspended` / `cancelled` | `reactivation` | preço cheio | após pagamento; novo período começa na aprovação |
| `past_due` (mesmo plano e ciclo) | `renewal` | preço **contratado** | após pagamento |
| `past_due` (outro plano/ciclo) | `renewal` | preço atual da versão nova | após pagamento |
| `active`, mesmo plano e ciclo | `same` | — (bloqueado) | — |
| `active`, mensal-equivalente maior | `upgrade` | preço novo − crédito proporcional | após pagamento; período reinicia |
| `active`, mesmo plano e outro ciclo | `cycle_change` | R$ 0 | fim do período pago |
| `active`, mensal-equivalente menor/igual | `downgrade` | R$ 0 | fim do período pago |

- Crédito do upgrade: `contracted_price × (segundos restantes / segundos do período)`, com 2 casas decimais.
- Quem pode contratar: permissão `subscription.manage` (dono e papéis com ela). Atendente não pode.
- Planos contratáveis: `is_active` e (`is_public` ou loja de teste).
- Crédito que cobre o valor todo → aprovação automática "fully_credited", sem cobrança.
- Pedido novo cancela o pedido pendente anterior. Pedido pendente expira em 3 dias. Pagamento atrasado ou repetido
  é tratado pela migration 0019 (ativa ou manda para revisão, sem cobrar duas vezes).

### 1.4 Ciclo de vida (`private.process_subscriptions`, a cada 15 min)

`trialing` → (fim do teste) `expired` · `active` → (fim do período) `past_due` com tolerância de 5 dias →
`suspended` · `active` + cancelamento agendado → `cancelled`. **Nenhum dado é apagado** em downgrade, suspensão ou
cancelamento.

### 1.5 Bloqueio e liberação por estado

Regra base: `effective_entitlements` só concede recursos se a loja está `active` **e** a assinatura é válida:

- `trialing` dentro do prazo;
- `active` com período vigente ou dentro de `grace_until`;
- `past_due` dentro de `grace_until`.

Exceções administrativas (`tenant_entitlements`) sobrepõem o plano por recurso.

| Estado | CRM | Cupons (painel) | Cupom no pedido da vitrine | Produtos: ver | Produtos: criar/editar | Vitrine |
|---|---|---|---|---|---|---|
| Teste válido / ativo / em tolerância — BASIC | bloqueado (P0403 / RLS) | bloqueado (RLS 42501) | recusado (P0403) | ✓ | ✓ até 80 (P0402) | ✓ |
| Idem — PRO | ✓ | ✓ | ✓ | ✓ | ✓ até 300 | ✓ |
| Idem — MASTER | ✓ | ✓ | ✓ | ✓ | ilimitado | ✓ |
| `expired`, `suspended`, `cancelled`, tolerância vencida, loja suspensa | bloqueado | bloqueado | — (vitrine fora) | ✓ no banco (RLS só exige `products.view`), mas a tela Cardápio fica trancada (`FeatureGate product_management`) | bloqueado (42501) | **fora do ar** (`digital_menu`) |
| Downgrade PRO→BASIC já efetivado | bloqueado; interações preservadas, mas **invisíveis** | cupons preservados, mas **invisíveis** (`coupons_select` exige o recurso) | recusado | ✓ | itens acima de 80 preservados; novos bloqueados | ✓ |

Camadas:

1. **Banco**: RLS com `can_perm` = recurso do plano + permissão do papel, mais `require_feature` e `consume_limit`
   nas RPCs e triggers. É onde a regra vale de fato.
2. **Frontend**: `FeatureGate`/`LockedFeature` e o modal de limite (`ActionProvider`) só exibem a regra.

### 1.6 Problemas encontrados no mapeamento

1. **Não dá para assinar durante o teste.** No `trialing`, escolher um plano só troca o plano do teste
   (`trial_change`, R$ 0). `request_renewal` exige `active`/`past_due`. A tela diz "Contrate antes do fim para não
   perder o acesso", mas não há como pagar antes de expirar: a loja **vai expirar e ficar com a vitrine fora do ar**
   até pagar a reativação. Afeta a `morge` (teste até 17/12).
2. **Crédito excedente é perdido.** Exemplo: PRO anual (R$ 1.529) recém-pago → MASTER mensal (R$ 249,90). O crédito
   (~R$ 1.500) passa do preço novo. O valor fica em `greatest(0, …)` = R$ 0, a troca é aprovada sozinha e o lojista
   perde ~R$ 1.250 de crédito.
3. **A tela não mostra original → desconto → final.** A cotação devolve só `price`, `credit` e `amount`. O modal
   mostra "Preço do plano" já com desconto e não mostra a economia do anual nem a promoção. Downgrade e troca de
   ciclo não mostram valor nem a próxima cobrança.
4. **O valor exibido pode diferir do cobrado.** `quote_plan_change` e `request_plan_change` recalculam o crédito em
   momentos diferentes. O crédito diminui com o tempo, então a cobrança criada pode sair alguns centavos acima do
   valor confirmado.
5. **Frontend e banco calculam o anual de formas diferentes.** `yearlyPrice()` (src/lib/plans.ts) ignora
   `promo_discount_pct` e `version_price` aplica. Hoje não aparece (promo = 0), mas aparece assim que uma promoção
   for publicada.
6. `quote_plan_change` não confere `is_public` (o `request_plan_change` confere). Diferença pequena.
7. Depois de downgrade ou expiração, cupons e interações de CRM ficam invisíveis (preservados no banco). Falta um
   aviso "N cupons e N registros de CRM guardados — reative o PRO para voltar a usar".

## 2. Proposta: tela e fluxo de upgrade/reativação

### 2.1 Página "Plano e assinatura" (`/app/:slug/assinatura`)

1. **Faixa de estado**, uma por situação, sempre com uma única ação principal:
   - Teste: "Faltam N dias" + **Assinar agora** (ver 2.3).
   - Ativo: "Pago até dd/mm" + próxima cobrança (valor e data).
   - Em atraso: "Acesso até dd/mm" + **Pagar R$ X**.
   - Expirado/suspenso/cancelado: "Vitrine fora do ar. Seus dados estão guardados" + **Reativar**. Mostra o que
     está guardado (nº de produtos, cupons, clientes).
   - Pagamento pendente: "Aguardando confirmação do Mercado Pago" + **Ir para pagamento** / **Trocar de plano**.
2. **Comparativo de planos** com seletor Mensal/Anual. Em cada cartão:
   - preço final;
   - no anual, o preço cheio riscado, o selo "economize R$ X (15%)" e o equivalente por mês;
   - "você ganha" / "você perde" em relação ao plano atual;
   - limites × uso atual, com alerta quando o uso passa o limite novo;
   - "Sem comissão sobre pedidos".
3. **Etapa de revisão** (modal ou rota `/assinatura/revisar?plano=pro&ciclo=yearly`), antes de qualquer cobrança:

   ```
   PRO — anual                          de BASIC mensal
   Valor original (12 × R$ 149,90)            R$ 1.798,80
   Desconto anual (15%)                     − R$   269,80
   Desconto promocional (0%)                − R$     0,00   (linha só aparece se > 0)
   Crédito do período não usado             − R$    41,20
   ────────────────────────────────────────────────────
   Total a pagar agora                        R$ 1.487,80
   Vale a partir de: confirmação do pagamento
   Próxima cobrança: R$ 1.529,00 em 09/12/2027
   Liberado após o pagamento: CRM, cupons, promoções, 300 produtos
   ```

   Para downgrade ou troca de ciclo: "R$ 0 agora · vale em dd/mm · próxima cobrança R$ X". Inclui a lista do que
   fica bloqueado (sem apagar nada).
   Botões: **Confirmar e pagar** (vai ao Mercado Pago) e **Voltar**.
4. **Retorno do pagamento** (`?retorno=mp`): estado "Confirmando pagamento…" que atualiza sozinho (realtime ou
   consulta a cada 5 s por até 2 min) e vira "PRO ativo — CRM e cupons liberados". Se não confirmar a tempo:
   "Ainda não confirmado; avisaremos aqui".
5. **Entrada contextual**: o botão do `LockedFeature` e o modal de limite levam a
   `/assinatura/revisar?plano=<sugerido>&origem=crm`, com o plano sugerido (`suggested_plan`) já escolhido.

### 2.2 Mudanças no servidor (todas aditivas e versionadas, sem mexer nos planos oficiais)

- `private.price_breakdown(version, cycle)`: devolve `list_price`, `yearly_discount`, `promo_discount` e `final`.
  `final` = `version_price` atual, então nenhum contrato muda.
- `plan_change_quote` passa a devolver também `breakdown`, `effective_at` (sempre), `next_charge` (valor e data) e
  `features_gained`/`features_lost`.
- **Trava do valor confirmado**: `request_plan_change(..., p_expected_amount)`. Se o valor recalculado passar do
  confirmado + R$ 0,05, devolve um erro `quote_changed` com a cotação nova e não cria a cobrança.
- `quote_plan_change` passa a conferir `is_public` (igual ao `request_plan_change`).
- `yearlyPrice()` no frontend sai de cena: a tela usa só o `breakdown` do servidor.

### 2.3 Decisões comerciais (decididas em 09/12/2026 — opção (a) nas duas)

- **Assinar durante o teste**: o período pago começa no fim do teste, preservando os dias grátis. ✅ decidido
- **Crédito maior que o preço novo**: o excedente vira dias extras no plano novo. ✅ decidido

### 2.4 Implementado (09/12/2026)

**Servidor — migration 0021 (`20261209014618_ordena_0021_plans_upgrade.sql`), aplicada em produção:**
- novo tipo de cobrança `trial_conversion`: em teste, "Assinar agora" cobra o preço do plano e o período pago
  começa em `trial_ends_at` (se o pagamento chegar com o teste já vencido, começa no pagamento). Evento
  `subscribed_during_trial` no histórico;
- `billing_checkouts.bonus_days` (0–3660): sobra de crédito ÷ (preço novo ÷ dias do ciclo), arredondado para baixo;
  o fim do período = início + ciclo + bônus. Se o total a pagar for R$ 0,00, aplica sem passar pelo Mercado Pago
  (provedor `manual`, registrado);
- `private.price_breakdown`: preço de tabela, desconto anual, promoção, preço final e equivalente mensal;
- `private.plan_diff`: recursos ganhos/perdidos e limites (de → para, com o uso atual);
- trava do valor: `request_plan_change(..., p_subscribe, p_expected_amount)` recusa com `quote_changed` (P0409) e
  devolve a cotação nova se o valor recalculado passar do confirmado em mais de R$ 0,05; o Mercado Pago recebe
  exatamente o valor confirmado;
- `quote_plan_change` confere `is_public`/`is_test` e o ciclo. `apply_checkout_approved` e `plan_change_quote`
  continuam sem acesso para `authenticated`; `anon` não executa nenhuma das RPCs novas.
- Verificação pós-aplicação: hashes dos planos/versões/preços idênticos aos de antes; assinatura, loja e contagens
  da `morge` idênticas; cotação somente leitura da `morge`: `trial_conversion` R$ 149,90, vigência 17/12/2026,
  próxima cobrança 17/01/2027.

**Tela `/app/:slug/assinatura` (reescrita):** faixa de estado (teste com dias restantes e "Assinar agora",
pagamento pendente, bloqueado com "Reativar", ativo com próxima renovação); cards com preço de tabela riscado,
economia, equivalente mensal e selo de promoção; modal de revisão com original → descontos → crédito → total, data
de vigência, próxima cobrança, recursos ganhos/perdidos, aviso de limite excedido e botão "Confirmar e pagar R$ X";
retorno do pagamento consulta a cada 5 s (até 2 min). Telas bloqueadas levam a `?recurso=` e abrem a revisão do
plano mais barato que libera aquele recurso. `src/lib/pricing.ts` replica o cálculo do banco (com promoção).

**Testes:** `supabase/tests/30_plans_pricing.sql` (161 asserções; aborta se não estiver no banco `ordena_test`,
se existir a `morge` ou qualquer e-mail fora de `@t.local`), seção 9 do `billing-sim` (90/90, com a mesma trava),
`src/lib/pricing.test.ts` (11) e trava `qa-`/`teste-` + id da `morge` bloqueado nos scripts E2E remotos.

## 3. Testes: cobertura atual e expansão

### 3.1 O que já cobre essas regras

- `npm run test:db` (`supabase/tests/10_security_and_engine.sql`, Postgres local com todas as migrations):
  - limite de 80 produtos e contador de uso;
  - cupom, promoção, CRM e papel personalizado bloqueados no BASIC e liberados no PRO;
  - troca no teste sem cobrança;
  - teste expirado bloqueia cardápio e criação de produto;
  - cobrança pendente não libera nada;
  - upgrade com crédito proporcional (só `credit > 0`);
  - recusado continua BASIC;
  - downgrade agendado mantendo os recursos até o fim do período;
  - `past_due` → `suspended`, com dados preservados e vitrine fora;
  - reativação acima do limite (preserva os dados, bloqueia novos);
  - versionamento de preço;
  - exceções administrativas.
- `npm run test:billing` (84 checagens, código real das Edge Functions com o Mercado Pago simulado):
  - cotação PRO mensal e anual = preço do banco;
  - lojista não cria cobrança nem aprova pagamento;
  - preço enviado ao Mercado Pago vem do banco;
  - recursos do PRO liberados só após webhook válido;
  - upgrade PRO→MASTER com crédito calculado no servidor;
  - pagamentos atrasados, repetidos e substituídos;
  - ausência de dados pessoais.
- `npm test` (vitest): só `format`, `authFlow` e `whatsapp`. **Nada de planos.**

### 3.2 Onde expandir (tudo local ou em loja `qa-*`/`is_test`, nunca na `morge`)

1. **Novo `supabase/tests/30_plans_pricing.sql`** (banco local descartável; as versões com promoção são criadas só
   ali):
   - decomposição de preço de cada plano e ciclo, conferindo os 15% e a promoção aplicada por cima do anual;
   - matriz de cotação (estado × plano × ciclo → tipo e valor): sem assinatura, teste, ativo mensal/anual de cada
     plano, `past_due` igual/diferente, `expired`, `suspended`, `cancelled`;
   - crédito com valor exato em data controlada, no início e no fim do período, e com `current_period_end` nulo;
   - crédito maior que o preço (hoje documenta a perda; depois, a regra escolhida);
   - divergência entre cotação e pedido (`quote_changed`);
   - plano não público ou inativo.
2. **Matriz de bloqueio por estado** no mesmo arquivo, para cada estado do item 1.5:
   - `has_feature` de `crm`, `coupons`, `product_management` e `digital_menu`;
   - RLS de leitura e escrita em `coupons`, `customer_interactions` e `products`;
   - `place_order` com cupom;
   - `get_storefront`;
   - downgrade PRO→BASIC com cupons e CRM preservados (contagem no banco) mas invisíveis ao lojista;
   - edição de produto existente acima do limite.
3. **`test:billing`**:
   - valor da preferência do Mercado Pago = valor confirmado na revisão;
   - upgrade anual→mensal com crédito excedente;
   - assinatura durante o teste (após a decisão 2.3);
   - mudança de ciclo com renovação no preço novo.
4. **Vitest**: um `src/lib/pricing.ts` com a formatação do `breakdown` (linhas, arredondamento, selo de economia,
   equivalente mensal) e testes. A lógica de valor continua no servidor.
5. **E2E remoto** (`test:e2e`): fluxo LockedFeature → revisão → simulador → CRM liberado, só em loja `is_test`
   criada pelo script.
   - Adicionar trava explícita: abortar se o slug não começar com `qa-` ou se o id for o da `morge`.
