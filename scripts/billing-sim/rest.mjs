// Mini PostgREST/Auth só com as chamadas usadas pelas funções billing-checkout e mercadopago-webhook.
import http from 'node:http'; import { sql, lit } from './db.mjs'
export const SERVICE_KEY = 'local-service-key', ANON_KEY = 'local-anon-key'
export const calls = []
// Injeção de falhas (só no teste): faults[nome_da_rpc] = n faz as próximas n chamadas responderem como banco fora do ar;
// faults[nome_da_rpc] = { n, status, code, message } simula um erro específico (ex.: função ausente PGRST202).
export const faults = {}
const who = (req) => {
  const a = (req.headers.authorization ?? '').replace(/^Bearer /, '')
  if (a === SERVICE_KEY) return { role: 'service_role', uid: '' }
  if (a.startsWith('user:')) return { role: 'authenticated', uid: a.slice(5) }
  return { role: 'anon', uid: '' }
}
const filt = (u) => { const w = []; for (const [k, v] of u.searchParams) { if (['select', 'columns'].includes(k)) continue; const m = /^eq\.(.*)$/.exec(v); if (m) w.push(`${k} = ${lit(m[1])}`) } return w.length ? 'where ' + w.join(' and ') : '' }
export function start(port) {
  return new Promise((ok) => {
    const srv = http.createServer(async (req, res) => {
      let body = ''; for await (const c of req) body += c
      const u = new URL(req.url, 'http://x'); const ctx = who(req); const single = /vnd\.pgrst\.object/.test(req.headers.accept ?? '')
      calls.push({ method: req.method, path: u.pathname + u.search, role: ctx.role })
      const send = (status, data) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)) }
      try {
        if (u.pathname === '/auth/v1/user') return ctx.uid ? send(200, { id: ctx.uid, aud: 'authenticated', role: 'authenticated', email: sql(`select email from auth.users where id = ${lit(ctx.uid)}`) }) : send(401, { msg: 'invalid JWT' })
        const rpc = /^\/rest\/v1\/rpc\/(\w+)$/.exec(u.pathname)
        if (rpc && faults[rpc[1]]) {   // número (banco fora do ar) ou { n, status, code, message } (erro específico)
          const f = typeof faults[rpc[1]] === 'number' ? { n: faults[rpc[1]], status: 503, code: 'PGRST001', message: 'Could not connect with the database (falha simulada)' } : faults[rpc[1]]
          if (f.n > 0) { f.n--; if (typeof faults[rpc[1]] === 'number') faults[rpc[1]]--; return send(f.status, { code: f.code, message: f.message, details: null, hint: null }) }
        }
        if (rpc) { const a = JSON.parse(body || '{}'); const args = Object.entries(a).map(([k, v]) => `${k} => ${v !== null && typeof v === 'object' ? lit(JSON.stringify(v)) + '::jsonb' : typeof v === 'number' ? v : lit(v)}`).join(', ')
          return send(200, sql(`select to_jsonb(public.${rpc[1]}(${args}))`, ctx)) }
        const t = /^\/rest\/v1\/(\w+)$/.exec(u.pathname)[1]; const sel = u.searchParams.get('select') ?? '*'
        let out
        if (req.method === 'GET') {
          const proj = sel === 'version,plans(name)' ? `jsonb_build_object('version', x.version, 'plans', (select jsonb_build_object('name', p.name) from public.plans p where p.id = x.plan_id))`
            : sel === '*' ? 'to_jsonb(x)' : `jsonb_build_object(${sel.split(',').map((c) => `'${c}', x.${c}`).join(', ')})`
          out = sql(`select coalesce(jsonb_agg(${proj}), '[]'::jsonb) from public.${t} x ${filt(u)}`, ctx)
        } else if (req.method === 'POST') {
          const o = JSON.parse(body); const cols = Object.keys(o).join(', ')
          const proj = sel === '*' ? 'to_jsonb(i)' : `jsonb_build_object(${sel.split(',').map((c) => `'${c}', i.${c}`).join(', ')})`
          out = sql(`with i as (insert into public.${t} (${cols}) select ${cols} from jsonb_populate_record(null::public.${t}, ${lit(JSON.stringify(o))}::jsonb) returning *) select coalesce(jsonb_agg(${proj}), '[]'::jsonb) from i`, ctx)
        } else if (req.method === 'PATCH') {
          const o = JSON.parse(body); const cols = Object.keys(o)
          out = sql(`with i as (update public.${t} x set (${cols.join(', ')}) = (select ${cols.map((c) => 'r.' + c).join(', ')} from jsonb_populate_record(null::public.${t}, ${lit(JSON.stringify(o))}::jsonb) r) ${filt(u)} returning *) select coalesce(jsonb_agg(to_jsonb(i)), '[]'::jsonb) from i`, ctx)
        } else return send(405, {})
        if (single) return out.length ? send(200, out[0]) : send(406, { code: 'PGRST116', message: 'no rows' })
        return send(200, out)
      } catch (e) { send(e.code === '23505' ? 409 : e.code === '42501' ? 403 : 400, { code: e.code, message: e.message, details: null, hint: null }) }
    })
    srv.listen(port, () => ok(srv))
  })
}
