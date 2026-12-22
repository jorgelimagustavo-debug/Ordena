// Simulação do convite de funcionário com o código REAL da Edge Function staff-invite, rodando em Node com um shim
// de Deno, um PostgREST mínimo sobre o Postgres local (todas as migrations, incluindo a 0052) e o Auth do Supabase
// SIMULADO (convite, consulta e exclusão de conta). Nenhum e-mail é enviado e nada toca o projeto real.
// Rodar: npm run test:invite
import http from 'node:http'
import crypto from 'node:crypto'
import { sql, lit } from '../billing-sim/db.mjs'

let fails = 0
const check = (n, c, extra = '') => { console.log(c ? '  ✔' : '  ✘', n, c ? '' : extra); if (!c) fails++ }

// ---------- trava: só o banco local descartável do test:db ----------
if (sql(`select current_database()`) !== 'ordena_test' || sql(`select count(*) from public.tenants where slug = 'morge' or id = '2ea6de69-6406-473a-b9bf-fef3956b01e7'`) !== 0) {
  console.error('ABORTADO: test:invite só roda no banco local descartável (dados reais detectados)'); process.exit(2)
}

// ---------- PostgREST + Auth mínimos ----------
const SERVICE_KEY = 'local-service-key', ANON_KEY = 'local-anon-key'
const auth = { invites: [], deletes: [], reuse: new Map(), failDelete: false }
const who = (req) => {
  const a = (req.headers.authorization ?? '').replace(/^Bearer /, '')
  if (a === SERVICE_KEY) return { role: 'service_role', uid: '' }
  if (a.startsWith('user:')) return { role: 'authenticated', uid: a.slice(5) }
  return { role: 'anon', uid: '' }
}
const arg = (v) => v === null ? 'null' : typeof v === 'object' ? `${lit(JSON.stringify(v))}::jsonb` : typeof v === 'number' || typeof v === 'boolean' ? String(v) : lit(v)
const userJson = (id) => sql(`select jsonb_build_object('id', id, 'email', email, 'aud', 'authenticated', 'role', 'authenticated', 'created_at', created_at) from auth.users where id = ${lit(id)}`)
const PORT = 54402
await new Promise((ok) => http.createServer(async (req, res) => {
  let body = ''; for await (const c of req) body += c
  const u = new URL(req.url, 'http://x'); const ctx = who(req)
  const send = (status, data) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)) }
  try {
    if (u.pathname === '/auth/v1/user') return ctx.uid ? send(200, userJson(ctx.uid)) : send(401, { code: 'bad_jwt', msg: 'invalid JWT' })
    if (u.pathname === '/auth/v1/invite' && req.method === 'POST') {
      if (ctx.role !== 'service_role') return send(403, { code: 'not_admin', msg: 'User not allowed' })
      const { email, data } = JSON.parse(body)
      auth.invites.push({ email, redirect: u.searchParams.get('redirect_to'), data })
      // como o Auth: conta nova é criada; e-mail de conta existente é recusado (salvo o caso "reaproveitado" simulado)
      if (auth.reuse.has(email)) return send(200, userJson(auth.reuse.get(email)))
      if (sql(`select count(*) from auth.users where lower(email) = lower(${lit(email)})`) > 0)
        return send(422, { code: 'email_exists', msg: 'A user with this email address has already been registered' })
      const id = sql(`insert into auth.users(email, raw_user_meta_data) values (${lit(email)}, ${lit(JSON.stringify(data ?? {}))}::jsonb) returning id`)
      return send(200, userJson(id))
    }
    const adm = /^\/auth\/v1\/admin\/users\/([0-9a-f-]{36})$/.exec(u.pathname)
    if (adm) {
      if (ctx.role !== 'service_role') return send(403, { code: 'not_admin', msg: 'User not allowed' })
      const exists = sql(`select count(*) from auth.users where id = ${lit(adm[1])}`) > 0
      if (!exists) return send(404, { code: 'user_not_found', msg: 'User not found' })
      if (req.method === 'GET') return send(200, userJson(adm[1]))
      if (req.method === 'DELETE') {
        auth.deletes.push(adm[1])
        if (auth.failDelete) return send(500, { code: 'unexpected_failure', msg: 'falha simulada' })
        sql(`delete from auth.users where id = ${lit(adm[1])}`)
        return send(200, {})
      }
    }
    const rpc = /^\/rest\/v1\/rpc\/(\w+)$/.exec(u.pathname)
    if (rpc) {
      const args = Object.entries(JSON.parse(body || '{}')).map(([k, v]) => `${k} => ${arg(v)}`).join(', ')
      const setof = sql(`select bool_or(proretset) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and proname = ${lit(rpc[1])}`)
      return send(200, setof === 't' ? sql(`select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) from public.${rpc[1]}(${args}) x`, ctx)
        : sql(`select to_jsonb(public.${rpc[1]}(${args}))`, ctx))
    }
    return send(404, { message: 'rota não simulada: ' + req.method + ' ' + u.pathname })
  } catch (e) { send(e.code === '42501' ? 403 : 400, { code: e.code, message: e.message, details: null, hint: null }) }
}).listen(PORT, ok))
Object.assign(process.env, { SUPABASE_URL: `http://127.0.0.1:${PORT}`, SUPABASE_ANON_KEY: ANON_KEY, SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY,
  APP_ORIGINS: 'https://ordenaapp.com.br', APP_URL: 'https://ordenaapp.com.br/' })
