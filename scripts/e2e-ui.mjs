// E2E das peças comuns do Design System (Fase C) num navegador real, na página interna de referência
// (/app/<slug>/design-system: sem consultas nem dados) e nas telas públicas de login/cadastro.
// Uso: QA_OWNER_FILE=/caminho/dono.json BASE_URL=http://localhost:4173 node scripts/e2e-ui.mjs <slug-qa> <pasta-capturas>
// dono.json: {email,password} de uma conta de QA dona da loja <slug-qa> (nunca versionar). Não escreve nada no banco.
// Travas: só lojas qa-*/teste-* marcadas como teste; a morge é recusada.
import { createRequire } from 'node:module'
import fs from 'node:fs'
const require = createRequire(import.meta.url)
const { chromium, devices } = createRequire(process.env.PW_ROOT ?? '/opt/node22/lib/node_modules/')('playwright')
const { createClient } = require('@supabase/supabase-js')

const [SLUG, OUT = '.'] = process.argv.slice(2)
const BASE = (process.env.BASE_URL ?? 'http://localhost:4173').replace(/\/$/, '')
const env = Object.fromEntries(fs.readFileSync(new URL('../.env.local', import.meta.url), 'utf8').split('\n').filter((l) => l.includes('='))
  .map((l) => [l.split('=')[0].trim(), l.slice(l.indexOf('=') + 1).trim()]))
const MORGE = '2ea6de69-6406-473a-b9bf-fef3956b01e7'
const die = (m) => { console.error('ABORTADO:', m); process.exit(2) }
if (!SLUG || !/^(qa-|teste-)/.test(SLUG) || SLUG === 'morge') die(`slug fora do escopo de QA: ${SLUG}`)
const qa = JSON.parse(fs.readFileSync(process.env.QA_OWNER_FILE, 'utf8'))
const sb = createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false } })
if ((await sb.auth.signInWithPassword(qa)).error) die('login de QA')
const mem = (await sb.rpc('get_my_context')).data?.memberships?.find((m) => m.slug === SLUG)
if (!mem || !mem.is_test || mem.tenant_id === MORGE) die('a loja precisa ser de teste e pertencer à conta de QA')

let pass = 0, fail = 0
const ok = (n, c, x) => { if (c) { pass++; console.log('  ✔', n) } else { fail++; console.log('  ✘', n, x ?? '') } }
fs.mkdirSync(OUT, { recursive: true })

