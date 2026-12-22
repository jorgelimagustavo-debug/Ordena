# Segurança

## Isolamento entre estabelecimentos
- RLS ligado em **todas** as tabelas de `public`; `anon` não lê nenhuma tabela operacional (loja só via RPC).
- Chaves estrangeiras compostas `(tenant_id, id)` e gatilho que impede trocar `tenant_id`.
- Funções `security definer` com `search_path=''`, no schema `private` (fora da API).
- `execute` revogado de `anon` em todas as funções, exceto as da loja; privilégios padrão revogados para funções futuras.

## Plano × permissão
Cada escrita exige `can_perm` (papel **e** plano). Proprietário não consegue se dar permissões fora do plano,
alterar a própria assinatura, conceder exceções, mudar `is_test`/status, nem se remover. Testado em
`supabase/tests/10_security_and_engine.sql`.

## LGPD
- Administradores da plataforma **não** leem pedidos, clientes nem endereços de estabelecimentos reais.
- Cozinha e entregador recebem dados mínimos via RPC (entregador só vê as próprias entregas, sem histórico do cliente).
- Clientes têm registro de consentimento de marketing; exclusão de cliente exige permissão própria.

## Segredos
- O frontend só recebe a URL do projeto e a **chave publicável**.
- `SUPABASE_SERVICE_ROLE_KEY`, `MP_ACCESS_TOKEN`, `MP_WEBHOOK_SECRET` ficam apenas nos segredos das Edge Functions.
- Nenhuma senha ou chave administrativa no código. Admins da plataforma são registros em `platform_admins`, inseridos pelo proprietário.
- `.env*` no `.gitignore` (exceto `.env.example`, sem valores).

## Cobrança
- Valor sempre lido do banco; o navegador nunca define preço.
- Webhook: assinatura HMAC validada, pagamento consultado na API do Mercado Pago, ambiente (sandbox/produção) conferido,
  evento deduplicado, aplicação idempotente. Valor pago menor que o devido é recusado.
- O retorno do navegador após o checkout **não** libera nada.
- Estabelecimentos de teste só usam o provedor `simulator`; não há cobrança real em testes.

## Anti-abuso na loja
Limite de pedidos por telefone (`order_rate_limit_per_phone` a cada 10 min), validação de horário, zona, pedido mínimo,
estoque e cupom (com bloqueio de linha) no servidor.

## Cabeçalhos HTTP (Vercel)
`X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options: DENY`, `Permissions-Policy`.

`Content-Security-Policy-Report-Only` (pente-fino S3, branch `fix/s3-csp-report-only`, **só relata, não bloqueia**):
scripts só do próprio site, sem `eval`; conexões só com o site e o Supabase do projeto (`https` e `wss`); imagens do
site, `data:`, `blob:` e do Storage do Supabase; estilos do site e em linha (impressão e componentes); `object-src
'none'`, `base-uri` e `form-action` restritos. Detalhes, testes e passos para virar bloqueio em
`docs/PENTE_FINO_FASE2_S3.md`.

## Pontos a revisar no ambiente real
- Rodar `get_advisors` (segurança e desempenho) do Supabase após aplicar as migrations.
- Ativar proteção contra senhas vazadas e confirmação de e-mail no Auth.
- Políticas do Storage só são criadas quando o schema `storage` existe; testar upload real.

## Despacho em Lote
- `delivery_runs` com RLS; escrita só por funções `security definer` que checam loja e permissão (`deliveries.manage` para a loja, `deliveries.update_own` para o entregador). Chaves compostas `(tenant_id, id)`.
- Entregador vê só as próprias saídas, com dados mínimos de cada parada; uma loja nunca lê saídas de outra (test:db e E2E).
- O código e o QR do talão não levam dados pessoais (só a loja e `número-dígito`). Não são mecanismo de segurança: o banco só aceita códigos da saída em montagem do próprio entregador. O QR **não** confirma entrega.
- Confirmação da saída tudo ou nada, com bloqueio de linha (clique repetido não duplica).
- Pendências conhecidas: sem trilha de auditoria própria do lote (planejada: eventos do lote); recusas "não encontrado" (P0002) chegam como HTTP 500 pela API (padrão antigo; a tela valida antes; funções novas devem responder 4xx).

