# Webhook do Mercado Pago — estorno/chargeback (R2) e processamento recuperável (R3)

Branch `fix/mp-webhook-r2-r3`, a partir do `main` `8fae200`. Riscos levantados na auditoria pós-publicação de
22/12/2026. **Não publicado**: a migration 0053 e a Edge Function só vão para produção com autorização específica.

## O que estava errado

| Risco | Antes |
|---|---|
| R2 | `refunded` e `charged_back` iam para `apply_checkout_failed`, que só age em cobrança **pendente**. Estorno de pagamento aprovado não mudava nada, não gerava evento, e o webhook gravava `{"status":"refunded"}` como se tivesse agido. Chargeback era tratado como estorno. |
| R3 | O evento era gravado **antes** de processar. Falha temporária no processamento respondia 200 com "erro" (o Mercado Pago não reenviava) e o reenvio caía em "duplicate". Se a função caísse entre gravar e concluir, o evento ficava sem `processed_at` para sempre. Sem alerta. |

## Como ficou

### R2 — `private.apply_checkout_reversed` (migration 0053)

Chamada pelo roteador `service_apply_checkout` para `refunded` e `charged_back`. Trava a cobrança (`for update`) e a
assinatura vigente.

| Situação | O que acontece | Resultado gravado |
|---|---|---|
| Cobrança aprovada, paga por este pagamento, assinatura vigente dela, ativa/em atraso | Cobrança → `refunded` (`raw.reversal` = `refunded` ou `charged_back`, `reversed_at`, `approved_at` preservado); assinatura → `suspended`; evento `payment_refunded` ou `payment_charged_back` (de → para) | `reversed` / `subscription: suspended` |
| Renovação antecipada (período desta cobrança ainda não começou) | Devolve só o período desta cobrança; o período anterior, já pago, continua | `reversed` / `period_reverted` |
| Assinatura já suspensa, cancelada ou expirada | Cobrança marcada; assinatura **não muda**; evento registrado com o status atual | `reversed` / `unchanged` |
| Pagamento mais novo já aprovado depois deste | Cobrança marcada; assinatura **não muda**; `payment_needs_review` | `reversed` / `unchanged` / `needs_review` |
| Estorno de **outro** pagamento da mesma cobrança (duplicado) | Nada é revogado; `payment_needs_review` | `needs_review` / `reversal_of_other_payment` |
| Cobrança nunca aprovada (pendente) | → `refunded`, nada a revogar | `reversed` / `never_granted` |
| Já revertida (repetição/fora de ordem) | Nada | `already_reversed` |
| "Aprovado" depois de reversão aplicada | Ignorado (não reativa); `payment_needs_review` | `ignored` / `approved_after_reversal` |

- A suspensão segue o padrão que o NEXA já usa para estorno. A loja volta pela tela de Assinatura (cotação
  `reactivation`, cobrança nova).
- Upgrade, conversão de teste e troca de ciclo estornados ficam com `review_suggested: true` no evento: o crédito
  do plano anterior pode merecer ajuste manual pelo MASTER.
- Estorno **parcial** (`status` continua `approved`, `status_detail` = `partially_refunded`) e disputa aberta
  (`in_mediation`) não revogam nada.
- Histórico preservado: nada é apagado; `raw` da cobrança acumula as informações.

### R3 — fila `public.payment_webhook_inbox`

```
notificação assinada ──► service_mp_inbox_receive (durável, 1 item por pagamento)
                               │  falhou? → 500, o Mercado Pago reenvia
                               ▼
                         service_mp_inbox_claim (posse com token e prazo de 120 s)
                               ▼
                 consulta o pagamento na API (estado ATUAL)
                               ▼
              service_mp_event_begin (histórico por estado; concluído = não aplica de novo)
                               ▼
                    service_apply_checkout (motor, idempotente)
                               ▼
         service_mp_inbox_finish: done (evento + item concluídos) ou retry (espera crescente)
```

- **Ordem das notificações**: cada processamento lê o estado atual na API, então um "aprovado" atrasado depois de
  um estorno não reativa nada.
- **Idempotência**: um item por pagamento; histórico único por `payment:<id>:<status>`; motor com trava e
  `already_applied` / `already_reversed`.
- **Concluído só depois do sucesso**: o evento ganha `processed_at` e o item `done` na mesma transação, ao final.
- **Falhas temporárias** (banco/PostgREST indisponível, conflito, tempo esgotado, Mercado Pago fora): item volta a
  `pending` com espera de 30 s, 2 min, 8 min, 32 min, ~2 h e depois 6 h; o webhook responde 5xx para o Mercado
  Pago reenviar também. Erro de regra (valor menor, cobrança inexistente) é definitivo: fica registrado para revisão.
- **Não fica preso**: posse vence em 120 s e outro processamento retoma (o antigo perde o direito de concluir);
  depois de 8 tentativas o item vira `failed`. Uma notificação nova reativa o item.
