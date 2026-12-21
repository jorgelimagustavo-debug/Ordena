# ORDENA NEXA — Arquitetura e cobrança (Onda 0, auditoria)

Auditoria feita em 21/12/2026 sobre o `main` `d5e4eda` (46 migrações, a última é a 0046), no banco local e com consultas
**só de leitura** em produção. Nada do app, do banco ou da produção foi alterado.

> **Termo "MASTER".** No ORDENA, "MASTER" nomeia duas coisas: o **plano** `master` (R$ 249,90/mês) e o **painel da
> plataforma** (`/master`, `platform_admins`). Neste documento, "editável pelo MASTER" = **painel da plataforma**.

## 1. Como a cobrança funciona hoje

| Peça | Onde | O que faz |
|---|---|---|
| `plans` / `plan_versions` | banco | Catálogo (`basic`, `pro`, `master`), preço mensal/anual **versionado**; a versão publicada é `plans.current_version_id`. |
| `plan_entitlements` + `feature_catalog` | banco | Recursos e limites de cada versão (20 chaves: 16 recursos, 4 limites). |
| `subscriptions` | banco | **Uma assinatura vigente por loja** (`subscriptions_one_current`), com `contracted_price` congelado, ciclo, trial, carência (`grace_days = 5`) e troca agendada. |
| `tenant_entitlements` | banco | Exceções por loja (liga/desliga recurso ou limite, com início, validade e motivo). |
| `private.effective_entitlements` / `has_feature` | banco | Motor: plano válido + exceções → o que a loja pode usar. É a fonte de verdade do app e das RPCs. |
| `billing_checkouts` | banco | Cada cobrança: `kind` ∈ {new, upgrade, renewal, cycle_change, reactivation, trial_conversion}, `provider` ∈ {mercadopago, simulator, manual}, valor vindo do banco. |
| `payment_webhook_events` | banco | Registro idempotente dos webhooks (`unique (provider, event_key)`), payload minimizado (LGPD). |
| `billing-checkout` | Edge Function (JWT) | Cria a **preferência do Checkout Pro** do Mercado Pago para um checkout pendente (`X-Idempotency-Key` = id do checkout). |
| `mercadopago-webhook` | Edge Function (sem JWT) | Valida `x-signature` (HMAC-SHA256), consulta o pagamento na API, grava o evento e aplica com `service_apply_checkout`. |
| `ordena_process_subscriptions` | pg_cron, a cada 15 min | Vence trials e períodos, aplica carência e trocas agendadas. |

**Modelo atual:** pagamento **avulso por período** (Checkout Pro), renovado por novo checkout. **Não há cobrança
recorrente automática** (o ORDENA não usa a API de assinaturas/`preapproval` do Mercado Pago).

**Estado em produção (leitura de 21/12):** preços `basic 79,90/815,00`, `pro 149,90/1529,00`, `master 249,90/2549,00`;
1 checkout, **0 pagamentos do Mercado Pago aprovados e 0 eventos de webhook**. O fluxo real ponta a ponta **nunca foi
validado**: o pagamento sandbox #193044522983 foi recusado (401) por `MP_WEBHOOK_SECRET` desalinhado com a aplicação
dona do `MP_ACCESS_TOKEN` (pendência do proprietário desde 09/12). O ambiente segue em `MP_ENV=sandbox`.

## 2. O provedor aceita um add-on independente?

Sim. No Mercado Pago, cada preferência (ou assinatura `preapproval`) é **independente**: não existe vínculo de catálogo
entre cobranças. Um add-on de R$ 99,90/mês é só outra cobrança, com seu próprio `external_reference` e seu próprio
`notification_url`. **Não é preciso mexer na cobrança do plano.**

O que **não** dá para fazer sem mudar o banco atual é colocar o add-on dentro de `subscriptions`/`billing_checkouts`:
- `subscriptions` só aceita uma assinatura vigente por loja;
- `billing_checkouts.kind` e `provider` têm listas fechadas (CHECK) e `service_apply_checkout` troca o **plano** da loja.

**Conclusão:** o NEXA terá uma **assinatura paralela própria** (tabelas `nexa_*`), cobrada pelo mesmo provedor,
reaproveitando os padrões que já funcionam (valor vindo do banco, idempotência, webhook assinado, payload mínimo).

## 3. Proposta de cobrança do add-on (para aprovar na Onda 1)