const logs = []; console.error = (...a) => logs.push(a.map(String).join(' '))

// ---------- código REAL da função ----------
let handlerFn
globalThis.Deno = { env: { get: (k) => process.env[k] }, serve: (h) => { handlerFn = h } }
await import(new URL('../../supabase/functions/staff-invite/index.ts', import.meta.url).href)
const invoke = async (uid, body, method = 'POST') => {
  const r = await handlerFn(new Request('http://fn/staff-invite', { method,
    headers: { 'content-type': 'application/json', origin: 'https://ordenaapp.com.br', ...(uid ? { authorization: `Bearer user:${uid}` } : {}) },
    body: method === 'POST' ? JSON.stringify(body) : undefined }))
  const text = await r.text()
  return { status: r.status, headers: r.headers, body: text ? JSON.parse(text) : null }
}

// ---------- dados: lojas de QA no banco local ----------
const tag = crypto.randomBytes(3).toString('hex')
const mkUser = (p) => sql(`with u as (insert into auth.users(email) values (${lit(`${p}.${tag}@t.local`)}) returning id, email) select jsonb_build_object('id', id, 'email', email) from u`)
const ownerA = mkUser('inv.dono.a'), ownerB = mkUser('inv.dono.b'), att = mkUser('inv.atend')
const A = sql(`select private.provision_tenant('QA Convite A', ${lit('qa-convite-a-' + tag)}, ${lit(ownerA.id)}, 'master', '41999990010', false)`)
const B = sql(`select private.provision_tenant('QA Convite B', ${lit('qa-convite-b-' + tag)}, ${lit(ownerB.id)}, 'pro', '41999990011', false)`)
const role = (t, key) => sql(`select id from public.roles where tenant_id = ${lit(t)} and key = ${lit(key)}`)
sql(`select public.add_member(${lit(A)}, ${lit(att.email)}, ${lit(role(A, 'attendant'))}, 'Atendente')`, { role: 'authenticated', uid: ownerA.id })
const roleA = role(A, 'attendant'), roleB = role(B, 'attendant')
const mail = (n) => `convidado.${n}.${tag}@t.local`
const userId = (email) => sql(`select id from auth.users where lower(email) = lower(${lit(email)})`)
const member = (t, email) => sql(`select count(*) from public.tenant_users tu join auth.users u on u.id = tu.user_id where tu.tenant_id = ${lit(t)} and u.email = ${lit(email)}`)
const slots = (t) => sql(`select count(*) from private.staff_invites where tenant_id = ${lit(t)}`)
const lastStatus = (t) => sql(`select status from private.staff_invites where tenant_id = ${lit(t)} order by created_at desc, finished_at desc nulls first limit 1`)

