# ORDENA NEXA — Progresso

Divisão das ondas **proposta pela auditoria** (confirmar com o proprietário antes da Onda 1).

## Onda 0 — Auditoria (branch `feat/nexa-auditoria`, 21/12/2026)
- [x] Cobrança atual mapeada: Checkout Pro do Mercado Pago, pagamento avulso por período; `subscriptions` com uma vigente por loja.
- [x] Add-on independente é viável no provedor; exige assinatura paralela (`nexa_*`), sem tocar em `subscriptions` nem no webhook atual.
- [x] Banco, RLS, papéis, `place_order` e Realtime revisados até a 0046; reaproveitamentos listados em `DATABASE_AND_SECURITY.md`.
- [x] Lugar de webhooks, fila, rate limit, idempotência e LLM definido em `ARCHITECTURE_AND_BILLING.md`.
- [x] Integridade: nada alterado; assinatura do banco de produção igual (`62d30a5…`).
- [ ] Decisões do proprietário (abaixo) antes da Onda 1.

## Onda 1 — Fundação sem Meta (banco, cobrança do add-on, telas de configuração)
- [ ] Migrações `nexa_*` + RLS + `test:db` (isolamento entre lojas, papéis, franquias).
- [ ] Módulo de permissões `nexa` (Garçom, Cozinha e Entregador sem acesso).
- [ ] Preço versionado editável no painel MASTER; contrato congelado por loja.
- [ ] `nexa-billing-checkout` + `nexa-billing-webhook` (sandbox), sem tocar no billing atual.
- [ ] Tela da loja: contratar, status, franquias; tela MASTER: preço e lojas com add-on.
- [ ] Extensões `pgmq`/`pg_net` (se aprovadas) ou fila em tabela.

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
