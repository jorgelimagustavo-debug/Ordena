# ORDENA NEXA — Progresso

Divisão das ondas proposta pela auditoria; decisões da Onda 1 confirmadas pelo proprietário em 21/12/2026.

## Onda 0 — Auditoria (branch `feat/nexa-auditoria`, 21/12/2026)
- [x] Cobrança atual mapeada: Checkout Pro do Mercado Pago, pagamento avulso por período; `subscriptions` com uma vigente por loja.
- [x] Add-on independente é viável no provedor; exige assinatura paralela (`nexa_*`), sem tocar em `subscriptions` nem no webhook atual.
- [x] Banco, RLS, papéis, `place_order` e Realtime revisados até a 0046; reaproveitamentos listados em `DATABASE_AND_SECURITY.md`.
- [x] Lugar de webhooks, fila, rate limit, idempotência e LLM definido em `ARCHITECTURE_AND_BILLING.md`.
- [x] Integridade: nada alterado; assinatura do banco de produção igual (`62d30a5…`).
- [x] Decisões do proprietário para a Onda 1 recebidas (número híbrido, assinatura paralela, fila em tabela).

## Onda 1 — Base comercial, schema e telas (branch `feat/nexa-wave-1`, 21/12/2026) — PUBLICADA em 21/12/2026 (vendas fechadas)
Decisões do proprietário aplicadas: WhatsApp **híbrido** (fase 1: número próprio por loja, `direct_cloud_api`, conexão
assistida; NEXA MASTER num número administrativo separado, `master_admin`; fase 2: `embedded_signup` já previsto no schema);
assinatura **paralela** com preço versionado (R$ 99,90/mês inicial, editável pelo MASTER, congelado no ciclo pago);
**fila em tabela** com chave de idempotência (sem `pgmq`/`pg_net`).

- [x] Migração `0047_nexa_commercial_base` (aditiva): 10 tabelas `nexa_*` com RLS — `nexa_offer_versions`,
  `nexa_settings`, `nexa_subscriptions`, `nexa_checkouts`, `nexa_tenant_settings`, `nexa_usage_months`,
  `nexa_whatsapp_accounts` (sem token: só `token_secret_id`, sem leitura pelo cliente), `nexa_audit_log`,
  `nexa_event_queue` (`idempotency_key` única; consumo com `for update skip locked`; espera crescente; `dead` no limite)
  e `nexa_master_admins`. Nenhuma chave estrangeira para `subscriptions`, `billing_checkouts` ou `plans`.
- [x] Estados: `not_contracted`, `pending_payment`, `active`, `payment_pending` (carência), `past_due`,
  `cancel_scheduled`, `canceled`, `suspended` (por falta de pagamento, estorno ou pelo MASTER). O tempo decide o estado
  efetivo mesmo entre duas execuções da rotina (`ordena_nexa_process`, pg_cron a cada 15 min, minutos 7/22/37/52).
- [x] **Não libera no clique:** `nexa_request_checkout` só cria uma cobrança pendente; a tabela recusa estado com acesso
  sem `last_payment_at` e período; só `private.nexa_apply_payment` (webhook próprio ou simulador em loja de teste) libera.
  Pagamento repetido, atrasado ou de assinatura suspensa/substituída vai para revisão sem estender nada.
- [x] Cancelar o NEXA agenda para o fim do período (desfazível) e nunca toca no plano principal; mexer no plano principal
  não muda nada do NEXA. Nada é apagado em cancelamento, suspensão ou estorno.
- [x] Permissões `nexa.view`, `nexa.manage`, `nexa.contract` (módulo `nexa`, sem recurso de plano, **nenhuma concessão
  automática**: só o dono tem acesso de saída). Garçom, Cozinha e Entregador são recusados mesmo com a permissão marcada.
- [x] NEXA MASTER independente: `nexa_admin` (edita) e `nexa_viewer` (acompanha); o dono da plataforma é admin implícito
  e é o único que define a equipe. RPCs: publicar preço/franquias, regras (novas contratações, carência, suspensão,
  política de franquia, janela de renovação, validade da cobrança), suspender/retirar suspensão com motivo.
  Vendas só abrem depois de definir as franquias (a versão 1 sai com preço e franquias "a definir", vendas fechadas).