console.log('\n== 1. Convite novo, caminho feliz')
let r = await invoke(ownerA.id, { tenant_id: A, email: mail(1).toUpperCase(), role_id: roleA, display_name: 'Ana' })
check('200 com o membro criado', r.status === 200 && typeof r.body.member_id === 'string', JSON.stringify(r.body))
check('convite pedido ao Auth uma vez, e-mail em minúsculas, volta para /entrar', auth.invites.length === 1 && auth.invites[0].email === mail(1)
  && auth.invites[0].redirect === 'https://ordenaapp.com.br/entrar' && auth.invites[0].data.full_name === 'Ana')
check('conta vinculada à loja A (e só a ela)', member(A, mail(1)) === 1 && member(B, mail(1)) === 0)
check('reserva registrada como "linked"', slots(A) === 1 && lastStatus(A) === 'linked')
check('CORS da resposta só para a origem do app', r.headers.get('access-control-allow-origin') === 'https://ordenaapp.com.br')

console.log('\n== 2. Quem não pode convidar')
const before = auth.invites.length
r = await invoke(null, { tenant_id: A, email: mail('x'), role_id: roleA })
check('sem login: 401', r.status === 401)
r = await invoke(att.id, { tenant_id: A, email: mail('x'), role_id: roleA })
check('atendente (sem employees.manage): 403', r.status === 403)
r = await invoke(ownerB.id, { tenant_id: A, email: mail('x'), role_id: roleA })
check('dono de OUTRA loja: 403', r.status === 403)
r = await invoke(ownerA.id, { tenant_id: A, email: 'sem-arroba', role_id: roleA })
check('e-mail inválido: 400', r.status === 400)
check('nenhum convite enviado e nenhuma vaga gasta nesses casos', auth.invites.length === before && slots(A) === 1)

console.log('\n== 3. Vínculo falha depois do convite: a conta criada é desfeita')
r = await invoke(ownerA.id, { tenant_id: A, email: mail(2), role_id: roleB, display_name: 'Bruno' })   // papel de OUTRA loja
check('400 com o motivo do motor (papel inválido)', r.status === 400 && /Papel inválido/.test(r.body.error), JSON.stringify(r.body))
check('conta recém-criada foi apagada (sem órfã)', userId(mail(2)) === null && auth.deletes.length === 1)
check('reserva registrada como "rolled_back" e contando no limite', lastStatus(A) === 'rolled_back' && slots(A) === 2)
r = await invoke(ownerA.id, { tenant_id: A, email: mail(2), role_id: roleA, display_name: 'Bruno' })
check('o mesmo e-mail pode ser convidado de novo (antes dava 409)', r.status === 200 && member(A, mail(2)) === 1, JSON.stringify(r.body))

console.log('\n== 4. Conta que já existia nunca é apagada')
const old = mkUser('inv.antiga')
auth.reuse.set(old.email, old.id)                 // Auth devolve a conta existente (ex.: convite reenviado)
const delBefore = auth.deletes.length
r = await invoke(ownerA.id, { tenant_id: A, email: old.email, role_id: roleB })
check('400 (vínculo falhou)', r.status === 400)
check('conta antiga preservada, nenhuma exclusão pedida', userId(old.email) === old.id && auth.deletes.length === delBefore)
check('reserva registrada como "kept"', lastStatus(A) === 'kept')
auth.reuse.delete(old.email)

