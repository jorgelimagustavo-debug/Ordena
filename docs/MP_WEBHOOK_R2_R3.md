# Webhook do Mercado Pago — estorno/chargeback (R2) e processamento recuperável (R3)

Branch `fix/mp-webhook-r2-r3`, a partir do `main` `8fae200`. Riscos levantados na auditoria pós-publicação de
22/12/2026. **Publicado em 22/12/2026** a partir do `main` `af227bf`: migration 0053 aplicada como versão
`20261222191144` e `mercadopago-webhook` v22 (ver "Publicação em produção" abaixo).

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
| Assinou durante o teste grátis (`trial_conversion`, período pago começa no fim do teste) | Volta a ser **teste** até o fim original (os dias grátis não eram pagos); não suspende. O teste fica no plano comprado, o que equivale a uma troca de plano grátis durante o teste (`trial_change`, valor 0) | `reversed` / `trial_restored` |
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
- **Falhas temporárias** (banco/PostgREST indisponível, conflito, tempo esgotado, Mercado Pago fora ou travado,
  consulta da conta `/users/me` falhando) e **erros de configuração** (função/tabela ausente `PGRST2xx`/`42883`/
  `42P01`, permissão `42501`): item volta a `pending` com espera de 30 s, 2 min, 8 min, 32 min, ~2 h e depois 6 h;
  o webhook responde 5xx para o Mercado Pago reenviar também. Erro de regra (valor menor, cobrança inexistente) é
  definitivo: fica registrado para revisão.
- **Tempo de resposta**: cada chamada ao Mercado Pago tem limite de 10 s (`MP_WEBHOOK_TIMEOUT_MS`, opcional). O
  webhook responde logo depois de processar o próprio aviso; a varredura de itens atrasados roda **depois** da
  resposta (`EdgeRuntime.waitUntil`), com prazo de 60 s.
- **Não fica preso**: posse vence em 120 s e outro processamento retoma (o antigo perde o direito de concluir);
  depois de 8 tentativas o item vira `failed`. Uma notificação nova reativa o item.
- **Notificação durante o processamento**: o item volta para a fila ao concluir, e é processado de novo.
- **Retomada**: evento retomado depois de falha ou interrupção grava `retomado (tentativa N): <resultado>`.
- **Recuperação**:
  - depois de cada resposta, o webhook varre até 5 itens vencidos (um por vez);
  - reprocessamento protegido: `POST /functions/v1/mercadopago-webhook` com `x-ordena-reprocess: 1` e
    `Authorization: Bearer <token>`, onde o token é o `MP_REPROCESS_TOKEN` (segredo próprio, ≥ 32 caracteres, só
    dispara o reprocessamento) ou a chave de serviço; comparação em tempo constante; prazo de 25 s por chamada;
  - MASTER: `admin_requeue_payment_webhook(id)` recoloca um item na fila e, se o último evento terminou em
    `erro:` (regra), reabre esse evento para ser aplicado de novo depois de corrigida a causa (fica na auditoria).
- **Monitoramento**: `admin_payment_webhook_health()` (só administrador da plataforma): pendentes, vencidos, em
  processamento, presos, `failed`, idade do mais antigo, eventos abertos há mais de 10 min, lista dos que pedem
  atenção, **casos em revisão** (`payment_needs_review` dos últimos 30 dias, só ids e motivo) e estornos com
  revisão sugerida. Sem tela nova nesta etapa.
- **Privilégios**: a sequência da fila não dá `USAGE`/`UPDATE` a `anon`/`authenticated`; a política da fila usa
  `(select private.is_platform_admin())`.

## Agendamento do reprocessamento (sem `pg_net`)

| Opção | Avaliação |
|---|---|
| `pg_cron` + `pg_net` | Melhor tecnicamente, mas `pg_net` está proibido pelas regras do projeto (o Supabase Cron com HTTP também usa `pg_net`). Só com exceção explícita. |
| **Vercel Cron** → rota `/api/mp-reprocess` do próprio projeto | **Recomendada** se o plano do time for Pro (a cada 10 min). O `MP_REPROCESS_TOKEN` fica só nas variáveis de servidor da Vercel e nos segredos da função; a rota exige o `CRON_SECRET`. No plano Hobby a Vercel Cron roda uma vez por dia. |
| GitHub Actions agendado | Atrasos de 15–60 min, desliga após 60 dias sem atividade e exige guardar o token no GitHub. Não recomendado. |
| Reenvios do Mercado Pago + varredura a cada aviso (o que já existe) | Suficiente enquanto as vendas estão fechadas; não garante retomada sem novos avisos. |

Nada disso foi configurado nesta etapa. Decisão antes de abrir vendas.

## Arquivos

| Arquivo | Mudança |
|---|---|
| `supabase/migrations/20270102010000_ordena_0053_mp_webhook_recovery.sql` | Nova, aditiva. Recria só `service_apply_checkout` (mesma assinatura e privilégios). |
| `supabase/functions/mercadopago-webhook/index.ts` | Fila, classificação de falhas, reprocessamento. Assinatura, LGPD e regras de ambiente iguais. |
| `scripts/billing-sim/rest.mjs` | Injeção de falhas (só teste), inclusive erros específicos (`PGRST202`, `42501`). |
| `scripts/billing-sim/run.mjs` | Seção 10 (55 verificações novas, sendo 23 das correções P1–P8); Mercado Pago simulado travado e `/users/me` fora do ar; `EdgeRuntime.waitUntil` simulado. |
| `supabase/tests/99_mp_webhook_recovery.sql` | Novo (56 asserções). |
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

