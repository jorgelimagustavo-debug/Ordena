// E2E da importação de cardápio por PDF/foto com IA (etapa 8), no ambiente real e SEM gastar com IA:
// tela do card de PDF/foto, aviso quando a IA não está disponível (sem chave), recusa no navegador,
// bucket PRIVADO (envio só no caminho reservado, sem leitura por outra loja nem anônimo), limpeza do arquivo,
// permissões da Edge Function e isolamento. Com a chave configurada, o teste para antes de chamar a IA
// (não lê arquivo nenhum), a não ser que AI_REAL=1 seja passado de propósito.
// Uso: QA_OWNER_FILE=/caminho/qa-owner.json QA_OTHER_FILE=/caminho/qa-outro.json BASE_URL=http://localhost:4173 \
//      node scripts/e2e-import-ai.mjs <slug-qa> <pasta-capturas>
// Os arquivos JSON têm {email,password} de contas qa.*@ordena.test (nunca versionar).
// Travas: só e-mails qa.*@ordena.test, só slug "qa-…", recusa a morge; tudo com contas de QA (RLS normal).
import { createRequire } from 'node:module'
import fs from 'node:fs'
const require = createRequire(import.meta.url)
const { createClient } = require('@supabase/supabase-js')
const { chromium, devices } = createRequire('/opt/node22/lib/node_modules/')('playwright')

const [SLUG, OUT] = process.argv.slice(2)
const BASE = (process.env.BASE_URL ?? 'http://localhost:4173').replace(/\/$/, '')
const qa = JSON.parse(fs.readFileSync(process.env.QA_OWNER_FILE, 'utf8'))
const other = JSON.parse(fs.readFileSync(process.env.QA_OTHER_FILE, 'utf8'))
const env = Object.fromEntries(fs.readFileSync(new URL('../.env.local', import.meta.url), 'utf8').split('\n').filter((l) => l.includes('=')).map((l) => [l.split('=')[0].trim(), l.slice(l.indexOf('=') + 1).trim()]))
const die = (m) => { console.error('ABORTADO:', m); process.exit(2) }
for (const a of [qa, other]) if (!/^qa\.[a-z0-9.-]+@ordena\.test$/.test(a.email)) die('só contas qa.*@ordena.test')
if (qa.email === other.email) die('as duas contas precisam ser diferentes')
if (!/^qa-[a-z0-9-]{3,40}$/.test(SLUG ?? '') || SLUG === 'morge') die('slug precisa começar com qa-')
fs.mkdirSync(OUT, { recursive: true })

const client = () => createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false } })
const sb = client(), anonSb = client(), otherSb = client()
const must = (r, what) => { if (r.error) die(`${what}: ${r.error.message}`); return r.data }
must(await sb.auth.signInWithPassword(qa), 'login')
must(await otherSb.auth.signInWithPassword(other), 'login da outra conta')
{ const { data } = await sb.rpc('get_my_context'); if ((data?.memberships ?? []).some((m) => m.slug === SLUG)) die('a loja já existe para esta conta') }
{ const { data } = await sb.rpc('check_slug_available', { p_slug: SLUG }); if (!data) die('slug indisponível') }

let pass = 0, fail = 0
const ok = (n, c, d = '') => { c ? pass++ : fail++; console.log(`  ${c ? '✔' : '✘'} ${n}${c ? '' : ' → ' + String(d).slice(0, 400)}`) }
const F = (n) => `${OUT}/${n}`
// PDF mínimo e válido de 1 página (sem produtos: o teste não pede leitura à IA)
const pdf = '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n'
fs.writeFileSync(F('cardapio-qa.pdf'), pdf)
const invoke = async (c, body) => {
  const r = await c.functions.invoke('menu-import-extract', { body })
  let payload = r.data
  if (r.error?.context) { try { payload = await r.error.context.json() } catch { payload = null } }
  return { status: r.error?.context?.status ?? (r.error ? 0 : 200), body: payload }
}

console.log('# Preparação (conta de QA, RLS normal)')
const tid = must(await sb.rpc('create_tenant', { p_name: 'QA Importação IA (teste)', p_slug: SLUG, p_whatsapp: '41900000000', p_segment: 'pizzaria' }), 'criar loja')
const oid = must(await otherSb.rpc('create_tenant', { p_name: 'QA Outra loja IA (teste)', p_slug: `${SLUG}-b`, p_whatsapp: '41900000002', p_segment: 'pizzaria' }), 'criar outra loja')
ok('duas lojas de QA criadas', !!tid && !!oid)

