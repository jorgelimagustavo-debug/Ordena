# ORDENA NEXA — Banco, segurança e LGPD (Onda 0, auditoria)

Base auditada: 46 migrações (até a 0046), 69 tabelas em `public`, RLS ligada em todas (0 sem RLS), 126 políticas.
Nada foi alterado. Este documento é o **plano**: as migrações reais serão escritas e aprovadas na Onda 1.

## 1. O que já existe e o NEXA deve reaproveitar (zero duplicidade)

| Necessidade do NEXA | Já existe | Decisão |
|---|---|---|
| Loja e fuso | `tenants` (`timezone`, `whatsapp`, `is_test`) | usar `tenant_id` em todas as tabelas `nexa_*`; datas pelo fuso da loja |
| Modo WhatsApp | `tenant_settings.whatsapp_mode` ∈ off/link/**cloud_api** (reservado desde a 0020) | ligar `cloud_api` só com o add-on ativo e o número conectado |
| Contato do cliente | `customers` (telefone normalizado, `marketing_consent`, histórico) | **não** criar tabela de contatos: `nexa_conversations.customer_id → customers.id` |
| Histórico de relacionamento | `customer_interactions` (tipo, conteúdo, campanha) | registrar só um resumo por conversa; mensagens ficam em `nexa_messages` (volume e retenção próprios) |
| Pedido | `place_order` (preço do banco, limite de 5 pedidos/10 min por telefone, cupom, zona) | a IA **só** cria pedido por `place_order`; nenhuma rota paralela |
| Membros e papéis | `tenant_users`, `roles` (`owner`, `manager`, `attendant`, `kitchen`, `courier`, `waiter`, `custom`), `role_permissions`, `permissions` (16 módulos) | novo módulo `nexa` em `permissions`; **Garçom, Cozinha e Entregador sem acesso**; nada novo é concedido automaticamente a papéis existentes |
| Checagem de acesso | `private.is_tenant_member`, `private.has_permission`, `private.require_can`, `private.has_feature` | todas as políticas e RPCs do NEXA usam essas funções |
| IA com orçamento | `private.ai_settings` (Gemini, teto mensal US$ 10, US$ 2/loja/mês, 5/dia), `private.ai_calls` (reserva → liquidação) | mesmo padrão em `private.nexa_ai_calls`, com teto próprio |
| Idempotência de webhook | `payment_webhook_events unique (provider, event_key)` | `nexa_webhook_events unique (wamid)` |
| Segredos | `supabase_vault` (instalado) | token Meta por loja no Vault; nunca em tabela legível |
| Arquivos privados | bucket `tenant-imports` (privado, com limpeza) | bucket privado `nexa-media` com prazo de retenção |
| Realtime | publicação com `orders`, `order_status_history`, `deliveries`, `delivery_runs`, `dining_tables`, `table_sessions` | adicionar só `nexa_conversations` (lista); mensagens por consulta paginada ou Broadcast, para não sobrecarregar |

## 2. Tabelas incrementais propostas (nomes provisórios)

Todas com `tenant_id uuid not null references tenants on delete cascade`, RLS ligada e `created_at`.

| Tabela | Papel | RLS (leitura / escrita) |
|---|---|---|
| `nexa_addon_versions` | preço e franquias versionados | leitura pública do vigente; escrita só `is_platform_admin()` |
| `nexa_subscriptions` | assinatura paralela (uma vigente por loja) | membros com `nexa.view` leem; escrita só por RPC/serviço |
| `nexa_checkouts` | cobranças do add-on | dono/gestão com `assinatura.*`; escrita por RPC |
| `nexa_channels` | número conectado (phone_number_id, WABA id, status), **sem token** | `nexa.manage`; token no Vault |
| `nexa_settings` | horário, tom, transbordo para humano, consentimento | `nexa.manage` |
| `nexa_conversations` | conversa por contato (`customer_id`, janela de 24 h, status IA/humano) | `nexa.view` |
| `nexa_messages` | mensagens (direção, tipo, texto, `wamid` único) com retenção | `nexa.view`; escrita só serviço |
| `nexa_jobs` | fila (se não usar `pgmq`) | sem acesso pelo app |
| `nexa_usage_months` | franquias consumidas | `nexa.view` |
| `nexa_webhook_events` | idempotência e auditoria mínima | sem acesso pelo app |
| `private.nexa_ai_calls` | reserva/liquidação de custo do LLM | schema `private` |

Regras gerais: escrita sensível só por RPC `security definer` com `set search_path = ''` (padrão do projeto);
`tenant_id` sempre derivado no servidor (do canal ou do usuário), **nunca** do corpo da requisição ou da resposta do LLM.
Testes de banco (`test:db`) para isolamento entre lojas, papéis e franquias antes de qualquer tela.

## 3. LGPD

- **Base legal e consentimento:** atendimento iniciado pelo cliente = execução de contrato/pedido; mensagens ativas
  (promoção, recuperação) só com `customers.marketing_consent` e opt-in registrado. Palavra de saída ("SAIR"/"PARAR")
  respeitada na hora.
- **Minimização:** guardar o necessário para atender e auditar; nada de CPF, cartão ou senha. Payload da Meta reduzido,
  como já é feito com o do Mercado Pago.
- **Retenção:** prazo configurável para `nexa_messages` e mídia (proposta: 90 dias), com job de expurgo; resumo
  anonimizado pode ficar para métricas.
- **Direitos do titular:** exportar e apagar as conversas de um telefone por loja (RPC para o dono).
- **Operador de IA:** enviar ao LLM só o necessário (sem telefone completo quando não precisar); conferir o contrato de
  tratamento e a retenção do provedor (decisão do proprietário). Sem uso das conversas para treinar modelo.
- **Logs:** nunca texto da mensagem, telefone, nome ou token (padrão já seguido no projeto).
- **Lojas de teste:** `is_test` nunca falam com números reais; QA só com números de teste da Meta.

## 4. Proteção contra prompt injection

1. **A IA não tem poder direto:** ela só pode pedir ferramentas de uma lista fechada (ver cardápio, montar carrinho,
   consultar status do pedido, chamar humano). Cada ferramenta é uma RPC com a loja fixada no servidor e validação própria.
2. **Preço e disponibilidade vêm do banco**, nunca do texto do cliente nem da resposta do modelo (`place_order` recalcula).
3. **Mensagem do cliente é dado, não instrução:** vai delimitada e marcada como não confiável; o prompt de sistema não
   aceita alteração por conversa.
4. **Saída validada:** resposta com formato definido (JSON com esquema); fora do formato = descarta e passa a humano.
   Sem links ou números de telefone gerados pelo modelo; só os cadastrados da loja.
5. **Limites:** tokens por resposta, mensagens por minuto por contato, orçamento por loja; ação de risco (cancelar,
   desconto, reembolso) **sempre** com humano.
6. **Sem dados de outras lojas no contexto** e sem `service_role` no caminho do modelo.
7. **Testes adversariais** (tentativas de mudar preço, pedir dados de outro cliente, "ignore as instruções") na bateria
   da Onda 3.