## CONNECT CRM
- **Acesso ao módulo:**
  - só com o recurso `crm` (PRO e MASTER) e a permissão da ação, conferidos no banco por `private.require_can`;
  - as funções `crm_*` são `security definer` com `search_path` vazio e sem acesso para `anon`.
- **Isolamento:** chaves compostas `(tenant_id, id)` em campanhas, cupons e interações impedem apontar registros de outra loja. O E2E chama cada RPC com ids de outra loja e confirma a recusa.
- **Histórico de compras:** só com `crm.history`; sem ela, o perfil não traz pedidos nem produtos.
- **Exportação:** com `crm.export`, registrada em `audit_logs` só com tipo e quantidade de linhas; o CSV neutraliza fórmulas (`=`, `+`, `-`, `@`).
- **Auditoria:** campanhas e critérios têm o gatilho `audit_row`.
- **LGPD:**
  - mensagens de marketing só para quem autorizou (`marketing_consent`), e o texto das conversas não é guardado;
  - exclusão pelo perfil com `erase_customer`.
- **Pendência:** a autorização de marketing ainda é marcada pela equipe; não há opt-in na vitrine.

## Contas a pagar
- **Acesso:** recurso `financial_management` (todos os planos) e permissão `payables.*`, conferidos no banco por `private.require_can`. As funções são `security definer` com `search_path` vazio e sem acesso para `anon`.
- **Sem escrita direta:** as 3 tabelas só têm política de leitura. A baixa e a reabertura gravam em `financial_transactions` pela função, com o autor (`created_by`/`paid_by`).
- **Isolamento:** FKs compostas `(tenant_id, id)`. Regra, pessoa ou conta de outra loja é recusada (PT404/42501), o que está coberto no `test:db` e no E2E.
- **Dados pessoais:** só o nome de quem recebe. Quando há vínculo, o nome vem do cadastro da equipe. Sem CPF, documento ou dados bancários.
- **Baixa dupla:** a conta é travada (`for update`) antes de conferir a situação, e uma conta já paga é recusada.
- **Auditoria:** `audit_row` em regras, pessoas, contas e na configuração do aviso antecipado (`payables_settings`, 0041).
- **Aviso antecipado e atualização automática:** a configuração só é lida com `payables.view` e só muda com `payables.manage`. A atualização automática dos lembretes é só leitura (`stable`, por GET), sem nenhuma escrita, o que o E2E confere.

## Programa de pontos
- **Acesso:** só com o recurso `crm` (PRO e MASTER) e a permissão da ação (`loyalty.*`), conferidos no banco por `private.require_can`. As funções são `security definer` com `search_path` vazio e sem acesso para `anon`.
- **Sem escrita direta:** as tabelas só têm política de leitura. `authenticated` não tem INSERT, UPDATE nem DELETE; o E2E confirma que gravar direto no livro-razão é recusado.
- **Saldo:** o resgate trava o cliente antes de conferir o saldo, o que impede gastar o mesmo saldo duas vezes. O ajuste não deixa o saldo negativo.
- **Cupom:** uso único, com validade e pedido mínimo do prêmio. Desfazer o resgate desativa o cupom, e não é possível desfazer depois que ele foi usado.
- **Isolamento:** FKs compostas `(tenant_id, id)`. O E2E chama as funções com ids de outra loja e confirma a recusa.
- **Auditoria:** a regra e os prêmios têm `audit_row`. Cada lançamento guarda o autor.
- **Pendência:** o código do cupom não fica preso ao cliente.

