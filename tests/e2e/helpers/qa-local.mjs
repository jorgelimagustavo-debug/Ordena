#!/usr/bin/env node
// Provisiona e limpa contas/lojas de QA SOMENTE no Supabase local (supabase start). Produção nunca passa por aqui:
// lá o provisionamento e a exclusão protegida continuam no procedimento de publicação (docs/TESTES no README de tests/e2e).
//
// Variáveis (nada disso vai para o git):
//   LOCAL_SUPABASE_URL                 ex.: http://127.0.0.1:54321  (só localhost/127.0.0.1)
//   LOCAL_SUPABASE_PUBLISHABLE_KEY     chave pública do stack local (supabase status)
//   LOCAL_DB_URL                       conexão do Postgres local (supabase status), só localhost/127.0.0.1
//   QA_DIR                             pasta FORA do repositório onde ficam os JSON {email,password} (permissão 600)
//
// Uso:
//   node tests/e2e/helpers/qa-local.mjs provision <sufixo>   → cria qa.dsh.o<sufixo>@ordena.test e a loja qa-dsh-o<sufixo> (plano pro, ou QA_PLAN=basic|master; is_test)
//   node tests/e2e/helpers/qa-local.mjs cleanup              → apaga lojas qa-* e contas *@ordena.test do banco LOCAL
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { createClient } from '@supabase/supabase-js'

const LOCAL = /^(https?|postgres(ql)?):\/\/([^@/]*@)?(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/
const die = (m) => { console.error('ABORTADO:', m); process.exit(2) }
const need = (k) => process.env[k] || die(`defina ${k}`)
const [cmd, suffix] = process.argv.slice(2)

const dbUrl = need('LOCAL_DB_URL')
if (!LOCAL.test(dbUrl)) die('LOCAL_DB_URL precisa ser localhost/127.0.0.1 (este script nunca toca produção)')
const psql = (sql) => execFileSync('psql', [dbUrl, '-v', 'ON_ERROR_STOP=1', '-Atc', sql]).toString().trim()

if (cmd === 'provision') {
  if (!/^[a-z0-9]{1,8}$/.test(suffix ?? '')) die('sufixo: 1 a 8 letras minúsculas ou números')
  const url = need('LOCAL_SUPABASE_URL'); const key = need('LOCAL_SUPABASE_PUBLISHABLE_KEY')
  if (!LOCAL.test(url)) die('LOCAL_SUPABASE_URL precisa ser localhost/127.0.0.1')
  if (/^sb_secret_/.test(key)) die('use a chave pública (publishable), não a secreta')
  const dir = path.resolve(need('QA_DIR'))
  const repo = path.resolve(new URL('../../..', import.meta.url).pathname)
  if (dir === repo || dir.startsWith(repo + path.sep)) die('QA_DIR precisa ficar fora do repositório')
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  const id = `o${suffix}`
  const email = `qa.dsh.${id}@ordena.test`
  const password = 'Qa-' + crypto.randomBytes(12).toString('base64url')
  const c = createClient(url, key, { auth: { persistSession: false } })
  const r = await c.auth.signUp({ email, password, options: { data: { full_name: 'Dono QA Local' } } })
  if (r.error) die(`cadastro local: ${r.error.message}`)
  const uid = r.data.user?.id
  if (!uid || !/^[0-9a-f-]{36}$/.test(uid)) die('cadastro local sem id de usuário')
  const slug = `qa-dsh-${id}`
  const plan = process.env.QA_PLAN ?? 'pro'
  if (!['basic', 'pro', 'master'].includes(plan)) die(`QA_PLAN inválido: ${plan}`)
  psql(`select private.provision_tenant('QA Local ${id.toUpperCase()}', '${slug}', '${uid}', '${plan}', null, true)`)
  const file = path.join(dir, `qa-dsh-${id}.json`)
  fs.writeFileSync(file, JSON.stringify({ email, password }), { mode: 0o600 })
  console.log(`QA_SLUG=${slug}`)
  console.log(`QA_OWNER_FILE=${file}`)
} else if (cmd === 'cleanup') {
  // mesma ideia da exclusão protegida de produção, mas só no banco local e só com o que é de QA
  const out = psql(`do $$
declare ids uuid[]; uids uuid[];
begin
  select coalesce(array_agg(id), '{}') into ids from public.tenants where slug ~ '^(qa|teste)-' and is_test;
  if '2ea6de69-6406-473a-b9bf-fef3956b01e7' = any(ids) then raise exception 'morge na lista'; end if;
  select coalesce(array_agg(id), '{}') into uids from auth.users where email ~ '@ordena\\.test$';
  if exists (select 1 from public.tenant_users where tenant_id = any(ids) and not (user_id = any(uids))) then raise exception 'loja QA com membro não QA'; end if;
  delete from public.storage_assets where tenant_id = any(ids);
  delete from private.ai_calls where tenant_id = any(ids);
  delete from public.tenants where id = any(ids);
  delete from public.audit_logs where tenant_id = any(ids);
  delete from auth.users where id = any(uids);
end $$;
select (select count(*) from public.tenants where slug ~ '^(qa|teste)-') || ' lojas QA, ' || (select count(*) from auth.users where email ~ '@ordena\\.test$') || ' contas QA restantes'`)
  console.log(out)
} else {
  die('uso: qa-local.mjs provision <sufixo> | cleanup')
}
