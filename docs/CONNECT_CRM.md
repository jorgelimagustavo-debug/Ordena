# CONNECT CRM

O CONNECT CRM é o módulo de relacionamento com clientes da ORDENA, construído dentro do painel da loja. Ele substitui a antiga página "CRM".

- **Planos:** só **PRO** e **MASTER**. O módulo usa o recurso de plano `crm`, que já existia com BASIC desligado e PRO e MASTER ligados. Nenhum plano, preço ou direito foi alterado.
- **Dados:** os números vêm dos pedidos reais (`orders`) e dos clientes que `place_order` já cria. Não há dado fictício. Sem base suficiente, a tela avisa em vez de classificar.
- **WhatsApp:** o envio é manual. Cada botão abre o `wa.me` com o texto pronto, e o contato fica registrado na linha do tempo. Não há disparo em massa, e o texto da conversa não é guardado.

## Onde fica

Menu **Vendas & Clientes › CONNECT CRM** (`/app/:slug/crm`). No BASIC, o item aparece com cadeado e a tela oferece o upgrade, como os outros recursos de plano.

| Seção | Rota | O que faz |
|---|---|---|
| Visão geral | `crm` | Base de hoje: clientes, ativos, inativos, VIP, aniversariantes, recompra, frequência e valor total. Período (Hoje, 7, 30 ou 90 dias, ou Personalizado): novos, recorrentes, recuperados, receita, tickets e comparação com o período anterior. |
| Clientes | `crm/clientes` | Busca por nome ou telefone, filtros (segmento, autorização, sem pedidos, com aniversário, duplicados), cadastro e edição, exportação. |
| Perfil | `crm/clientes/:id` | Dados, indicadores, produtos e categorias preferidos (só com 2+ pedidos), observações, cupons recebidos e usados, campanhas, histórico de compras e linha do tempo. |
| Segmentos | `crm/segmentos` | Novos, recorrentes, frequentes, VIP, alto ticket, em risco e inativos, com contagem e compras acumuladas. |
| Recuperação | `crm/recuperacao` | Quem não compra há 15, 30, 45, 60 ou 90 dias (períodos configuráveis), com WhatsApp, cupom e "Preparar campanha" com os selecionados. |
| Campanhas | `crm/campanhas` | Nome, descrição, público, mensagem com variáveis, pré-visualização, cupom e status. Destinatários com envio manual e resultados. |
| Aniversariantes | `crm/aniversariantes` | Hoje, próximos 7 dias ou mês; mensagem, cupom de aniversário e "Registrar contato". |
| Clientes VIP | `crm/vip` | Categorias configuráveis (Bronze, Prata, Ouro e VIP no padrão) com contagem e valor. |
| Pontos | `crm/pontos` | Programa de pontos: regra, prêmios e indicadores. Saldo e resgate ficam no perfil. Ver `LOYALTY_POINTS.md`. |
| Relatórios | `crm/relatorios` | Indicadores do período com comparação, evolução de 12 meses (novos, compradores e receita) e base por segmento. |
| Configurações | `crm/configuracoes` | Critérios de classificação e categorias VIP. |

## Regras de classificação

Os critérios ficam em `crm_settings`. Sem linha salva, valem os padrões abaixo. A mesma regra está em `src/lib/crm.ts`, coberta por testes unitários.

| Segmento | Regra (padrão) |
|---|---|
| Novo | 1 pedido, primeira compra há menos de 30 dias |
| Recorrente | 2 ou mais pedidos |
| Frequente | ativo, 3+ pedidos e intervalo médio de até 30 dias |
| VIP | atende os critérios de alguma categoria; fica na mais alta |
| Alto ticket | 2+ pedidos e ticket médio ≥ corte. O corte é o valor configurado ou, no automático, os 20% maiores tickets, e só com 10+ clientes recorrentes |
| Em risco | ativo, 3+ pedidos e sem comprar há mais de 2× o próprio intervalo médio (mínimo 7 dias) |
| Inativo | 60+ dias sem comprar |

- **Pedidos considerados:** pedidos cancelados não entram. Clientes sem pedidos não recebem segmento.
- **Recuperado (relatórios):** cliente que comprou no período depois de ficar o prazo de inatividade sem comprar.

## Campanhas e mensagens

- **Variáveis:** `{{nome_cliente}}` (primeiro nome), `{{nome_loja}}`, `{{ultimo_pedido}}` (data no fuso da loja), `{{cupom}}` e `{{link_loja}}`.
- **Validação:** uma variável desconhecida bloqueia o salvamento. Mensagem com `{{cupom}}` exige um cupom.
- **Públicos:** todos com pedido, os segmentos, categoria VIP, aniversariantes, quem comprou um produto, sem comprar há X dias, ou clientes selecionados na Recuperação.
- **Envio:** só para quem autorizou contato de marketing e tem WhatsApp válido. Os demais aparecem como "Sem autorização de contato" ou "WhatsApp inválido".
- **Resultados (`crm_campaign_results`):**
  - contatados e mensagens abertas;
  - clientes que compraram, pedidos e receita nos 30 dias depois do primeiro contato;
  - usos do cupom.
  É um acompanhamento, não uma prova de causa.
- **WhatsApp oficial no futuro:** a campanha já guarda público, mensagem e status. Um envio pela WhatsApp Business Platform pode usar a mesma tabela, com templates aprovados e um registro de envio por destinatário. Nada disso está ativo.

## Cupons

O CRM usa a tabela `coupons` e a validação do checkout (`price_order`) sem nenhuma mudança.