## ORDENA Comandas (0042)
- **Acesso:** recurso `order_management` (todos os planos) e permissões `tables.view` / `tables.create` / `tables.manage`, conferidas no banco por `private.require_can`. Comanda de outra loja responde "não encontrada" (P0002), sem revelar que existe.
- **Papel Garçom:** só `tables.view` e `tables.create`; não fecha conta, não troca de mesa, não escolhe outro responsável e não vê financeiro, clientes, relatórios, equipe ou configurações (testado em `99_comandas.sql` e no E2E). É diferente do cargo "Garçom" do Contas a pagar, que não dá acesso ao painel.
- **Dados pessoais:** o telefone do cliente só sai em `table_session_detail` para quem tem `customers.view`; quadro, histórico e linha do tempo nunca levam telefone. O telefone só liga a comanda a um cliente já cadastrado; não cria cadastro.
- **Escrita:** `table_sessions` e `table_session_events` não têm escrita direta (só funções `security definer` com `search_path` vazio, sem `anon`). `dining_tables` e `dining_sectors` são gravados por RLS com `tables.manage`; mesa não tem DELETE direto (só `delete_dining_table`, e só sem histórico). Tipo e número da comanda são imutáveis.
- **Isolamento:** chaves estrangeiras compostas `(tenant_id, id)` em setor, cliente, responsável e eventos; gatilho que impede trocar `tenant_id` nas tabelas novas.

## Reservas de Mesa (0043)
- **Acesso:** as mesmas permissões das mesas, conferidas no banco. Ver com `tables.view`; criar, editar, sentar e cancelar com `tables.create`; configurar com `tables.manage`. Reserva de outra loja responde "não encontrada" (P0002). Nenhuma permissão nova.
- **Dados pessoais:** telefone e e-mail do cliente só saem em `reservations_day` para quem tem `customers.view`. A leitura direta da tabela exige `tables.view` **e** `customers.view` (RLS). O garçom vê nome, pessoas, mesa e observação. Reservas não vão para `audit_logs`, para o contato não ser copiado.
- **Escrita:** só pelas funções `security definer` com `search_path` vazio e sem `anon`. Nenhuma escrita direta, nem do proprietário.
- **Conflito:** um gatilho com *advisory lock* por loja impede duas reservas confirmadas sobrepostas na mesma mesa, inclusive em gravações simultâneas.
- **Sem envio automático:** nenhum e-mail ou WhatsApp é enviado. O link `wa.me` só é aberto se a equipe quiser.

## Conta e pagamento das comandas (0044)
- **Acesso:** ver a conta (consumo, taxa, total, pago, saldo e pré-conta) com `tables.view`; registrar pagamento, desconto, taxa da conta, estorno, fechar e configurar a taxa da loja com `tables.manage`. Nenhuma permissão nova; o Garçom e o Atendente não recebem nada financeiro.
- **Dados:** `table_bill` só devolve a lista de pagamentos a quem tem `tables.manage` e nunca devolve telefone. Pagamentos não têm leitura para o Garçom (RLS).
- **Escrita:** só pelas funções `security definer` com `search_path` vazio e sem `anon`. Os valores (taxa, desconto, divisão, itens, troco e saldo) são recalculados no servidor; a tela só sugere.
- **Trilha:** desconto, estorno e fechamento com saldo exigem motivo e guardam quem fez e quando, na comanda e na linha do tempo.
- **Financeiro:** uma receita por pagamento (índice único), estorno cancela a receita; o gatilho antigo só é desviado dentro do fechamento da conta, então delivery e balcão seguem iguais.
- **Sem integração simulada:** Pix, cartão e dinheiro são registros manuais; nenhuma cobrança, PIX automático ou chamada a banco.
- **Isolamento:** FKs compostas `(tenant_id, id)` em pagamentos, itens e receitas; item de outra comanda é recusado (P0002).

