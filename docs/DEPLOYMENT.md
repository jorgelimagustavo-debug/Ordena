# Implantação

## 1. Supabase
Projeto em uso: **`rwxxbsijionspnocilat`** (ORDENA, sa-east-1), separado do "Projeto 02" (protótipo MJ Food Connect).
Em produção, as migrations são aplicadas uma por vez, pelo nome (`apply_migration` do MCP). Da 0017 em diante, as
versões dos arquivos **não** batem com as registradas no projeto. Por isso, **não use `supabase db push` neste projeto**:
ele reaplicaria da 0017 em diante. Para criar uma migration nova, use `node scripts/new-migration.mjs <nome>`, e não
`supabase migration new`. Detalhes e reservas em [MIGRATIONS.md](MIGRATIONS.md).
Para recriar do zero **em outro projeto, vazio** (onde não há nada registrado e a ordem dos arquivos vale):

```bash
supabase link --project-ref <ref-do-projeto-novo>
```
```bash
supabase db push
```
```bash
supabase functions deploy billing-checkout staff-invite admin-test-users
```
```bash
supabase functions deploy mercadopago-webhook --no-verify-jwt
```
```bash
supabase secrets set MP_ENV=sandbox APP_URL=https://ordenaapp.com.br APP_ORIGINS=https://ordenaapp.com.br,https://www.ordenaapp.com.br,https://ordena-eosin.vercel.app
```
`MP_ACCESS_TOKEN` e `MP_WEBHOOK_SECRET`: cadastre pelo painel (Edge Functions → Secrets), não pelo chat.

Depois:
- Auth → URL Configuration: Site URL = `https://ordenaapp.com.br`; Redirect URLs: `https://ordenaapp.com.br/**` e `https://ordena-eosin.vercel.app/**`.
- Auth: confirmação de e-mail e SMTP próprio (o SMTP padrão tem limite baixo).
- Conferir o agendamento: `select jobname, schedule from cron.job;` deve listar `ordena_process_subscriptions` (a migration ativa o pg_cron quando disponível).
- Definir o proprietário da plataforma (SQL Editor, com o e-mail dele):
  ```sql
  insert into public.platform_admins(user_id, role)
  select id, 'platform_owner' from auth.users where email = '<email-do-proprietario>';
  ```

## 2. Vercel
Projeto **`ordena`** (`prj_Q8FQrNF3zo7Iyl5e2rKGnOfrxwK5`, time MJ SITES) já criado: Vite, `npm ci`, `npm run build`, saída `dist`,
com `VITE_SUPABASE_URL` e `VITE_SUPABASE_PUBLISHABLE_KEY` (chaves públicas) em Production/Preview/Development.
Opcional, análise de uso (PostHog, `src/lib/analytics.ts`): `VITE_POSTHOG_KEY` (chave pública do projeto, `phc_...`)
e `VITE_POSTHOG_HOST` (padrão `https://us.i.posthog.com`; `https://eu.i.posthog.com` para a nuvem da UE). Sem a chave, nada é
carregado nem enviado. Defina só em **Production** (prévias e desenvolvimento ficam sem análise) e só depois de atualizar a
Política de Privacidade (seção 5 de `src/pages/public/Legal.tsx`) e `docs/LGPD.md`. Variável `VITE_*` entra no build: depois
de criar ou mudar, é preciso um novo deploy.
Falta conectar o repositório GitHub (Settings → Git) para os deploys automáticos. Depois do primeiro deploy,
usar a URL de produção em `APP_URL`/`APP_ORIGINS` (secrets das Edge Functions) e em Auth → URL Configuration.

## 3. Testes locais
```bash
npm install
```
```bash
npm run typecheck && npm test && npm run build
```
```bash
npm run test:db
```
(`test:db` usa Postgres 16 local em `/usr/lib/postgresql/16/bin`.)

Ponta a ponta contra um Supabase de homologação (nunca produção com clientes):
```bash
QA_USERS_FILE=/caminho/fora-do-repo/qa-users.json npm run test:e2e:remote
```
```bash
QA_USERS_FILE=/caminho/fora-do-repo/qa-users.json npm run test:e2e:ops
```

## 4. Antes de abrir para clientes
1. Rodar `supabase/scripts/remove_qa_data.sql` (remove contas e estabelecimentos de QA, com prévia e travas).
2. Auth: ativar proteção contra senhas vazadas, SMTP próprio, Site URL/Redirect URLs com o domínio final.
3. Trocar `MP_ENV` para `production` só depois do sandbox validado, com o token de produção.

## 5. Publicação de etapas (procedimento padrão)
1. Validar no `fase-h-wip`: typecheck, vitest, `test:db`, bateria E2E (16 suítes, incluindo `e2e-dispatch.mjs`) local e na prévia da Vercel.
2. Backup `git bundle` fora do repositório e avanço do `main` por fast-forward (a Vercel publica a partir do `main`).
3. Migrações: só aditivas, aplicadas antes do código que as usa, com rollback testado localmente e hashes de funções, políticas e gatilhos existentes conferidos.
4. Em produção: bateria completa e prévia de links; depois backup e remoção das contas/lojas de QA (0 restante) e morge-check (hashes da morge, planos e permissões).
5. Despacho em Lote: as próximas etapas (0037 em diante) seguem este roteiro, uma por vez, cada uma com aprovação antes do `main`. Ver `DESPACHO_EM_LOTE.md`.