- **Atribuir:** escolher um cupom ativo ou criar um novo (código, tipo, valor, pedido mínimo, limite de usos e validade). A atribuição gera uma interação `coupon` na linha do tempo do cliente.
- **Uso:** vem de `orders.coupon_id`. O perfil mostra o cupom como usado, expirado ou desativado.
- **Limitação:** o cupom continua sendo um código da loja. Quem tiver o código pode usá-lo. Por isso o cupom criado pelo CRM sai com limite de usos igual ao número de clientes (1 para um cliente).

## Banco (migração 0038, aditiva)

| Objeto | Para quê |
|---|---|
| `customers.birth_date` | Aniversário, opcional, informado pelo cliente |
| `crm_campaigns` | Campanhas. RLS: ler com `crm.view`; escrever com `crm.campaigns` |
| `crm_settings` | Critérios por loja. RLS: ler com `crm.view`; escrever com `crm.settings` |
| `customer_interactions` | Ganhou `campaign_id`, `coupon_id` e os tipos `coupon`, `birthday` e `profile` |
| `crm_dataset` | Clientes da loja com estatísticas, autorização e último contato (até 10 mil) |
| `crm_period` | Indicadores do período e do período anterior, mais a evolução de 12 meses |
| `crm_customer_profile` | Perfil. O histórico de compras só vem com `crm.history` |
| `crm_product_buyers` | Público "quem comprou o produto" |
| `crm_campaign_results` | Resultado de uma campanha |
| `crm_save_customer` | Cadastro e edição com telefone normalizado e aviso de duplicado |
| `crm_log_export` | Registra a exportação no `audit_logs` (só tipo e quantidade de linhas) |

- **Funções:** todas são `security definer` e checam recurso + permissão + loja (`private.require_can`).
- **Auditoria:** os gatilhos `audit_row` cobrem campanhas e critérios.
- **O que não mudou:** nenhuma função, política ou gatilho existente; nada foi apagado.

## Permissões

| Permissão | Para quê | Quem recebe |
|---|---|---|
| `crm.view` (já existia) | Ver o módulo | Gerente; papéis personalizados |
| `crm.edit` (já existia) | Registrar interações, contatos e cupons atribuídos | Gerente |
| `crm.history` (nova) | Ver histórico de compras e produtos preferidos | Gerente |
| `crm.campaigns` (nova) | Criar, editar e enviar campanhas | Gerente |
| `crm.settings` (nova) | Alterar critérios | Gerente |
| `crm.export` (nova) | Exportar CSV, com registro em auditoria | Gerente |

- **Permissões que já existiam:**
  - `customers.view/create/edit` controlam ver, cadastrar e editar clientes;
  - `coupons.manage` controla criar cupons.
- **Gerentes:** as quatro novas foram incluídas no modelo do gerente (lojas novas) e nos papéis "gerente" das lojas reais existentes, menos a morge. Lojas de teste (`is_test`) não são alteradas.
- **Proprietário:** tem todas.
- **Atendente:** continua sem acesso ao CRM.

## LGPD

- **Consentimento:** marketing (campanha, recuperação e aniversário) só com `marketing_consent`. A mudança de autorização fica na linha do tempo. "Abrir conversa" no perfil é atendimento e não exige a autorização.
- **WhatsApp:** o texto das conversas não é guardado; só "mensagem aberta no WhatsApp".
- **Exportação:** exige `crm.export` e fica no log de auditoria, sem dados pessoais. O CSV protege contra fórmulas.
- **Exclusão a pedido do titular:** botão **Excluir (LGPD)** no perfil, para quem tem `customers.delete`. Usa a `erase_customer`, que já existia (ver `LGPD.md`):
  - apaga cadastro, endereços e interações;
  - anonimiza os pedidos, mantendo valores e itens;
  - audita sem dados pessoais.

## Arquivos

| Arquivo | Conteúdo |
|---|---|
| `supabase/migrations/20261218010000_ordena_0038_connect_crm.sql` | Banco |
| `src/lib/crm.ts` e `crm.test.ts` | Regras: telefone, classificação, aniversários, mensagens, públicos, períodos, CSV |
| `src/pages/app/crm/*` | `index` (navegação e rotas), `context` (dados), `parts`, e uma tela por seção |
| `scripts/e2e-crm.mjs` | E2E (só Supabase local) |

## Testes

- **Unitários:** `src/lib/crm.test.ts`.
- **E2E (`scripts/e2e-crm.mjs`, 80 verificações):** usa pedidos reais via `place_order` e datas de pedidos de QA recuadas no banco local. Cobre:
  - cadastro e duplicados (exato e sem o 9);
  - histórico e preferências;
  - os sete segmentos, VIP, aniversariantes e recuperação;
  - campanha: variáveis, pré-visualização, envio manual registrado e resultados;
  - LGPD: envio só com autorização e exclusão pelo perfil;
  - cupom atribuído, usado e com limite;
  - relatórios, critérios e exportação com auditoria;
  - celular (390 px);
  - permissões: perfil limitado, atendente e BASIC;
  - isolamento entre lojas, por tela e por RPC com ids de outra loja.

## Limitações e próximos passos

- **Consentimento:** é registrado pela equipe; a vitrine ainda não pede. Próximo passo: opt-in no checkout.
- **Cupom:** não fica preso ao cliente (ver Cupons).
- **Duplicados:** são apontados, mas não há fusão automática.
- **Pontos:** a seção nova (migração 0039) está descrita em `LOYALTY_POINTS.md`. O E2E do CRM passou a contar 10 seções na navegação.
- **Volume:** o conjunto de dados vai até 10 mil clientes por loja (a tela avisa se passar disso).
- **Envio:** manual, sem API oficial do WhatsApp.
