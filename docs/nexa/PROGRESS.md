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
- [ ] **Meta e LLM:** credenciais listadas abaixo (checklist da Onda 2).
- [ ] **Limpeza pré-cobrança real:** excluir a função temporária `mp-diagnostic` (continua fora de qualquer fluxo novo).

## Onda 2 — WhatsApp oficial, fila e NEXA AI CORE (branch `feat/nexa-wave-2`, 21/12/2026) — NÃO publicada
Escopo entregue no branch (nada aplicado em produção, nenhuma função implantada, `accepting_new` continua `false`).

### Banco — migração `0048_nexa_whatsapp_ai_core` (só aditiva, RLS em tudo)
- Tabelas: `nexa_conversations` (uma por número de cliente e conta; `ai_active`/`human_active`/`closed`, lock humano
  com expiração), `nexa_messages` (`wa_message_id` único: deduplicação; texto/áudio/imagem; status
  `received/queued/sent/delivered/read/failed`, só avança), `nexa_ai_usage` (provedor, modelo, modalidade, tokens, custo
  estimado) e `nexa_human_handoffs` (um aberto por conversa).
- Ajustes: `nexa_settings.ai_debounce_seconds` (4 s) e `human_lock_minutes` (30); `nexa_tenant_settings.catalog_images_enabled`
  e `audio_reply_enabled` (**desligados** por padrão); `phone_number_id` único; fila com `conversation_id` e
  `dead_lettered_at` (`available_at` = próxima tentativa; `dead` = dead letter).
- Fila: `service_nexa_claim_events_by_kind` (`FOR UPDATE SKIP LOCKED`, tentativas, backoff exponencial até 60 min,
  processamento esquecido volta ou vai para dead letter).
- Serviço (só `service_role`): `ingest_inbound` (resolve `phone_number_id` → loja, deduplica por wamid, debounce),
  `apply_status`, `begin_ai_reply` (lock humano, debounce, já respondida, assinatura ativa, WhatsApp conectado, resposta
  automática ligada, franquia — ao estourar abre transbordo), `abort_ai_reply` (devolve a franquia), `finish_ai_reply`
  (imagens validadas no banco: produto ativo da loja com foto, máx. 3), `outbound` (janela de 24 h, IA nunca fala por cima
  de humano, token lido do Vault), `mark_sent`, `media_access` e `service_nexa_tool` (lista fechada: `get_store_info`,
  `get_menu_categories`, `search_menu`, `get_order_status` — só pedidos do telefone da conversa, 30 dias, sem endereço —
  e `request_human_handoff`; qualquer outra ferramenta = 42501).
- Loja: `nexa_channel_overview` (`nexa.view`, sem custo) e `nexa_conversation_set_mode` (`nexa.manage`). Gestão:
  `nexa_admin_ai_usage` (consumo e custo por loja). Garçom, Cozinha e Entregador sempre recusados.
- Sem `pgmq`, sem `pg_net`, sem tocar em `subscriptions`, `billing_checkouts`, `service_apply_checkout` e billing atual.

### Edge Functions (não implantadas; `verify_jwt = false` no `config.toml`, cada uma valida a origem)
- `nexa-whatsapp-webhook`: GET responde o desafio só com `hub.verify_token` correto; POST exige `X-Hub-Signature-256`
  (HMAC-SHA256 do corpo bruto com o App Secret, comparação em tempo constante, corpo ≤ 1 MB), grava e responde 200; sem
  App Secret configurado responde 503 (nada é aceito). Aciona o worker em segundo plano depois do debounce.
- `nexa-queue-worker`: só chamada interna (`x-nexa-internal`); consome `whatsapp.message_received`, baixa áudio/foto da
  Meta (tipo e tamanho checados, nada gravado em disco), roda o AI CORE e enfileira o envio; depois consome os envios.
  Sem provedor de IA configurado devolve a franquia e não responde.
- `nexa-whatsapp-send`: só chamada interna; envia pela Cloud API e grava `sent`/`failed`; 429/5xx/rede voltam para a fila.
- Módulos puros testáveis em `_shared`: `nexa-whatsapp.ts` (HMAC, desafio, parser, envio, mídia), `nexa-ai-core.ts`,
  `nexa-ai-gemini.ts` (adapter) e `nexa-worker.ts` (orquestração com banco e fetch injetados).

### NEXA AI CORE (`_shared/nexa-ai-core.ts`)
- Agnóstico de provedor: interfaces `ChatAdapter`, `AudioAdapter`, `VisionAdapter`; o Gemini é só um adapter.
- Multimodal: áudio é transcrito; foto é descrita; **comprovante (Pix ou outro) nunca aprova pagamento** — pela legenda,
  pela análise da imagem ou se a IA tentar confirmar pagamento, a resposta vira texto fixo + transbordo humano.