Correções da revisão pré-merge (billing 10.9 e SQL seção 5):

| # | Correção | Teste |
|---|---|---|
| P1 | Tempo limite no Mercado Pago; varredura depois da resposta | resposta antes da varredura; MP travado → 502 em < 3 s e retomada |
| P2 | Erro de configuração é nova tentativa | `PGRST202` e `42501` → 503, evento aberto, aplicado após corrigir |
| P3 | `/users/me` fora do ar é nova tentativa | 502 (não "env mismatch"), ativa na tentativa seguinte |
| P4 | Recolocar reabre evento terminado em erro | valor corrigido → aplicado; evento com sucesso não é reaberto; auditoria |
| P5 | Casos em revisão no painel | lista com os 3 motivos, sem dados pessoais |
| P6 | Assinatura no teste estornada volta a ser teste | `trial_restored`, fim do teste preservado, acesso mantido |
| P7 | Token próprio do reprocessamento | token aceito, chave de serviço aceita, token errado ou curto → 401 |
| P8 | Rótulo de evento retomado | `retomado (tentativa 2): …` |
| P9 | Sequência e política | sem `USAGE`/`UPDATE` para anon/authenticated; `(select …)` na política |

Bateria completa no branch: `test:db` ALL OK, `test:billing` 145/145, `test:invite` OK, `test:ai` OK, vitest
656/656 (UTC e São Paulo), typecheck ok, ESLint 0 erros, build ok. Não foi possível rodar `deno check` neste
ambiente; o código da função é executado pelo simulador (Node com shim de Deno).

## Publicação — ordem obrigatória (seguida em 22/12/2026)

1. Conferir `list_migrations` (última = 0052) e fotografar hashes/advisors, como na 0052.
2. `apply_migration` com o nome `ordena_0053_mp_webhook_recovery` (sem `db push`, sem 0048–0050).
3. Conferir privilégios (service_* só `service_role`; admin_* exigem administrador), RLS da fila, advisors e logs.
4. Só então reimplantar `mercadopago-webhook` a partir do `main`, com `verify_jwt` **desligado** (como hoje),
   levando `index.ts`, `_shared/http.ts`, `_shared/origins.ts` e `_shared/mercadopago.ts`.
   A função nova depende das funções da 0053; sem elas o recebimento falha (500) e o Mercado Pago reenvia.
5. Fumaça: `GET` → 405; `POST` sem assinatura → 401; reprocessamento sem token → 401;
   `admin_payment_webhook_health()` zerado; logs sem erros.
6. `MP_REPROCESS_TOKEN` e agendador: só quando autorizados (o painel do Supabase pede o valor; nunca no GitHub).

## Publicação em produção — 22/12/2026

| Etapa | Resultado |
|---|---|
| Linha de base (19:09 UTC) | última migration `20261222170507` (0052), 49 migrations; hashes de funções, tabelas, políticas, cron, triggers e planos registrados |
| Migration | `ordena_0053_mp_webhook_recovery` aplicada às 19:11:44 UTC, versão **`20261222191144`**, conteúdo idêntico ao de `af227bf` (sha256 `c5705f46…`); 0048–0050 não aplicadas |
| Privilégios e RLS | RLS ligado; fila só leitura para administrador; sequência sem uso por `anon`/`authenticated`; `service_*` só `service_role`; `admin_*` sem `anon` |
| Objetos antigos | funções, tabelas, políticas, cron, triggers e planos com hashes iguais aos da linha de base; dados inalterados |
| Advisors | só +2 WARN (`admin_*`, de administrador por desenho) e +2 INFO de índice ainda não usado |
| Cache do PostgREST | recarga automática; RPCs novas respondem 401 `42501` pela API |
| Função | `mercadopago-webhook` v21 → **v22** às 19:15:45 UTC, `verify_jwt=false`, secrets e outras funções inalterados |
| Fumaça | `GET` 405; `POST` sem assinatura 401; reprocessamento sem token 401 (e com token aleatório 401); notificação que não é de pagamento 200 |
| Saúde e logs | `admin_payment_webhook_health()` zerado; logs da v22 só com o aviso esperado de assinatura ausente |

Pendente: L2 (`MP_WEBHOOK_SECRET` alinhado e pagamento sandbox de ponta a ponta), agendador do reprocessamento,
`MP_REPROCESS_TOKEN`, L1 (SMTP) e S1 (excluir `mp-diagnostic`).

## Reversão

- Função: reimplantar a v21 (código de `8fae200`). Ela é compatível com a 0053 aplicada (usa o roteador novo, que
  só melhora o tratamento de estorno).
- Banco (só depois da função): `drop function public.admin_requeue_payment_webhook(text), public.admin_payment_webhook_health(),
  public.service_mp_inbox_finish(uuid,text,text,text,bigint,text), public.service_mp_event_begin(uuid,text,jsonb),
  public.service_mp_inbox_claim(text,integer,integer), public.service_mp_inbox_receive(text), private.mp_inbox_backoff(integer);`
  recriar `service_apply_checkout` com o corpo da 0011; `drop function private.apply_checkout_reversed(uuid,text,text,jsonb);`
  e, se vazia, `drop table public.payment_webhook_inbox;`. Cobranças e assinaturas já revertidas continuam como estão
  (histórico); revertê-las é decisão do MASTER.
