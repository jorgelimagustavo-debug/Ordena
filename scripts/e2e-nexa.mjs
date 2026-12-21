// E2E do ORDENA NEXA (Onda 1) contra o backend LOCAL, em loja de QA isolada (is_test: cobrança pelo simulador).
// Uso: QA_OWNER_FILE=dono.json QA_WAITER_FILE=garcom.json BASE_URL=http://127.0.0.1:3000 ENV_FILE=local.env \
//      LOCAL_DB_URL=postgresql://...@127.0.0.1:54322/postgres node scripts/e2e-nexa.mjs <slug> <pasta-capturas>
// O pagamento é confirmado chamando a MESMA função que o webhook do NEXA chama (service_nexa_apply_checkout) no banco
// local, depois de a tela mostrar que o clique NÃO liberou nada. Nenhuma chamada ao Mercado Pago ou à Meta.
// Travas: só loja qa-* de teste, só Supabase local; a morge (id e slug) é recusada antes de qualquer ação.
import { createRequire } from 'node:module'
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
const require = createRequire(import.meta.url)
const { chromium } = createRequire(process.env.PW_ROOT ?? '/opt/node22/lib/node_modules/')('playwright')
const { createClient } = require('@supabase/supabase-js')

const [SLUG, OUT = '.'] = process.argv.slice(2)
const BASE = process.env.BASE_URL ?? 'http://localhost:4173'
const env = Object.fromEntries(fs.readFileSync(process.env.ENV_FILE ?? new URL('../.env.local', import.meta.url), 'utf8').split('\n').filter((l) => l.includes('='))
  .map((l) => [l.split('=')[0].trim(), l.slice(l.indexOf('=') + 1).trim()]))
const MORGE = '2ea6de69-6406-473a-b9bf-fef3956b01e7'
const die = (m) => { console.error('ABORTADO:', m); process.exit(2) }
if (!SLUG || !/^qa-/.test(SLUG) || SLUG === 'morge') die(`slug fora do escopo de QA: ${SLUG}`)
const LOCAL = /^(postgres(ql)?:\/\/[^@]+@(127\.0\.0\.1|localhost)[:/]|http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$)/
if (!LOCAL.test(env.VITE_SUPABASE_URL ?? '')) die('este E2E roda só contra o Supabase local')
const DB = process.env.LOCAL_DB_URL ?? ''
if (!LOCAL.test(DB)) die('LOCAL_DB_URL precisa ser localhost/127.0.0.1')
const psql = (sql) => execFileSync('psql', [DB, '-v', 'ON_ERROR_STOP=1', '-Atc', sql]).toString().trim()
const cred = (v) => JSON.parse(fs.readFileSync(process.env[v], 'utf8'))
const OWNER = cred('QA_OWNER_FILE'), WAITER = cred('QA_WAITER_FILE')

const client = () => createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false } })
const owner = client(); if ((await owner.auth.signInWithPassword(OWNER)).error) die('login do dono')
const me = (await owner.auth.getUser()).data.user
const mem = (await owner.rpc('get_my_context')).data?.memberships?.find((x) => x.slug === SLUG)
if (!mem || !mem.is_test || mem.tenant_id === MORGE) die(`a loja ${SLUG} precisa ser de teste e pertencer à conta de QA`)
const TID = mem.tenant_id
if (psql(`select count(*) from public.nexa_subscriptions where tenant_id = '${TID}'`) !== '0') die('a loja de QA já tem NEXA: provisione outra')
// Estado global do NEXA no banco LOCAL: guardado para restaurar no fim
const SNAP = psql(`select row_to_json(s) from public.nexa_settings s`)
const PUB = psql(`select id from public.nexa_offer_versions where status = 'published'`)

let pass = 0, fail = 0
const ok = (n, c, x) => { if (c) { pass++; console.log('  ✔', n) } else { fail++; console.log('  ✘', n, x ?? '') } }
const browser = await chromium.launch()
const errors = []
const watch = (p) => { p.on('pageerror', (e) => errors.push(e.message)); p.on('console', (m) => { if (m.type() === 'error' && !/status of 4\d\d/.test(m.text())) errors.push(m.text()) }) }
async function open(c, viewport = { width: 1280, height: 900 }) {
  const ctx = await browser.newContext({ viewport })
  const p = await ctx.newPage(); watch(p)
  await p.goto(`${BASE}/entrar`)
  await p.getByLabel('E-mail').fill(c.email); await p.getByLabel('Senha').fill(c.password)
  await p.getByRole('button', { name: 'Entrar' }).click()
  await p.waitForURL((u) => !u.pathname.startsWith('/entrar'), { timeout: 20000 })
  return p
}
const confirm = async (p, label) => { await p.getByRole('alertdialog').or(p.getByRole('dialog').last()).getByRole('button', { name: label }).click() }
const badge = (p, text) => p.locator('section').filter({ has: p.getByRole('heading', { name: 'Status' }) }).getByText(text, { exact: true })
const overflow = (p) => p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
const shot = (p, n) => p.screenshot({ path: `${OUT}/${n}.png`, fullPage: true })