- **Notificação durante o processamento**: o item volta para a fila ao concluir, e é processado de novo.
- **Recuperação**:
  - a cada chamada, o webhook varre até 5 itens vencidos;
  - reprocessamento protegido: `POST /functions/v1/mercadopago-webhook` com `x-ordena-reprocess: 1` e
    `Authorization: Bearer <chave de serviço>` (só quem tem a chave do projeto; comparação em tempo constante);
  - MASTER: `admin_requeue_payment_webhook(id)` recoloca um item na fila (fica na auditoria).
- **Monitoramento**: `admin_payment_webhook_health()` (só administrador da plataforma): pendentes, vencidos, em
  processamento, presos, `failed`, idade do mais antigo, eventos abertos há mais de 10 min e a lista dos que pedem
  atenção. Sem tela nova nesta etapa.
- Produção não tem `pg_net`, então o banco não consegue chamar a função sozinho. Um agendador externo para o
  reprocessamento é decisão à parte e não foi configurado.

## Arquivos

| Arquivo | Mudança |
|---|---|
| `supabase/migrations/20270102010000_ordena_0053_mp_webhook_recovery.sql` | Nova, aditiva. Recria só `service_apply_checkout` (mesma assinatura e privilégios). |
| `supabase/functions/mercadopago-webhook/index.ts` | Fila, classificação de falhas, reprocessamento. Assinatura, LGPD e regras de ambiente iguais. |
| `scripts/billing-sim/rest.mjs` | Injeção de falhas (só teste). |
| `scripts/billing-sim/run.mjs` | Seção 10 (32 verificações novas). |
| `supabase/tests/99_mp_webhook_recovery.sql` | Novo (45 asserções). |
| `src/lib/migrations.test.ts` | Próxima migration passa a ser a 0054. |

## Testes (todos no banco local descartável, sem rede e sem segredos)

| Obrigatório | Onde | Resultado |
|---|---|---|
| 1. Pagamento aprovado | billing 10.1 | ✔ |
| 2. Estorno após aprovação | billing 10.2; SQL seção 3 | ✔ |
| 3. Chargeback após aprovação | billing 10.3; SQL seção 4 | ✔ |
| 4. Notificação duplicada | billing 10.2, 10.4 (3 reenvios e 2 simultâneas) | ✔ |
| 5. Evento fora de ordem | billing 10.5 (estorno antes da aprovação, aprovado depois do chargeback, estorno do duplicado, estorno antigo após pagamento novo) | ✔ |
| 6. Falha temporária do banco | billing 10.6 (no recebimento e no processamento) | ✔ |
| 7. Recuperação de evento pendente | billing 10.7 (espera, posse vencida, 8 tentativas → failed, reativação); SQL seção 2 | ✔ |
| 8. Reprocessamento sem duplicar efeitos | billing 10.8 (requeue de aplicado, evento reaberto, estorno reprocessado) | ✔ |

Bateria completa no branch: `test:db` ALL OK, `test:billing` 122/122, `test:invite` OK, `test:ai` OK, vitest
656/656 (UTC e São Paulo), typecheck ok, ESLint 0 erros, build ok.

## Publicação (quando autorizada) — ordem obrigatória

1. Conferir `list_migrations` (última = 0052) e fotografar hashes/advisors, como na 0052.
2. `apply_migration` com o nome `ordena_0053_mp_webhook_recovery` (sem `db push`, sem 0048–0050).
3. Conferir privilégios (service_* só `service_role`; admin_* exigem administrador), RLS da fila, advisors e logs.
4. Só então reimplantar `mercadopago-webhook` a partir do `main`, com `verify_jwt` **desligado** (como hoje).
   A função nova depende das funções da 0053; sem elas o recebimento falha (500) e o Mercado Pago reenvia.
5. Fumaça: `GET` → 405; `POST` sem assinatura → 401; reprocessamento sem chave → 401;
   `admin_payment_webhook_health()` zerado.

## Reversão

- Função: reimplantar a v21 (código de `8fae200`). Ela é compatível com a 0053 aplicada (usa o roteador novo, que
  só melhora o tratamento de estorno).
- Banco (só depois da função): `drop function public.admin_requeue_payment_webhook(text), public.admin_payment_webhook_health(),
  public.service_mp_inbox_finish(uuid,text,text,text,bigint,text), public.service_mp_event_begin(uuid,text,jsonb),
  public.service_mp_inbox_claim(text,integer,integer), public.service_mp_inbox_receive(text), private.mp_inbox_backoff(integer);`
  recriar `service_apply_checkout` com o corpo da 0011; `drop function private.apply_checkout_reversed(uuid,text,text,jsonb);`
  e, se vazia, `drop table public.payment_webhook_inbox;`. Cobranças e assinaturas já revertidas continuam como estão
  (histórico); revertê-las é decisão do MASTER.