- [x] Edge Functions próprias (não implantadas): `nexa-billing-checkout` (JWT; lê a cobrança pela RLS; preferência com
  `external_reference = nexa:<id>`; `notification_url` própria) e `nexa-billing-webhook` (`verify_jwt = false` no
  `config.toml`; valida `x-signature`, consulta o pagamento, ignora o que não é `nexa:`, idempotência
  `nexa:payment:<id>:<status>` em `payment_webhook_events`, LGPD mínima). Regras puras em `_shared/nexa.ts`.
  `mercadopago-webhook`, `billing-checkout` e `service_apply_checkout` **não foram alterados**.
- [x] Telas sob demanda (chunks `Nexa` e `NexaAdmin`, Manrope, sem SDK da Meta ou de LLM): **ORDENA NEXA** no painel da loja
  (apresentação honesta do que já existe, R$ 99,90/mês, condições, status, consumo/franquia, cancelar no fim do período,
  configuração inicial do atendente, pedido de conexão assistida do número) e **GESTÃO NEXA** no MASTER (preço, franquias,
  regras, assinantes com suspensão, histórico de versões, fila, indicadores separando contratado, recebido e pendente; lojas
  de teste fora dos indicadores). Membro do NEXA MASTER sem papel na plataforma vê só a GESTÃO NEXA.
- [x] Testes: `test:db` 1692/1692 (116 novas em `99_nexa.sql`); vitest 620/620 em UTC e São Paulo (17 novos);
  `tsc`, `test:e2e:types`, `typecheck:stories`; ESLint 0 erros (39 avisos, igual à base); E2E local
  `scripts/e2e-nexa.mjs` 26/26 em 2 rodadas (loja de QA, limpeza total, estado global do NEXA restaurado).
- [x] Corrigido durante os testes: as colunas de autoria (`created_by`/`updated_by`) impediriam excluir uma conta de
  usuário que publicou um preço → `on delete set null` (com asserção no `test:db`).

### O que a Onda 1 NÃO faz (por decisão)
- Não envia nem recebe mensagens no WhatsApp; "Respostas automáticas" fica travado até haver conexão validada (Onda 2).
- Não consome a fila (o worker é da Onda 2/3); os eventos ficam registrados.
- Não abre vendas: `accepting_new = false` e franquias nulas até o MASTER definir; Edge Functions do NEXA não implantadas.

### Publicação em produção (21/12/2026, aprovada pelo proprietário)
- [x] Backup: `git bundle` `pre-nexa1-a132747.bundle` (verificado) e retrato do banco antes/depois em `ordena-backups/`.
- [x] Migração 0047 aplicada (aditiva): 47 migrações (`20261221154834`); 10 tabelas `nexa_*` com RLS; rotina
  `ordena_nexa_process` (`7,22,37,52 * * * *`) ativa. Conferido objeto a objeto contra o banco local testado: 36 funções
  (corpo e permissões), 76 restrições, 118 colunas, 9 políticas e 35 índices idênticos.
- [x] Estado comercial: versão 1 publicada (R$ 99,90, franquias nulas), `accepting_new = false` → **vendas fechadas**;
  0 assinaturas/cobranças/admins; nenhuma permissão `nexa.*` concedida a cargo algum.
- [x] Nada antigo mudou: funções, índices, políticas, gatilhos e colunas fora do NEXA com hash idêntico ao anterior;
  `subscriptions`, `billing_checkouts`, planos, preços, `morge`, `teste-basic-d2b941`, Garçom (0 membros), ORDENA Insight,
  pedidos e Financeiro intactos. Assinatura do banco: `62d30a54…` → `bc91b97c863e221195cda4046365f428`.
- [x] `main` e `fase-h-wip` em `a132747`; deploy Vercel `dpl_7mtVujckyhkacDVBpz1oeUQzqD8P` READY; bundle 116 arquivos
  (+2 pedaços sob demanda), sem segredos; PostHog e n8n continuam desligados; navegação sem erros.
- [ ] **Não implantadas (por decisão):** Edge Functions `nexa-billing-checkout` e `nexa-billing-webhook` ficam só no
  repositório até alinhar `MP_WEBHOOK_SECRET` e definir as franquias. `mercadopago-webhook`, `billing-checkout` e
  `service_apply_checkout` não foram tocados.