const b = await chromium.launch()
for (const [dev, opt] of [['iphone', devices['iPhone 13']], ['desktop', { viewport: { width: 1280, height: 860 } }]]) {
  console.log(`# ${dev}`)
  const ctx = await b.newContext({ ...opt, deviceScaleFactor: 1 })
  const page = await ctx.newPage()
  const errs = []; page.on('pageerror', (e) => errs.push(e.message))
  const native = []; page.on('dialog', (d) => { native.push(d.message()); d.dismiss() })
  const writes = []; page.on('request', (r) => { if (r.method() !== 'GET' && /\/rest\/v1\/(?!rpc\/get_)/.test(r.url())) writes.push(r.method() + ' ' + r.url()) })
  // espera uma volta do loop de eventos: ao fechar um diálogo, o Radix devolve o foco num setTimeout(0)
  const active = () => page.evaluate(async () => { await new Promise((r) => setTimeout(r, 0)); const a = document.activeElement; return (a?.getAttribute('aria-label') || a?.textContent || a?.tagName || '').trim() })
  const inDialog = (role) => page.evaluate((r) => !!document.activeElement?.closest(`[role="${r}"]`), role)
  const mobile = dev === 'iphone'

  // Campos: 16 px no celular (sem zoom no iPhone), 14 px no desktop; foco laranja; borda com contraste.
  for (const path of ['/entrar', '/cadastro']) {
    await page.goto(BASE + path); await page.waitForLoadState('networkidle')
    const fonts = await page.locator('input:not([type=checkbox]):not([type=radio]):visible').evaluateAll((els) => els.map((e) => parseFloat(getComputedStyle(e).fontSize)))
    ok(`${path}: campos com ${mobile ? '16' : '14'} px`, fonts.length > 0 && fonts.every((f) => f === (mobile ? 16 : 14)), fonts.join(','))
  }
  await page.goto(BASE + '/entrar'); await page.waitForLoadState('networkidle')
  await page.keyboard.press('Tab'); await page.getByLabel('E-mail').focus()
  const st = await page.getByLabel('E-mail').evaluate((e) => { const s = getComputedStyle(e); return { o: s.outlineStyle + ' ' + s.outlineColor } })
  ok('foco visível laranja nos campos', st.o === 'solid rgb(234, 88, 12)', st.o)
  await page.getByLabel('E-mail').fill(qa.email); await page.getByLabel('Senha').fill(qa.password)
  await page.getByRole('button', { name: 'Entrar' }).click()
  await page.waitForURL(/\/app\//, { timeout: 20000 })
  await page.goto(`${BASE}/app/${SLUG}/design-system`)
  await page.getByRole('heading', { name: 'ORDENA Design System' }).waitFor()
  const ds = page.locator('main')
  const border = await ds.getByPlaceholder('Digite algo').evaluate((e) => getComputedStyle(e).borderTopColor)
  ok('borda do campo line-strong (#948d88)', border === 'rgb(148, 141, 136)', border)

  // Modal: foco preso, Esc fecha, foco volta a quem abriu, rolagem do fundo travada.
  await ds.getByRole('button', { name: 'Abrir modal' }).click()
  const dlg = page.getByRole('dialog', { name: 'Modal de exemplo' })
  await dlg.waitFor()
  ok('modal recebe o foco ao abrir', await inDialog('dialog'))
  ok('fundo sem rolagem com o modal aberto', await page.evaluate(() => getComputedStyle(document.body).overflow === 'hidden'))
  let trapped = true
  for (let i = 0; i < 8; i++) { await page.keyboard.press('Tab'); trapped &&= await inDialog('dialog') }
  for (let i = 0; i < 4; i++) { await page.keyboard.press('Shift+Tab'); trapped &&= await inDialog('dialog') }
  ok('Tab e Shift+Tab não saem do modal', trapped)
  await page.waitForTimeout(300) // entrada animada (200 ms)
  await page.screenshot({ path: `${OUT}/${dev}-modal.png` })
  await page.keyboard.press('Escape')
  await dlg.waitFor({ state: 'detached' })
  ok('Esc fecha o modal e devolve o foco ao botão', (await active()) === 'Abrir modal', await active())
  ok('rolagem do fundo restaurada', await page.evaluate(() => getComputedStyle(document.body).overflow !== 'hidden'))
  await ds.getByRole('button', { name: 'Abrir modal' }).click(); await dlg.waitFor()
  await dlg.getByRole('button', { name: 'Fechar' }).click(); await dlg.waitFor({ state: 'detached' })
  ok('botão "Fechar" do modal funciona', true)

  // Confirmação própria
  const answer = ds.getByTestId('ds-answer')
  await ds.getByRole('button', { name: 'Confirmar', exact: true }).click()
  const conf = page.getByRole('alertdialog')
  await conf.waitFor()
  ok('confirmação é um alertdialog com título e descrição', (await conf.getAttribute('aria-labelledby')) && (await conf.getAttribute('aria-describedby')) && (await conf.innerText()).includes('Confirmar exemplo?'))
  ok('foco inicial no botão de confirmar (ação comum)', (await active()) === 'Confirmar')
  await page.keyboard.press('Escape'); await conf.waitFor({ state: 'detached' })
  ok('Esc cancela e devolve o foco', (await answer.innerText()) === 'cancelado' && (await active()) === 'Confirmar', await answer.innerText())
  await ds.getByRole('button', { name: 'Excluir', exact: true }).click(); await conf.waitFor()
  ok('ação destrutiva: foco inicial em "Cancelar"', (await active()) === 'Cancelar', await active())
  await page.waitForTimeout(300) // entrada animada (200 ms)
  await page.screenshot({ path: `${OUT}/${dev}-confirmacao.png` })
  let ctrap = true
  for (let i = 0; i < 4; i++) { await page.keyboard.press('Tab'); ctrap &&= await inDialog('alertdialog') }
  ok('Tab não sai da confirmação', ctrap)
  await conf.getByRole('button', { name: 'Excluir' }).click(); await conf.waitFor({ state: 'detached' })
  ok('confirmar resolve como confirmado', (await answer.innerText()) === 'confirmado')
  await ds.getByRole('button', { name: 'Excluir', exact: true }).click(); await conf.waitFor()
  // o Radix passa a ouvir o clique fora logo depois de montar o diálogo: espera assentar antes de clicar fora
  await page.waitForTimeout(300); await page.mouse.click(5, 5); await conf.waitFor({ state: 'detached' })
  ok('clique fora cancela', (await answer.innerText()) === 'cancelado')
  ok('nenhuma confirmação nativa do navegador', native.length === 0, native.join(' | '))

  // Menu de ações
  const menuBtn = ds.getByRole('button', { name: 'Mais ações (exemplo)' })
  await menuBtn.click()
  const menu = page.getByRole('menu', { name: 'Mais ações (exemplo)' })
  await menu.waitFor()
  ok('menu abre com foco no 1º item e aria-expanded', (await active()) === 'Duplicar' && (await menuBtn.getAttribute('aria-expanded')) === 'true', await active())
  await page.keyboard.press('ArrowDown'); ok('seta ↓ vai ao próximo item', (await active()) === 'Editar')
  await page.keyboard.press('End'); ok('End vai ao último item', (await active()) === 'Excluir')
  await page.keyboard.press('ArrowDown'); ok('seta ↓ no último volta ao primeiro', (await active()) === 'Duplicar')
  await page.keyboard.press('Escape'); await menu.waitFor({ state: 'detached' })
  ok('Esc fecha o menu e devolve o foco ao botão', (await active()) === 'Mais ações (exemplo)', await active())
  await menuBtn.click(); await menu.getByRole('menuitem', { name: 'Excluir' }).click()
  const toast = page.getByText('Excluir (exemplo)')
  // o aviso aparece um quadro depois do clique (Sonner): espera curta em vez de olhar na hora
  ok('item do menu executa a ação (toast de atenção)', await toast.waitFor({ timeout: 3000 }).then(() => true, () => false))
  await page.getByRole('region', { name: 'Notificações' }).getByRole('button', { name: 'Fechar aviso' }).first().click()
  await toast.waitFor({ state: 'detached', timeout: 3000 }).then(() => ok('toast fecha pelo botão "Fechar aviso"', true), () => ok('toast fecha pelo botão "Fechar aviso"', false))
  await menuBtn.click(); await page.mouse.click(5, 5); await menu.waitFor({ state: 'detached' })
  ok('clique fora fecha o menu', true)

  // Aviso com fechamento, esqueleto, vazio com orientação
  const warn = ds.getByRole('status').filter({ hasText: 'Este aviso pode ser fechado.' })
  await warn.getByRole('button', { name: 'Fechar aviso' }).click()
  ok('aviso some pelo botão "Fechar aviso"', await warn.count() === 0)
  ok('aviso de erro é anunciado (role=alert)', await ds.getByRole('alert').filter({ hasText: 'Algo deu errado' }).count() === 1)
  ok('esqueleto anuncia carregamento', await ds.getByRole('status').filter({ hasText: 'Carregando exemplo' }).count() === 1)
  ok('estado vazio com orientação e ação', await ds.getByText('Explique o que aparece aqui e como começar.').isVisible() && await ds.getByRole('button', { name: 'Criar o primeiro' }).isVisible())
  const seg = ds.getByRole('group', { name: 'Período (exemplo)' })
  await seg.getByRole('button', { name: 'Turno' }).click()
  ok('seletor segmentado marca aria-pressed', (await seg.getByRole('button', { name: 'Turno' }).getAttribute('aria-pressed')) === 'true')
  ok('botão de ícone tem nome acessível e 40 px', await ds.getByRole('button', { name: 'Imprimir (exemplo)' }).evaluate((e) => e.getBoundingClientRect().height >= 40))

  ok('sem rolagem lateral', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  ok('nenhuma escrita no banco', writes.length === 0, writes.join(' | '))
  ok('sem erros de JavaScript', errs.length === 0, errs.join(' | '))
  await page.screenshot({ path: `${OUT}/${dev}-design-system.png`, fullPage: true })
  await ctx.close()
}
await b.close()
console.log(`\n${pass}/${pass + fail} verificações aprovadas`)
process.exit(fail ? 1 : 0)