- Saída: texto; fotos do catálogo só com a opção ligada e só de produtos com foto vistos na busca; flag de resposta em
  áudio só com a opção ligada (a síntese de voz fica para depois — hoje a flag só é registrada).
- Anti-invenção: preço citado que não veio das ferramentas bloqueia a resposta (vai o link do cardápio).
- Prompt injection: regras mestras acima de tudo, texto do cliente delimitado e neutralizado, regras da loja como dados
  JSON, argumentos das ferramentas reduzidos ao formato esperado, no máximo 4 etapas; erro = resposta de contingência +
  transbordo.
- Consumo por modalidade (texto/áudio/imagem) registrado em `nexa_ai_usage`; custo só com tabela de preços configurada.

### Tela
- `/app/<loja>/nexa`: card "Atendimento no WhatsApp" com conexão, conversas (IA/equipe/transbordos) e consumo real do
  mês por tipo; nenhum número estimado. Texto explícito de que **montagem de pedidos e a Central de atendimento completa
  ficam para a Onda 3**.

### Testes
- `test:db`: 1780/1780 (`99_nexa_wave2.sql`: 88 asserções — isolamento entre lojas, papéis restritos, deduplicação,
  debounce, franquia, lock humano, ferramentas, imagens, janela de 24 h, status, fila SKIP LOCKED e dead letter).
- vitest: 657/657 em UTC e em São Paulo (37 novos em `src/lib/nexaWave2.test.ts`: HMAC, desafio, wamid, envio, mídia,
  sanitização, ferramentas fechadas, preços sem base, bloqueio de pagamento, comprovante, adapters multimodais, fallback,
  custo, imagens e worker com banco falso).
- `deno check` das 3 funções; smoke local do webhook (desafio, 401 sem/errada assinatura, 200 com assinatura) e do worker
  (403 sem segredo) contra o stack local. Bundle do frontend sem SDK/endpoint de Meta ou LLM.

### Limitações conhecidas (por decisão desta onda)
- Sem `pg_net`/cron: o worker é acionado pelo webhook; retentativas de envio/resposta acontecem na próxima mensagem
  recebida (ou chamando o worker com o segredo interno). Agendamento automático: decisão da próxima onda.
- Mensagens fora da janela de 24 h (modelos aprovados), opt-out, retenção/expurgo e caixa de conversas humana: Onda 3.

## Onda 3 — Central de atendimento, pedidos com confirmação e fila agendada (branch `feat/nexa-wave-3`, 22/12/2026) — NÃO publicada
Branch criado a partir de `f5d458b` (`feat/nexa-wave-2`). Sem merge no `main`, sem deploy, sem alteração em produção.

### Banco — migração `0049_nexa_inbox_orders` (aditiva, RLS por `tenant_id`)
- `nexa_tenant_settings.order_taking_enabled` (**desligado por padrão**); `nexa_human_handoffs.kind`
  (`request`, `payment_proof`, `quota`, `ai_error`, `order`) e `message_id` (a mensagem que gerou o transbordo,
  ex.: a foto do comprovante), classificados por gatilho.
- `nexa_order_drafts`: rascunho de pedido por conversa (um só aguardando por vez, expira em 30 min). Leitura só com
  `nexa.manage`; escrita só por `service_role`.
- `private.nexa_prepare_order` (ferramenta `prepare_order` da IA): valida itens/entrega/pagamento/endereço e calcula
  **somente** com `private.price_order` (o mesmo motor da vitrine). O resumo (itens, subtotal, entrega, total,
  pagamento, troco, nome) é montado em SQL; preços/totais enviados pela IA são descartados.
- `service_nexa_order_confirmation`: decisão **determinística** sobre a resposta do cliente (SIM/NÃO e variações), sem
  IA. No SIM chama `public.place_order` (mesmas regras da vitrine: loja aberta, vitrine publicada, limite por telefone,
  formas de pagamento); se o total divergir do resumo, desfaz e pede novo resumo (`stale`). Exige rascunho no prazo,
  anterior à mensagem, IA não pausada, NEXA ativo e WhatsApp conectado. Respostas fixas do sistema.
- Fila: `service_nexa_claim_event_by_key` (envio imediato de uma mensagem, `SKIP LOCKED`), `service_nexa_queue_due` e
  `private.nexa_tick()` (vence rascunhos, manda para a dead letter processamentos esquecidos e respostas com mais de
  30 min e, **se `pg_net` e os secrets do Vault existirem**, chama o worker). Rotina `ordena_nexa_tick` a cada minuto no
  `pg_cron` (só criada onde a extensão `cron` existe).
