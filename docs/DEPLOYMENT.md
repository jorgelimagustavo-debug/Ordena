# Implantação

## 1. Supabase
**Recomendado: um projeto novo** (o "Projeto 02" tem o protótipo MJ Food Connect com `profiles` incompatível).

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
supabase secrets set MP_ENV=sandbox APP_URL=https://<app> APP_ORIGINS=https://<app>
```
`MP_ACCESS_TOKEN` e `MP_WEBHOOK_SECRET`: cadastre pelo painel (Edge Functions → Secrets), não pelo chat.

Depois:
- Auth → URL Configuration: Site URL = `https://<app>`; Redirect URLs: `https://<app>/**`.
- Auth: confirmação de e-mail e SMTP próprio (o SMTP padrão tem limite baixo).
- Conferir o agendamento: `select jobname, schedule from cron.job;` deve listar `ordena_process_subscriptions` (a migration ativa o pg_cron quando disponível).
- Definir o proprietário da plataforma (SQL Editor, com o e-mail dele):
  ```sql
  insert into public.platform_admins(user_id, role)
  select id, 'platform_owner' from auth.users where email = '<email-do-proprietario>';
  ```

## 2. Vercel
Projeto com framework Vite, build `npm run build`, saída `dist`. Variáveis:
`VITE_SUPABASE_URL` e `VITE_SUPABASE_PUBLISHABLE_KEY` (Production e Preview).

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
