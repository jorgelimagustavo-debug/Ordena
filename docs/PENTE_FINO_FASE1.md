# Pente-fino: fase 1 (núcleo operacional e segurança)

Branch `fix/pente-fino-fase-1`, criado a partir do `main` (`d86ae90`). **Nada foi publicado**: a migration 0051 não foi
aplicada em produção, as Edge Functions não foram reimplantadas e nenhuma configuração foi alterada.

## Etapa 1: núcleo operacional

### B1. Financeiro no dia da loja
**Problema:** o lançamento de venda (pedido pago e pagamento de conta de mesa) usava `current_date`, que no Supabase
está em UTC. Entre 21h e 0h de Brasília, a venda caía no dia seguinte.

**Correção (0051):** `private.order_payment_to_finance()` e `private.add_table_payment(...)` passam a usar
`private.tenant_today(tenant)`, que segue `tenants.timezone` e usa America/Sao_Paulo como padrão. As telas já usavam
o fuso da loja.

**Não muda:** lançamentos antigos gravados com a data errada não são reescritos (regra de não mexer em dados).

### B2. Fila de pedidos acima de 200
**Problema:** a aba "Em andamento" buscava do **mais antigo** para o mais novo, com limite de 200. Com 200 pedidos
esquecidos em aberto, nenhum pedido novo aparecia. A consulta dos pendentes (que dispara o alerta sonoro) não tinha
ordenação.

**Correção (frontend):**
- A fila busca os **200 mais recentes** e mostra do mais antigo para o mais novo, mantendo a ordem de chegada. O mesmo
  vale para a consulta dos pendentes e para o Radar (`useRadar`, 500 mais recentes).
- Contagem no servidor (`count: exact, head`) do total em andamento e dos pedidos **de dias anteriores**, conforme o
  fuso da loja.
- Aviso: "N pedidos continuam em andamento desde dias anteriores", com o botão **Ver pedidos antigos**, que mostra só
  esses pedidos, do mais antigo para o mais novo, para finalizar ou cancelar. Quando a lista corta pedidos, aparece
  também: "Mostrando os 200 pedidos mais recentes. X ficaram de fora".
- Regras puras em `src/lib/orderQueue.ts` (`QUEUE_LIMIT`, `queueOldestFirst`, `queueNotice`).

### B3/B4. Estoque com venda simultânea
**Problemas:**
- B4: a conferência de estoque olhava **linha por linha**. Duas linhas de 2 unidades passavam com estoque 3.
- B3: duas confirmações simultâneas da última unidade liam o mesmo estoque, e o estoque ficava negativo.

**Correção (0051):**
- `private.price_order`: soma as linhas do mesmo produto antes de comparar com o estoque. Vale para a vitrine, o
  orçamento público e o pedido manual. A mensagem continua a mesma.
- Gatilho `private.orders_stock()` (baixa na transição pending→confirmed, só com `inventory_management`):
  1. trava as linhas dos produtos do pedido com `SELECT … FOR UPDATE`, **em ordem de id**, para evitar deadlock;
  2. soma por produto e recusa se faltar estoque: "Estoque insuficiente para X: disponível D, no pedido P. Ajuste o
     estoque ou o pedido antes de confirmar." (código 22023). O pedido continua `pending`;
  3. só então grava os movimentos `sale`, como antes.
- A devolução no cancelamento e as lojas sem gestão de estoque no plano não mudam.

## Etapa 2: segurança

### S4. Escalada de permissões em papéis personalizados
**Problema:** quem tinha `roles.manage` podia dar a si mesmo (ou a qualquer papel) permissões que não tinha, como
`financial.view` ou `subscription.manage`.

**Correção (0051):**
- `public.set_role_permissions` recusa, com o código 42501, qualquer permissão **nova** que o chamador não tenha.
- O proprietário continua podendo tudo.
- Manter ou retirar permissões que o papel já tinha continua permitido.
- A policy `role_permissions_write` (INSERT direto) exige o mesmo.

### APP_ORIGINS (CORS das Edge Functions)
Regra extraída para `supabase/functions/_shared/origins.ts`, que é puro e tem teste no vitest:
- normaliza barra final, caminho, espaços e maiúsculas, e descarta itens inválidos, com aviso no log;
- **sem APP_ORIGINS:** passa a limitar à origem de `APP_URL`. Antes, liberava qualquer origem (`*`);
- sem nenhum dos dois, ou com `*` explícito, continua liberando qualquer origem, agora com aviso no log;
- vale para as Edge Functions **quando forem reimplantadas**. Hoje elas estão em produção com o código antigo.

**Conferência em produção (sem alterar):** o valor documentado em `docs/PROGRESS.md` é
`https://ordenaapp.com.br,https://www.ordenaapp.com.br,https://ordena-eosin.vercel.app`. Ele está correto e o teste
cobre exatamente esse valor. O valor real é um secret: só dá para ver no painel (Edge Functions → Secrets mostra
apenas o hash) ou testando as respostas:

```bash
curl -s -o /dev/null -D - -X OPTIONS -H 'Origin: https://ordenaapp.com.br' https://rwxxbsijionspnocilat.supabase.co/functions/v1/staff-invite | grep -i access-control-allow-origin
```
```bash
curl -s -o /dev/null -D - -X OPTIONS -H 'Origin: https://exemplo-invalido.test' https://rwxxbsijionspnocilat.supabase.co/functions/v1/staff-invite | grep -i access-control-allow-origin
```

O primeiro deve devolver a própria origem. O segundo deve devolver `https://ordenaapp.com.br` (nunca `*` nem a
origem inválida).

### Proteção contra senhas vazadas (preparada, **não ativada**)
**No app:** quando a proteção estiver ligada, o Supabase Auth recusa senhas vazadas com `weak_password` e
`reasons: ['pwned']`. O app passa a mostrar: "Esta senha já apareceu em vazamentos de dados de outros sites. Por
segurança, escolha uma senha diferente." (`translateAuthError`, com testes). Cadastro e redefinição de senha já
exibem esse erro.

**Para ativar** (exige autorização separada, porque altera configuração do Supabase Auth):
1. Painel do Supabase → projeto `rwxxbsijionspnocilat` → **Authentication → Attack Protection** (em versões
   antigas: Providers → Email → Password security).
2. Ligar **Prevent use of leaked passwords**. Segundo a documentação, o recurso consulta o HaveIBeenPwned e está
   disponível a partir do plano Pro. No plano free, a opção aparece bloqueada.
3. Opcional, no mesmo lugar: tamanho mínimo 8 (o app já exige) e exigência de letras e números.
4. Testar com uma conta `@t.local` descartável: cadastrar com uma senha sabidamente vazada (ex. `Password123`) deve
   mostrar a mensagem acima. Contas existentes não são afetadas até trocarem a senha.

### Numeração das migrations
Ver [MIGRATIONS.md](MIGRATIONS.md). Resumo:
- a versão do arquivo é um contador (dia seguinte à maior versão), e não a data de hoje;
- 0048–0050 ficam reservadas ao NEXA;
- `node scripts/new-migration.mjs` gera o próximo nome;
- o vitest acusa número ou versão fora de ordem e colisão com as reservas.

Também foi registrado que **`supabase db push` não deve ser usado** neste projeto: as versões dos arquivos da 0017 em
diante não batem com as registradas em produção.

## Testes
- `supabase/tests/99_pente_fino_fase1.sql` (36 asserções):
  - B4: linhas somadas, incluindo o orçamento público.
  - B3: sequencial (recusa, pedido continua pendente, cancelar devolve, confirmar depois funciona) e plano sem
    estoque inalterado.
  - **Concorrência real:** duas conexões `dblink`. A segunda fica parada esperando a trava (`wait_event_type =
    Lock`); quando a primeira grava, a segunda é recusada. Resultado: uma única baixa, estoque 0, nunca −1.
  - Sem deadlock: pedidos [X,Y] e [Y,X] confirmados ao mesmo tempo.
  - B1:
    - lojas em UTC+14, UTC−12 e São Paulo, com a sessão em UTC, em São Paulo e num fuso contrário ao da loja;
    - pedido pago e pagamento de mesa;
    - uma asserção garante que o teste distingue o erro antigo a qualquer hora do dia.
  - S4: escalada pelo RPC e por INSERT direto, manter e retirar permissões, proprietário, outra loja.
- vitest:
  - `orderQueue.test.ts`: fila com 260 pedidos (a consulta antiga escondia os de hoje; a nova traz todos) e avisos;
  - `origins.test.ts`;
  - `authFlow.test.ts` (senha vazada);
  - `migrations.test.ts`.
- `scripts/ui-mock/fila.mjs`: app compilado com um PostgREST simulado (eq, in, lt, order, limit, count). Cenários:
  260 pedidos em andamento (230 de ontem e 30 de hoje), no computador e no celular, e uma fila normal.

## Riscos remanescentes
- **Ordem de publicação com o NEXA:** a 0051 não depende das 0048–0050 e pode entrar antes ou depois delas. Publicar
  uma por vez, pelo nome.
- **`crm_save_customer`** ainda usa `current_date` para validar a data de nascimento: no máximo um dia de diferença,
  perto da meia-noite. Fora do escopo desta fase.
- **Lançamentos financeiros antigos** com a data UTC continuam como estão.
- **Estoque:** a trava acontece na confirmação. Dois pedidos *pendentes* da última unidade podem coexistir, como antes.
  O segundo só é recusado ao confirmar, com mensagem clara. Reservar estoque no momento do pedido é outra decisão de
  produto.
- **A fila mostra no máximo 200 pedidos por vez.** Acima disso, os mais antigos só aparecem em "Ver pedidos antigos",
  e há aviso na tela.
- **APP_ORIGINS** só passa a valer quando as Edge Functions forem reimplantadas (ação de publicação, sujeita a
  autorização).
- **Senhas vazadas** continuam desligadas até a autorização. Pode exigir o plano Pro do Supabase.
- **Versões das migrations 0017–0047** continuam divergentes das registradas em produção (documentado; alinhar é uma
  tarefa à parte).