console.log('# Servidor: situação da IA e permissões')
const health = await invoke(sb, { action: 'health' })
const configured = health.body?.configured === true
ok('Edge Function publicada e respondendo (health)', health.status === 200 && typeof health.body?.configured === 'boolean', JSON.stringify(health))
console.log(`  (chave da IA configurada: ${configured ? 'sim' : 'não'})`)
const st = must(await sb.rpc('ai_import_status', { p_tenant: tid }), 'status')
ok('status da loja: disponível pelo orçamento, limite diário 5, até 10 páginas', st.available === true && st.daily_limit === 5 && st.max_pages === 10, JSON.stringify(st))
ok('outra loja não consulta o status desta', !!(await otherSb.rpc('ai_import_status', { p_tenant: tid })).error)
ok('painel de gasto só para administradores da plataforma', !!(await sb.rpc('platform_ai_usage')).error)
ok('gravação do resultado só pelo servidor (ai_import_finish negado ao usuário)',
  !!(await sb.rpc('ai_import_finish', { p_import: tid, p_call: tid, p_result: {} })).error)
ok('anônimo não chama a Edge Function', (await invoke(anonSb, { action: 'health' })).status === 401)
ok('id inválido recusado (400)', (await invoke(sb, { import_id: 'x' })).status === 400)

console.log('# Bucket privado tenant-imports')
const bad = await sb.rpc('create_ai_menu_import', { p_tenant: tid, p_kind: 'pdf', p_file_name: 'x.pdf', p_mime: 'image/png', p_size: 100 })
ok('tipo e formato precisam combinar', !!bad.error)
const big = await sb.rpc('create_ai_menu_import', { p_tenant: tid, p_kind: 'pdf', p_file_name: 'x.pdf', p_mime: 'application/pdf', p_size: 11 * 1024 * 1024 })
ok('arquivo acima de 10 MB recusado', !!big.error && /10 MB/.test(big.error.message), big.error?.message)
ok('outra loja não cria envio nesta', !!(await otherSb.rpc('create_ai_menu_import', { p_tenant: tid, p_kind: 'pdf', p_file_name: 'x.pdf', p_mime: 'application/pdf', p_size: 100 })).error)
const c1 = must(await sb.rpc('create_ai_menu_import', { p_tenant: tid, p_kind: 'pdf', p_file_name: 'cardapio-qa.pdf', p_mime: 'application/pdf', p_size: pdf.length }), 'criar envio')
ok('envio reservado na pasta da loja', c1.path === `${tid}/${c1.id}.pdf`, c1.path)
const body = new Blob([pdf], { type: 'application/pdf' })
ok('caminho não reservado é recusado pelo bucket', !!(await sb.storage.from('tenant-imports').upload(`${tid}/${crypto.randomUUID()}.pdf`, body)).error)
ok('outra loja não envia no caminho reservado desta', !!(await otherSb.storage.from('tenant-imports').upload(c1.path, body)).error)
ok('anônimo não envia', !!(await anonSb.storage.from('tenant-imports').upload(c1.path, body)).error)
const up = await sb.storage.from('tenant-imports').upload(c1.path, body, { contentType: 'application/pdf', upsert: false })
ok('dono envia no caminho reservado', !up.error, up.error?.message)
ok('o mesmo caminho não aceita um segundo envio', !!(await sb.storage.from('tenant-imports').upload(c1.path, body, { contentType: 'application/pdf', upsert: false })).error)
ok('bucket privado: sem link público', !(await fetch(`${env.VITE_SUPABASE_URL}/storage/v1/object/public/tenant-imports/${c1.path}`)).ok)
ok('outra loja não baixa o arquivo', !!(await otherSb.storage.from('tenant-imports').download(c1.path)).error)
ok('anônimo não baixa o arquivo', !!(await anonSb.storage.from('tenant-imports').download(c1.path)).error)
ok('outra loja não aciona a leitura deste envio', [403, 409].includes((await invoke(otherSb, { import_id: c1.id })).status))