console.log('\n== 5. E-mail recusado pelo Auth')
r = await invoke(ownerA.id, { tenant_id: A, email: ownerB.email, role_id: roleA })
check('409 sem vazar detalhe do Auth', r.status === 409 && r.body.error === 'Não foi possível convidar este e-mail', JSON.stringify(r.body))
check('reserva "failed", contando no limite; dono B intacto', lastStatus(A) === 'failed' && userId(ownerB.email) === ownerB.id && member(B, ownerB.email) === 1)

console.log('\n== 6. Falha ao desfazer a conta (Auth fora do ar)')
auth.failDelete = true
r = await invoke(ownerA.id, { tenant_id: A, email: mail(3), role_id: roleB })
auth.failDelete = false
check('continua 400 e registra o problema no log (sem e-mail nem segredo)', r.status === 400
  && logs.some((l) => l.includes('não foi possível desfazer a conta convidada')) && !logs.join('\n').includes(mail(3)) && !logs.join('\n').includes(SERVICE_KEY))
sql(`delete from auth.users where email = ${lit(mail(3))}`)

console.log('\n== 7. Limite por hora (10) e isolamento entre lojas')
const used = slots(A)
for (let i = used; i < 10; i++) {
  const x = await invoke(ownerA.id, { tenant_id: A, email: mail(`h${i}`), role_id: roleA })
  if (x.status !== 200) check(`convite ${i + 1} dentro do limite`, false, JSON.stringify(x.body))
}
check('10 convites na hora', slots(A) === 10)
const inv10 = auth.invites.length
r = await invoke(ownerA.id, { tenant_id: A, email: mail('h11'), role_id: roleA })
check('11º: 429 com mensagem clara', r.status === 429 && /Limite de convites desta loja atingido \(10 por hora\)/.test(r.body.error), JSON.stringify(r.body))
check('Retry-After no cabeçalho e no corpo (até 1 h)', Number(r.headers.get('retry-after')) >= 1 && Number(r.headers.get('retry-after')) <= 3600
  && r.body.retry_after === Number(r.headers.get('retry-after')))
check('429 com CORS e Retry-After liberado para o navegador ler', r.headers.get('access-control-allow-origin') === 'https://ordenaapp.com.br'
  && r.headers.get('access-control-expose-headers') === 'Retry-After')
check('nenhum e-mail enviado quando bloqueado', auth.invites.length === inv10 && userId(mail('h11')) === null)
r = await invoke(ownerB.id, { tenant_id: B, email: mail('b1'), role_id: roleB })
check('loja B convida normalmente (limite é por loja)', r.status === 200 && member(B, mail('b1')) === 1)

console.log('\n== 8. Limite por dia (30)')
const age = (t, i) => sql(`update private.staff_invites set created_at = created_at - interval '${i}' where tenant_id = ${lit(t)}`)
for (let round = 0; round < 2; round++) {
  age(A, '61 minutes')
  for (let i = 0; i < 10; i++) {
    const x = await invoke(ownerA.id, { tenant_id: A, email: mail(`d${round}-${i}`), role_id: roleA })
    if (x.status !== 200) check(`convite do dia ${round}-${i}`, false, JSON.stringify(x.body))
  }
}
age(A, '61 minutes')
check('30 convites em 24 h', slots(A) === 30)
r = await invoke(ownerA.id, { tenant_id: A, email: mail('d31'), role_id: roleA })
check('31º: 429 "por dia", próxima vaga em mais de 20 h', r.status === 429 && /\(30 por dia\)/.test(r.body.error) && r.body.retry_after > 20 * 3600, JSON.stringify(r.body))

console.log('\n== 9. Método e privacidade')
r = await invoke(ownerA.id, null, 'GET')
check('GET: 405', r.status === 405)
check('tabela de convites sem e-mail', sql(`select count(*) from information_schema.columns where table_schema = 'private' and table_name = 'staff_invites' and column_name ilike '%mail%'`) === 0)

console.log(fails ? `\nFALHOU: ${fails}` : '\nOK: staff-invite')
process.exit(fails ? 1 : 0)