1. **Preço versionado e editável pelo painel MASTER:** `nexa_addon_versions` (preço mensal, franquias, status
   draft/published), no mesmo padrão de `plan_versions`. Editar o preço cria **nova versão**; lojas já contratadas
   mantêm o `contracted_price` (regra "não altere contratos comerciais existentes sem regra autorizada").
2. **Assinatura paralela:** `nexa_subscriptions` (uma vigente por loja; status trialing/active/past_due/expired/cancelled;
   período, carência, `contracted_price`). Não toca em `subscriptions`.
3. **Cobrança:** `nexa_checkouts` + Edge Function `nexa-billing-checkout` (Checkout Pro, um pagamento por período, como o
   plano). A preferência aponta para um **webhook próprio** `nexa-billing-webhook` (`notification_url` por preferência),
   então `mercadopago-webhook` e `service_apply_checkout` ficam **intactos**. Mesmo `MP_WEBHOOK_SECRET` (o segredo é
   da aplicação, não da função) e o mesmo `payment_webhook_events` com `provider = 'mercadopago'` e
   `event_key = 'nexa:payment:<id>:<status>'`.
4. **Acesso:** `private.nexa_active(tenant)` lê `nexa_subscriptions`; **não** entra em `plan_entitlements`, para não
   alterar planos oficiais. Se preferir aparecer na tela de recursos, uma chave `nexa` em `feature_catalog` com
   concessão via `tenant_entitlements` é alternativa — mas mistura add-on com exceções manuais (não recomendado).
5. **Renovação:** mesma lógica do plano (aviso, carência, expiração) num job `nexa_process_subscriptions`.
   Recorrência automática (`preapproval`, só cartão) fica como evolução — a confirmar na documentação oficial do MP.
6. **Downgrade/cancelamento do add-on:** desliga o atendimento automático e **preserva** conversas e configurações
   (regra "não apague dados de estabelecimentos por causa de downgrade").

## 4. Franquias (proposta, valores a definir pelo proprietário)

| Item | Medida | Onde conta | Ao estourar |
|---|---|---|---|
| Conversas atendidas pela IA | por mês | `nexa_usage_months` | decisão: bloquear a IA e passar para humano, ou excedente cobrado |
| Mensagens de modelo (fora da janela de 24 h da Meta) | por mês | idem | bloquear envio ativo |
| Gasto de LLM | US$ por loja/mês | reserva/liquidação, como `private.ai_calls` | IA pausa, atendimento humano continua |

O custo da Meta (por mensagem/modelo, tabela vigente da Meta) e do LLM entra no preço do add-on; a franquia protege a
margem. Teto global da plataforma no mesmo padrão de `private.ai_settings.monthly_cap_usd`.

## 5. Onde roda cada coisa (sem segredo no frontend, sem aumentar o bundle)

| Função | Tipo | Segredos (só na Edge Function) | Proteções |
|---|---|---|---|
| `nexa-whatsapp-webhook` | sem JWT | `META_APP_SECRET`, `META_VERIFY_TOKEN` | GET de verificação; POST com `X-Hub-Signature-256` (HMAC do corpo cru); idempotência por `wamid`; responde 200 rápido e **enfileira** |
| `nexa-worker` | interna | `GEMINI_API_KEY` (ou outro LLM), token Meta (Vault) | consome a fila; rate limit por loja e por contato; orçamento reservado antes da chamada |
| `nexa-send` | interna/JWT | token Meta (Vault) | só envia dentro da janela de 24 h ou com modelo aprovado; respeita opt-out |
| `nexa-billing-checkout` / `nexa-billing-webhook` | JWT / sem JWT | `MP_ACCESS_TOKEN`, `MP_WEBHOOK_SECRET` | iguais ao billing atual |

- **Fila:** tabela `nexa_jobs` (com `unique` de idempotência e `for update skip locked`) ou a extensão **`pgmq`**
  (disponível, **não instalada**). Para o pg_cron acordar o worker é preciso **`pg_net`** (disponível, **não
  instalada**). Instalar extensões é mudança de banco → pede aprovação na Onda 1.
- **Frontend:** só telas do NEXA em pedaço carregado sob demanda (lazy), sem SDK da Meta nem de LLM no bundle; a tela
  lê tabelas por RLS e chama RPCs.
- **Logs:** nunca telefone, nome, texto da mensagem ou token (padrão já usado no webhook do MP e na migração 0020).