- Central (`nexa.manage`): `nexa_inbox` (contadores, fila de transbordos com comprovantes primeiro, conversas com
  prévia/rascunho), `nexa_conversation_thread`, `nexa_send_human_message` (só dentro da janela de 24 h; assume a
  conversa e pausa a IA), `nexa_message_media_ref`; opções do canal `nexa_channel_options`/`nexa_save_channel_options`.

### Edge Functions (não implantadas)
- `nexa-queue-worker`: depois de drenar, reagenda a si mesmo (até 3 saltos, máx. 60 s) quando há retentativa próxima —
  falhas não dependem mais da próxima mensagem do cliente. Prazos maiores ficam com `ordena_nexa_tick`.
- `nexa-whatsapp-send`: além da chamada interna, aceita o JWT do usuário da Central para enviar **uma** mensagem humana
  na hora (confere pela RLS que a mensagem é da loja dele).
- `nexa-media` (nova, `verify_jwt = true`): entrega a foto/áudio recebidos para a Central (ex.: conferir comprovante),
  com o token do WhatsApp só no servidor e `Cache-Control: no-store`.
- AI CORE: ferramenta `prepare_order` oferecida só com a opção ligada; o resumo do banco vai **direto** ao cliente (o
  modelo não reescreve); a IA é bloqueada se disser que um pedido foi feito/confirmado (exceto status real via
  `get_order_status`). Worker: SIM/NÃO é resolvido antes da IA (não consome franquia).

### Tela `/app/<loja>/nexa`
- **Central de atendimento** (só `nexa.manage`; Garçom, Cozinha e Entregador continuam bloqueados): fila de
  atendimento humano (comprovante de pagamento em destaque, com aviso de que a IA nunca aprova pagamento), filtros
  (Abertas, Precisam da equipe, Com a equipe, IA ativa, Encerradas), histórico com remetente/estado de entrega, selo
  IA ativa / Com a equipe / Com você, Assumir, Devolver para a IA, Encerrar, resposta da equipe (janela de 24 h), foto e
  áudio sob demanda, resumo aguardando SIM. Atualiza sozinha (10 s a lista, 8 s a conversa) com a aba visível.
- **Opções do atendimento**: receber pedidos pelo WhatsApp (com confirmação), fotos do cardápio, flag de áudio.

### Validação
- `test:db`: `99_nexa_wave3.sql` passa inteiro (privilégios, opção desligada por padrão, cálculo 100 % do banco
  ignorando valores da IA, resumo, SIM/NÃO/stale/loja fechada/prazo, papéis e isolamento entre lojas, fila, tick,
  integridade do plano principal e das vendas fechadas). Total da bateria: 1843 asserções, ALL OK.
- vitest 668/668 (UTC e São Paulo); typecheck ×3; ESLint 0 erros/39 avisos; `deno check` das 4 funções; build OK e
  bundle sem endpoint/segredo de Meta ou LLM.
- Checagem visual no stack **local** (loja de QA isolada, desktop e celular, sem estouro horizontal): fila com
  comprovante, conversa com resumo, envio humano assumindo a conversa, assumir/devolver.

### Decisões do proprietário (Onda 3)
1. Ativar `pg_net` em produção e criar no Vault `nexa_worker_url` (URL do `nexa-queue-worker`) e `nexa_internal_secret`
   (igual a `NEXA_INTERNAL_SECRET`) para o `ordena_nexa_tick` acionar o worker. Sem isso o tick só vence
   rascunhos/dead letter e o reagendamento fica a cargo do próprio worker.
2. Ligar `order_taking_enabled` loja a loja (padrão desligado).

### Limitações conhecidas
- Pedidos pelo WhatsApp não aplicam cupom; a região de entrega é casada pelo nome do bairro informado.
- Mídia recebida fica disponível só enquanto a Meta guarda o arquivo; nada é armazenado no ORDENA.
- Modelos aprovados fora da janela de 24 h, opt-out, retenção/expurgo e resposta em áudio (síntese): próxima onda.

## Destaque Estratégico do NEXA (branch `feat/nexa-wave-3`, 22/12/2026) — NÃO publicado
- Migração `0050_nexa_highlight` (aditiva): `nexa_settings.highlight_sidebar`, `highlight_dashboard` (**desligados por
  padrão**) e `highlight_stage` (`development` = EM DESENVOLVIMENTO, `coming_soon` = EM BREVE).
- `nexa_highlight(loja)`: só para quem tem `nexa.view` na loja (nunca Garçom, Cozinha ou Entregador) e só se a loja
  não tem NEXA vigente; devolve apenas os interruptores, o selo e se as vendas estão abertas (sem preço nem cobrança).
- `nexa_admin_set_highlight` (somente administrador do NEXA; leitor não altera), auditado (`highlight_updated`). Não
  mexe em `accepting_new` nem nas regras.