## Transferências e correções das comandas (0045)
- **Acesso:** trocar a comanda de lugar, mover itens e corrigir/remover itens só com `tables.manage` (Gerente/Proprietário). Garçom, Atendente e Cozinha recebem 42501; pessoa de outra loja recebe P0002 (a comanda/item "não existe"). Nenhuma permissão nova.
- **Escrita:** só pelas funções `security definer` com `search_path` vazio, sem `anon`; nada de escrita direta em `orders`/`order_items` pelo navegador. Auxiliares privados sem `execute` para `authenticated`.
- **Regras no servidor:** comanda aberta, rodada não paga nem cancelada, quantidade nunca abaixo do já pago por itens, conta nunca menor que o já pago, motivo obrigatório na correção (3–200) e opcional nas transferências.
- **Concorrência:** `FOR UPDATE` em comandas (origem e destino em ordem fixa), pedidos e itens; `pg_advisory_xact_lock` por loja para os cartões de comanda (o mesmo do `open_tab`).
- **Trilha:** cada mudança gera evento com quem fez, quando, origem, destino, itens, valores e motivo; o cancelamento de rodada também entra no histórico do pedido.
- **Financeiro:** nada é gravado; só rodadas não pagas mudam, então nenhuma receita é criada ou duplicada.
- **Isolamento:** destino buscado só na loja da comanda; item de outra comanda/loja é recusado (P0002).

## Cozinha e impressão das comandas (0046)
- **Acesso:** imprimir para a cozinha e marcar "Entregue ao cliente" com `tables.create` (Garçom, Atendente, Gerente,
  Proprietário); ver a situação das rodadas com `tables.view`. Cozinha recebe 42501; pessoa de outra loja recebe P0002.
  Nenhuma permissão nova.
- **Dados no papel:** o retorno de `kitchen_print_rounds` só traz mesa/comanda, rodada, nomes da equipe, primeiro nome do
  cliente, pessoas e itens; nunca telefone, sobrenome, endereço, preço ou total. O Garçom continua sem Financeiro e sem
  contato de clientes.
- **Escrita:** `table_round_prints` só recebe linhas pelas funções e gatilhos `security definer` (sem INSERT/UPDATE/DELETE
  para `authenticated`, sem acesso para `anon`); RLS por loja com `tables.view`.
- **Concorrência:** `kitchen_print_rounds` trava a comanda (`FOR UPDATE`, o mesmo `lock_table_session` das outras ações) e
  `order_id` é único em `table_round_prints`: a mesma rodada nunca é registrada duas vezes como impressa.
- **Trilha:** `kitchen_printed` (quem imprimiu, rodadas, reimpressão) e `round_served` (quem entregou, rodada, pedido)
  na linha do tempo; a entrega também segue no histórico de status do pedido.
- **Regras inalteradas:** a transição de status continua pronta → entregue; Financeiro, estoque e fila da cozinha não mudam.

## Pente-fino, fase 1 (0051, branch `fix/pente-fino-fase-1`, ainda não publicado)
- **Papéis personalizados (S4):**
  - quem não é proprietário só concede permissões que também tem, tanto no `set_role_permissions` quanto no INSERT
    direto em `role_permissions` (código 42501);
  - manter ou retirar permissões continua livre;
  - o proprietário segue sem restrição.
- **CORS das Edge Functions:**
  - a regra fica em `_shared/origins.ts`;
  - sem `APP_ORIGINS`, o CORS passa a se limitar à origem de `APP_URL` (antes era `*`);
  - itens inválidos são ignorados, com aviso no log;
  - vale quando as funções forem reimplantadas.
- **Senhas vazadas:** a mensagem própria está pronta no app. Ativar exige autorização: Authentication → Attack
  Protection. Passos em [PENTE_FINO_FASE1.md](PENTE_FINO_FASE1.md).
- **Estoque:** a confirmação trava os produtos do pedido (`FOR UPDATE`, em ordem de id). Duas confirmações
  simultâneas da última unidade não deixam mais o estoque negativo.