## 6. CONNECT CRM (quando aprovado)
1. Retrato do banco e backup `git bundle`, como nas etapas anteriores.
2. Aplicar a migração 0038 em produção. Ela é aditiva: a morge fica fora das permissões novas, e planos e direitos não mudam.
3. Fazer o fast-forward do `main`; a Vercel publica.
4. Em produção, só checagens de leitura (bundle, navegador, retrato final), salvo autorização para testes com dados.
5. A validação funcional fica no `e2e-crm.mjs`, que só roda contra o Supabase local:
   ```bash
   ENV_FILE=local.env LOCAL_DB_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres BASE_URL=http://127.0.0.1:3000 QA_OWNER_FILE=… QA_OTHER_FILE=… QA_OTHER_SLUG=… QA_BASIC_FILE=… QA_BASIC_SLUG=… QA_ATTENDANT_FILE=… QA_LIMITED_FILE=… node scripts/e2e-crm.mjs <slug-qa> <pasta>
   ```
6. Lojas de QA locais: `QA_PLAN=basic` em `tests/e2e/helpers/qa-local.mjs provision` cria uma loja BASIC.

## 7. ORDENA Comandas, fase 1 (publicada em 19/12/2026)
1. Retrato do banco e backup `git bundle`, como nas etapas anteriores; na Vercel só `VITE_SUPABASE_URL` e `VITE_SUPABASE_PUBLISHABLE_KEY`.
2. Aplicar a migração 0042 em produção. Ela é aditiva; confere-se depois: objetos antigos com os mesmos hashes (exceto `table_board`, `table_session_detail` e `provision_tenant`, substituídas), papel Garçom só nas lojas reais que não são a morge (sem membros), morge e `teste-basic-d2b941` idênticas, planos inalterados.
3. Fast-forward do `main`; a Vercel publica.
4. Em produção, só checagens de leitura. A validação funcional fica no `e2e-comandas.mjs` (só Supabase local):
   ```bash
   QA_OWNER_FILE=… QA_MANAGER_FILE=… QA_WAITER_FILE=… QA_OTHER_FILE=… BASE_URL=http://127.0.0.1:3000 ENV_FILE=local.env node scripts/e2e-comandas.mjs <slug-qa> <slug-outra> <pasta>
   ```

## 8. Reservas de Mesa, fase 1.5 (publicada em 20/12/2026)
1. Tirar o retrato do banco e o backup `git bundle`. Na Vercel, conferir que só existem `VITE_SUPABASE_URL` e `VITE_SUPABASE_PUBLISHABLE_KEY` (PostHog e n8n desligados).
2. Aplicar a migração 0043 em produção. Ela é aditiva. Depois, conferir:
   - objetos antigos com os mesmos hashes, exceto `delete_dining_table` (substituída);
   - 2 tabelas novas, com RLS;
   - nenhuma linha nova (sem reservas e sem configuração);
   - morge e `teste-basic-d2b941` idênticas;
   - planos, preços, permissões e `tenant_settings` inalterados.
3. Fazer o fast-forward do `main`. A Vercel publica.
4. Em produção, rodar só checagens de leitura: as funções novas respondem 401 sem login e as tabelas novas recusam leitura anônima. A validação funcional fica no `e2e-reservas.mjs`, que roda só no Supabase local:
   ```bash
   QA_OWNER_FILE=… QA_WAITER_FILE=… QA_OTHER_FILE=… BASE_URL=http://127.0.0.1:3000 ENV_FILE=local.env node scripts/e2e-reservas.mjs <slug-qa> <slug-outra> <pasta>
   ```

## 9. Conta e pagamento, fase 2 (publicada em 20/12/2026)
1. Tirar o retrato do banco e o backup `git bundle`. Na Vercel, conferir que só existem `VITE_SUPABASE_URL` e `VITE_SUPABASE_PUBLISHABLE_KEY` (PostHog e n8n desligados).
2. Aplicar a migração 0044 em produção. Ela é aditiva. Depois, conferir:
   - objetos antigos com os mesmos hashes, exceto `close_table` e `private.order_payment_to_finance` (substituídas; comparar o md5 com o banco local do `test:db`);
   - 3 tabelas novas, com RLS, e vazias; colunas novas com os padrões (desconto 0, taxa da sessão nula);
   - check de eventos ampliado; nenhuma extensão nova;
   - morge e `teste-basic-d2b941` idênticas; planos, preços, permissões e `tenant_settings` inalterados.
3. Fazer o fast-forward do `main`. A Vercel publica.
4. Em produção, rodar só checagens de leitura: as 7 funções novas respondem 401 sem login e as 3 tabelas novas recusam leitura anônima. A validação funcional fica no `e2e-conta.mjs`, que roda só no Supabase local:
   ```bash
   QA_OWNER_FILE=… QA_WAITER_FILE=… QA_OTHER_FILE=… BASE_URL=http://127.0.0.1:3000 ENV_FILE=local.env node scripts/e2e-conta.mjs <slug-qa> <slug-outra> <pasta>
   ```