- Telas: card discreto no menu lateral (acima de "Ver loja pública"; some no trilho do tablet; aparece na gaveta do
  celular), banner no Início que a loja pode dispensar (volta se o selo mudar) e o card "Destaque nas lojas" na
  GESTÃO NEXA. Com as vendas fechadas o convite é "Conhecer o NEXA" e avisa que ainda não há contratação.
- Validação: `99_nexa_wave3_highlight.sql` (18 asserções); vitest; checagem visual local (desktop e celular, sem estouro;
  desligado não aparece; loja com NEXA não vê; dispensar funciona; MASTER liga e desliga).

## Teste de reservas determinístico perto da meia-noite
- `99_reservations.sql` supunha que reservas em "agora ± minutos" caem no quadro de hoje; perto da meia-noite elas
  caem no dia anterior ou no seguinte. Agora cada reserva é procurada no quadro do dia em que começa (fuso da loja) e
  "só horários futuros hoje" aceita a lista vazia depois do último horário. Só o teste mudou (nenhuma regra).
- Conferido simulando o fuso da loja às 00:07 e às 23:38: a versão antiga falha nos dois, a nova passa.

## Decisões que dependem do proprietário
1. **Modelo de número:** cada loja conecta o **próprio** número (Embedded Signup; o ORDENA vira Tech Provider da Meta)
   ou um número único do ORDENA para todas as lojas? Recomendo o número da loja.
2. Quais planos podem contratar o add-on (BASIC, PRO e MASTER?), se há período de teste e valores das franquias.
3. Ao estourar a franquia: bloquear a IA (passa para humano) ou cobrar excedente.
4. Provedor de LLM: manter o Gemini (já integrado, `GEMINI_API_KEY`) ou outro; aceite do contrato de tratamento de dados.
5. Prazo de retenção das conversas (proposta: 90 dias).
6. Aprovar a instalação de `pgmq` e `pg_net` em produção (ou fila em tabela).

## Credenciais e aprovações externas necessárias

### Meta (WhatsApp Business Platform) — checklist da Onda 2
- [ ] Conta empresarial (Business Manager) da ORDENA **verificada**.
- [ ] App da Meta (tipo Business) com o produto WhatsApp; **App Secret** no secret `NEXA_WA_APP_SECRET` (assina os webhooks).
- [ ] **Verify token** escolhido por nós (≥ 16 caracteres) no secret `NEXA_WA_VERIFY_TOKEN`; URL
      `https://<projeto>.supabase.co/functions/v1/nexa-whatsapp-webhook` cadastrada com o campo `messages` assinado.
- [ ] **Usuário do sistema** com token permanente (`whatsapp_business_messaging` e `whatsapp_business_management`). O token
      fica **no Vault** do Supabase; a conta da loja guarda só o `token_secret_id` (nunca no código nem no frontend).
- [ ] Por número: **WABA ID** e **Phone Number ID** gravados em `nexa_whatsapp_accounts`, status `connected`, nome de
      exibição aprovado e forma de pagamento da Meta no WABA.
- [ ] Para número por loja: **Tech Provider**, **Embedded Signup** e **App Review** com acesso avançado.
- [ ] Números de **teste** da Meta para QA (nunca números reais de clientes).
- [ ] Opcional: `NEXA_WA_GRAPH_VERSION` (padrão `v21.0`).

### Provedor de LLM
- [ ] `GEMINI_API_KEY` (ou `NEXA_AI_API_KEY`) e `NEXA_AI_MODEL` como secrets das Edge Functions; opcional
      `NEXA_AI_MEDIA_MODEL` (áudio/foto) e `NEXA_AI_PROVIDER` (padrão `gemini`). Sem chave/modelo a IA não responde.
- [ ] `NEXA_AI_PRICE_TABLE` (JSON, centavos por 1 milhão de tokens por modelo) para o custo estimado da GESTÃO NEXA.
- [ ] Teto de gasto no painel do provedor; termos de tratamento de dados e retenção aceitos.

### Interno
- [ ] `NEXA_INTERNAL_SECRET` (≥ 24 caracteres, aleatório) — liga webhook → worker → envio. `APP_PUBLIC_URL` para o link do
      cardápio nas respostas.

### Mercado Pago (pendências que já bloqueiam o billing atual)
- [ ] Alinhar `MP_WEBHOOK_SECRET` com a aplicação dona do `MP_ACCESS_TOKEN` e validar um pagamento sandbox ponta a ponta.
- [ ] Credenciais de **produção** (`MP_ENV=production`) quando for cobrar de verdade.

### Limpeza recomendada
- [ ] Excluir a função temporária `mp-diagnostic`, ainda **ativa** em produção (era para ter sido removida em 09/12).