if (configured && process.env.AI_REAL !== '1') {
  // chave configurada: não lê nada (sem gasto); cancela o envio e confere a limpeza
  must(await sb.rpc('cancel_menu_import', { p_import: c1.id }), 'cancelar')
  await invoke(sb, { action: 'health' })
} else {
  const r = await invoke(sb, { import_id: c1.id })
  ok('sem chave: leitura recusada com orientação para planilha ou cadastro manual', r.status === 200 && r.body?.reason === 'not_configured'
    && /CSV ou Excel/.test(r.body?.error ?? ''), JSON.stringify(r))
}
const imp = must(await sb.from('menu_imports').select('status,file_deleted_at,ai_cost_usd').eq('id', c1.id).single(), 'importação')
ok('envio encerrado sem custo', imp.status === 'cancelled' && !imp.ai_cost_usd, JSON.stringify(imp))
ok('arquivo apagado do bucket depois do processamento', imp.file_deleted_at !== null
  && !!(await sb.storage.from('tenant-imports').download(c1.path)).error, JSON.stringify(imp))
ok('nenhum produto criado', must(await sb.from('products').select('id').eq('tenant_id', tid), 'produtos').length === 0)

console.log('# Tela (celular)')
const errs = []
const b = await chromium.launch()
const ctx = await b.newContext({ ...devices['iPhone 13'] })
const page = await ctx.newPage()
page.on('pageerror', (e) => errs.push(e.message))
const shot = (n, full = false) => page.screenshot({ path: `${OUT}/${n}.png`, fullPage: full })
await page.goto(`${BASE}/entrar`)
await page.getByLabel('E-mail').fill(qa.email); await page.getByLabel('Senha').fill(qa.password)
await page.getByRole('button', { name: /Entrar/ }).click()
await page.waitForURL((u) => !u.pathname.startsWith('/entrar'), { timeout: 20000 })
await page.goto(`${BASE}/app/${SLUG}/cardapio`)
await page.getByRole('link', { name: 'Importar cardápio' }).click()
await page.getByRole('heading', { name: 'Importar cardápio' }).waitFor({ timeout: 20000 })
ok('card "Ou envie o cardápio em PDF ou foto" na tela', await page.getByText('Ou envie o cardápio em PDF ou foto').isVisible())
ok('explica revisão obrigatória e que o arquivo é apagado', await page.getByText(/Nada entra no cardápio antes da sua aprovação/).isVisible()
  && await page.getByText(/apagado/).first().isVisible())
if (!configured) {
  const alert = page.getByRole('alert').filter({ hasText: 'A leitura por IA ainda não está disponível.' })
  await alert.waitFor({ timeout: 15000 }).catch(() => {})
  ok('sem chave: aviso com CSV/Excel ou cadastro manual e link ao cardápio', await alert.isVisible()
    && /CSV ou Excel/.test(await alert.innerText()) && await alert.getByRole('link', { name: 'Ir ao cardápio' }).isVisible())
  ok('sem chave: sem botão de envio de PDF/foto', await page.getByLabel('Arquivo PDF ou foto do cardápio').count() === 0)
  // PDF solto no campo da planilha também cai na regra da IA e não vai ao servidor
  await page.getByLabel('Arquivo da planilha').setInputFiles(F('cardapio-qa.pdf'))
  ok('PDF enviado mesmo assim: recusado com a orientação', await page.getByText(/A leitura por IA ainda não está disponível\. Use uma planilha/).last().waitFor({ timeout: 10000 }).then(() => true, () => false))
  ok('servidor: nenhum envio novo', must(await sb.from('menu_imports').select('id').eq('tenant_id', tid), 'importações').length === 1)
} else {
  ok('com chave: botão "Enviar PDF ou foto" disponível', await page.getByLabel('Arquivo PDF ou foto do cardápio').count() === 1)
}
ok('a planilha continua disponível', await page.getByLabel('Arquivo da planilha').count() === 1)
ok('sem rolagem horizontal', await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
await shot('ia-01-envio', true)
await page.getByRole('link', { name: 'Ir ao cardápio' }).click().catch(() => {})
ok('sem erros de JavaScript na página', errs.length === 0, errs.join(' | '))
await b.close()

console.log('# Isolamento final')
ok('a outra loja não vê os envios desta', must(await otherSb.from('menu_imports').select('id').eq('tenant_id', tid), 'outra').length === 0)
ok('nenhum arquivo sobrando na pasta da loja', (await sb.storage.from('tenant-imports').list(tid)).data?.length === 0)

console.log(`\n${pass} ok, ${fail} falha(s)`)
console.log(JSON.stringify({ tenant: tid, other: oid }))
process.exit(fail ? 1 : 0)