### Pendências externas (dependem do proprietário)
- [ ] **Mercado Pago:** alinhar `MP_WEBHOOK_SECRET` com a aplicação do `MP_ACCESS_TOKEN` (mesma pendência do billing atual)
  e cadastrar a URL do `nexa-billing-webhook` quando publicado; validar um pagamento sandbox ponta a ponta do NEXA.
- [ ] **Franquias:** definir conversas e respostas automáticas por mês na GESTÃO NEXA antes de abrir as vendas.
- [ ] **Meta:** credenciais listadas abaixo (para a Onda 2).
- [ ] **Limpeza pré-cobrança real:** excluir a função temporária `mp-diagnostic` (continua fora de qualquer fluxo novo).

## Onda 2 — WhatsApp oficial (Meta Cloud API) com atendimento humano
- [ ] `nexa-whatsapp-webhook` (verificação, HMAC, idempotência por `wamid`, fila).
- [ ] Conexão do número da loja; token no Vault; `whatsapp_mode = cloud_api`.
- [ ] Caixa de conversas (humano), janela de 24 h, modelos aprovados, opt-out.
- [ ] Retenção e expurgo; exportar/apagar por telefone.

## Onda 3 — Agente de IA
- [ ] `nexa-worker` com ferramentas fechadas (cardápio, carrinho, `place_order`, status, transbordo).
- [ ] Orçamento por loja e global (reserva/liquidação); franquias aplicadas.
- [ ] Bateria adversarial de prompt injection; métricas sem dados pessoais.

## Decisões que dependem do proprietário
1. **Modelo de número:** cada loja conecta o **próprio** número (Embedded Signup; o ORDENA vira Tech Provider da Meta)
   ou um número único do ORDENA para todas as lojas? Recomendo o número da loja.
2. Quais planos podem contratar o add-on (BASIC, PRO e MASTER?), se há período de teste e valores das franquias.
3. Ao estourar a franquia: bloquear a IA (passa para humano) ou cobrar excedente.
4. Provedor de LLM: manter o Gemini (já integrado, `GEMINI_API_KEY`) ou outro; aceite do contrato de tratamento de dados.
5. Prazo de retenção das conversas (proposta: 90 dias).
6. Aprovar a instalação de `pgmq` e `pg_net` em produção (ou fila em tabela).

## Credenciais e aprovações externas necessárias

### Meta (WhatsApp Business Platform)
- [ ] Conta empresarial (Business Manager) da ORDENA **verificada**.
- [ ] App da Meta (tipo Business) com o produto WhatsApp; **App ID** e **App Secret** (`META_APP_SECRET`, assina os webhooks).
- [ ] **Verify token** do webhook (`META_VERIFY_TOKEN`, valor escolhido por nós) e URL do `nexa-whatsapp-webhook` cadastrada.
- [ ] **Usuário do sistema** com token permanente e permissões `whatsapp_business_messaging` e `whatsapp_business_management`.
- [ ] Para número por loja: cadastro como **Tech Provider**, **Embedded Signup** configurado e **App Review** com acesso avançado.
- [ ] Por número: **WABA ID**, **Phone Number ID**, nome de exibição aprovado, forma de pagamento da Meta no WABA.
- [ ] Modelos de mensagem aprovados (confirmação de pedido, status, recuperação).
- [ ] Números de **teste** da Meta para QA (nunca números reais de clientes).

### Provedor de LLM
- [ ] Chave de API em secret da Edge Function (Gemini já existe; outro provedor = nova chave).
- [ ] Teto de gasto definido no painel do provedor e no ORDENA.
- [ ] Contrato/termos de tratamento de dados e política de retenção do provedor aceitos.

### Mercado Pago (pendências que já bloqueiam o billing atual)
- [ ] Alinhar `MP_WEBHOOK_SECRET` com a aplicação dona do `MP_ACCESS_TOKEN` e validar um pagamento sandbox ponta a ponta.
- [ ] Credenciais de **produção** (`MP_ENV=production`) quando for cobrar de verdade.

### Limpeza recomendada
- [ ] Excluir a função temporária `mp-diagnostic`, ainda **ativa** em produção (era para ter sido removida em 09/12).