try {
  console.log('# Loja: NEXA não contratado e vendas fechadas')
  const page = await open(OWNER)
  await page.goto(`${BASE}/app/${SLUG}/nexa`)
  await page.getByRole('heading', { name: 'ORDENA NEXA', level: 1 }).waitFor({ timeout: 20000 })
  const menu = page.getByRole('navigation', { name: 'Menu do estabelecimento' }).first()
  ok('item "ORDENA NEXA" no menu do dono', await menu.getByRole('link', { name: /ORDENA NEXA/ }).isVisible())
  ok('status "Não contratado"', await badge(page, 'Não contratado').isVisible())
  ok('vendas fechadas: aviso e sem botão de contratar', await page.getByText('Contratações abertas em breve').isVisible()
    && (await page.getByRole('button', { name: /Contratar por/ }).count()) === 0)
  ok('condições mostram R$ 99,90/mês e independência do plano', /R\$\s?99,90\/mês/.test(await page.getByText(/cobrado mensalmente/).innerText())
    && await page.getByText(/Independente do plano principal/).isVisible())
  await shot(page, '01-loja-nao-contratado')

  console.log('# GESTÃO NEXA: membro do NEXA MASTER sem papel na plataforma')
  psql(`insert into public.nexa_master_admins(user_id, role) values ('${me.id}', 'nexa_admin') on conflict (user_id) do update set role = 'nexa_admin'`)
  await page.goto(`${BASE}/master`)
  await page.waitForURL((u) => u.pathname === '/master/nexa', { timeout: 20000 })
  await page.getByRole('heading', { name: 'GESTÃO NEXA', level: 1 }).waitFor({ timeout: 20000 })
  ok('sem papel na plataforma, /master leva direto à GESTÃO NEXA', true)
  const mnav = page.getByRole('navigation', { name: 'Menu MASTER' }).first()
  ok('menu MASTER mostra só a GESTÃO NEXA', (await mnav.getByRole('link').allInnerTexts()).join('|').includes('GESTÃO NEXA')
    && (await mnav.getByRole('link', { name: 'Estabelecimentos', exact: true }).count()) === 0)
  const sw = page.getByRole('switch', { name: 'Aceitar novas contratações' })
  ok('abrir vendas fica bloqueado sem franquias', await sw.isDisabled())
  await page.getByLabel('Conversas por mês').fill('300')
  await page.getByLabel('Respostas automáticas por mês').fill('1000')
  await page.getByLabel('Observação (opcional)').fill('E2E local')
  await page.getByRole('button', { name: 'Publicar nova versão' }).click()
  await confirm(page, 'Publicar')
  await page.getByText(/vigente/).first().waitFor({ timeout: 15000 })
  await page.waitForFunction(() => /v\d+ vigente/.test(document.body.innerText), null, { timeout: 15000 })
  await sw.waitFor({ state: 'visible' })
  await page.waitForFunction(() => !document.querySelector('[role=switch][aria-checked]')?.hasAttribute('disabled'), null, { timeout: 15000 })
  await sw.click()
  await page.getByRole('button', { name: 'Salvar regras' }).click()
  await page.waitForTimeout(800)
  ok('versão nova publicada com franquias e vendas abertas no banco',
    psql(`select (select accepting_new from public.nexa_settings)::text || ':' || (select conversation_quota from public.nexa_offer_versions where status = 'published')`) === 'true:300')
  await shot(page, '02-gestao-nexa')

  console.log('# Loja: contratar NÃO libera; só o pagamento confirmado libera')
  await page.goto(`${BASE}/app/${SLUG}/nexa`)
  await page.getByRole('button', { name: /Contratar por R\$\s?99,90\/mês/ }).click()
  await page.getByText(/Simulador do painel MASTER/).first().waitFor({ timeout: 15000 })
  await page.reload()
  await badge(page, 'Aguardando pagamento').waitFor({ timeout: 15000 })
  ok('depois do clique: "Aguardando pagamento" e sem acesso no banco', psql(`select private.nexa_has_access('${TID}')`) === 'f')
  ok('cobrança pendente de R$ 99,90 pelo simulador', psql(`select amount || ':' || provider from public.nexa_checkouts where tenant_id = '${TID}' and status = 'pending'`) === '99.90:simulator')
  ok('WhatsApp só depois da contratação confirmada', await page.getByText('Disponível depois da contratação confirmada.').isVisible())
  const ck = psql(`select id from public.nexa_checkouts where tenant_id = '${TID}' and status = 'pending'`)
  psql(`select public.service_nexa_apply_checkout('${ck}', 'approved', 'E2E-NEXA-${Date.now()}', 99.90, '{"e2e":true}')`)
  await page.reload()
  await badge(page, 'Ativo').waitFor({ timeout: 15000 })
  ok('pagamento confirmado: "Ativo" e acesso no banco', psql(`select private.nexa_has_access('${TID}')`) === 't')
  ok('consumo do mês com a franquia congelada', /0 de 300/.test(await page.getByText(/de 300/).first().innerText()))

  console.log('# Configuração inicial e WhatsApp (sem token)')
  await page.getByLabel('Nome do atendente').fill('Nina')
  await page.getByLabel('Mensagem de boas-vindas').fill('Olá! Posso ajudar com seu pedido?')
  ok('respostas automáticas travadas sem WhatsApp conectado', await page.getByRole('switch', { name: 'Respostas automáticas' }).isDisabled())
  await page.getByRole('button', { name: 'Salvar configuração' }).click()
  await page.getByText('Configuração salva').first().waitFor({ timeout: 15000 })
  ok('configuração gravada', psql(`select assistant_name from public.nexa_tenant_settings where tenant_id = '${TID}'`) === 'Nina')
  await page.getByLabel('Número da loja (com DDD)').fill('(41) 99999-8001')
  await page.getByRole('button', { name: 'Pedir conexão' }).click()
  await page.getByText('Conexão solicitada', { exact: true }).waitFor({ timeout: 15000 })
  ok('pedido de conexão assistida registrado (direct_cloud_api)', psql(`select connection_mode || ':' || status from public.nexa_whatsapp_accounts where tenant_id = '${TID}'`) === 'direct_cloud_api:pending_setup')
  ok('telefone não vai para a auditoria nem para a fila', psql(`select count(*) from public.nexa_audit_log where tenant_id = '${TID}' and details::text like '%999998001%'`) === '0'
    && psql(`select count(*) from public.nexa_event_queue where tenant_id = '${TID}' and payload::text like '%999998001%'`) === '0')
  ok('sem rolagem lateral (desktop)', (await overflow(page)) <= 1)
  await shot(page, '03-loja-ativo')

  console.log('# Cancelar no fim do período e desfazer')
  await page.getByRole('button', { name: 'Cancelar o NEXA' }).click()
  await confirm(page, 'Confirmar cancelamento')
  await badge(page, 'Cancelamento agendado').waitFor({ timeout: 15000 })
  ok('cancelamento agendado mantém o acesso', psql(`select private.nexa_has_access('${TID}')`) === 't')
  const mainSub = psql(`select status || ':' || cancel_at_period_end from public.subscriptions where tenant_id = '${TID}' and is_current`)
  ok('plano principal não muda', !mainSub.endsWith(':true'), mainSub)
  await page.getByRole('button', { name: 'Manter o NEXA ativo' }).click()
  await badge(page, 'Ativo').waitFor({ timeout: 15000 })
  ok('desfeito: ativo de novo', true)

  console.log('# Celular')
  const mob = await open(OWNER, { width: 390, height: 844 })
  await mob.goto(`${BASE}/app/${SLUG}/nexa`)
  await mob.getByRole('heading', { name: 'ORDENA NEXA', level: 1 }).waitFor({ timeout: 20000 })
  ok('sem rolagem lateral (celular)', (await overflow(mob)) <= 1)
  await shot(mob, '04-loja-celular')

  console.log('# Garçom: nunca vê o NEXA')
  const w = await open(WAITER)
  await w.goto(`${BASE}/app/${SLUG}/nexa`)
  await w.getByText('Seu perfil não tem acesso ao ORDENA NEXA').waitFor({ timeout: 20000 })
  ok('garçom: tela recusada', true)
  ok('garçom: sem item no menu', (await w.getByRole('link', { name: /ORDENA NEXA/ }).count()) === 0)
  await w.goto(`${BASE}/master/nexa`)
  await w.waitForURL((u) => u.pathname === '/app' || u.pathname.startsWith('/app/'), { timeout: 20000 })
  ok('garçom: GESTÃO NEXA redireciona para o painel', true)

  ok('sem erros de JavaScript no console', errors.length === 0, errors.slice(0, 3).join(' | '))
} catch (e) {
  fail++; console.log('  ✘ erro inesperado:', e.message.split('\n')[0])
} finally {
  // Restaura o estado global do NEXA no banco LOCAL (configurações, versão publicada e equipe do MASTER)
  psql(`delete from public.nexa_master_admins where user_id = '${me.id}'`)
  psql(`delete from public.nexa_audit_log where tenant_id = '${TID}' or actor_user_id = '${me.id}'`)
  psql(`update public.nexa_offer_versions set status = 'archived', archived_at = now() where status = 'published' and id <> '${PUB}'`)
  psql(`update public.nexa_offer_versions set status = 'published', archived_at = null where id = '${PUB}'`)
  psql(`update public.nexa_settings s set accepting_new = j.accepting_new, grace_days = j.grace_days, suspend_after_days = j.suspend_after_days,
          overage_policy = j.overage_policy, renewal_window_days = j.renewal_window_days, checkout_expiry_hours = j.checkout_expiry_hours
          from json_populate_record(null::public.nexa_settings, '${SNAP}'::json) j where s.id`)
  await browser.close()
  console.log(`\nE2E NEXA: ${pass} ok, ${fail} falha(s)`)
  process.exit(fail ? 1 : 0)
}
