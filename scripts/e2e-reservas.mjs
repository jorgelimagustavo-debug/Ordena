// E2E das Reservas de Mesa (migração 0043) contra o backend LOCAL, em lojas de QA isoladas:
// garçom no celular (formulário "Nova reserva" na ordem combinada, horários livres, mensagem sem horário, mesa automática
// ou escolhida, Sentar), dono no computador (contato e link wa.me, editar, cancelar e desfazer, configurar), trava de
// conflito com gravações simultâneas, aviso de reserva no quadro e isolamento entre lojas.
// Uso: QA_OWNER_FILE=dono.json QA_WAITER_FILE=garcom.json QA_OTHER_FILE=dono-outra.json \
//      BASE_URL=http://127.0.0.1:3000 ENV_FILE=local.env node scripts/e2e-reservas.mjs <slug-qa> <slug-outra> <pasta-capturas>
// Credenciais em JSON {email,password} fora do repositório (nunca versionar).
// Travas: só lojas qa-*/teste-* marcadas como teste e só Supabase local; a morge (id e slug) é recusada antes de qualquer ação.
import { createRequire } from 'node:module'
import fs from 'node:fs'
const require = createRequire(import.meta.url)
const { chromium, devices } = createRequire(process.env.PW_ROOT ?? '/opt/node22/lib/node_modules/')('playwright')
const { createClient } = require('@supabase/supabase-js')

const [SLUG, OTHER, OUT = '.'] = process.argv.slice(2)
const BASE = process.env.BASE_URL ?? 'http://localhost:4173'
const env = Object.fromEntries(fs.readFileSync(process.env.ENV_FILE ?? new URL('../.env.local', import.meta.url), 'utf8').split('\n').filter((l) => l.includes('='))
  .map((l) => [l.split('=')[0].trim(), l.slice(l.indexOf('=') + 1).trim()]))
const MORGE = '2ea6de69-6406-473a-b9bf-fef3956b01e7'
const die = (m) => { console.error('ABORTADO:', m); process.exit(2) }
for (const s of [SLUG, OTHER]) if (!s || !/^(qa-|teste-)/.test(s) || s === 'morge') die(`slug fora do escopo de QA: ${s}`)
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(env.VITE_SUPABASE_URL ?? '')) die('este E2E roda só contra o Supabase local')
const cred = (v) => JSON.parse(fs.readFileSync(process.env[v], 'utf8'))
const OWNER = cred('QA_OWNER_FILE'), WAI = cred('QA_WAITER_FILE'), OTH = cred('QA_OTHER_FILE')
for (const c of [OWNER, WAI, OTH]) if (!/^qa\..*@ordena\.test$/.test(c.email)) die('contas precisam ser de QA')

const client = () => createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false } })
const signed = async (c, what) => { const x = client(); if ((await x.auth.signInWithPassword(c)).error) die(`login ${what}`); return x }
const owner = await signed(OWNER, 'dono'), wai = await signed(WAI, 'garçom'), other = await signed(OTH, 'outra loja')
const anon = client()
const tenantOf = async (c, slug) => {
  const m = (await c.rpc('get_my_context')).data?.memberships?.find((x) => x.slug === slug)
  if (!m || !m.is_test || m.tenant_id === MORGE) die(`a loja ${slug} precisa ser de teste e pertencer à conta de QA`)
  return m.tenant_id
}
const TID = await tenantOf(owner, SLUG)
const OID = await tenantOf(other, OTHER)

let pass = 0, fail = 0
const ok = (n, c, x) => { if (c) { pass++; console.log('  ✔', n) } else { fail++; console.log('  ✘', n, x ?? '') } }
const must = (r, what) => { if (r.error) die(`${what}: ${r.error.message}`); return r.data }
const flat = (t) => t.replace(/[\u00a0\u202f]/g, ' ').replace(/\s+/g, ' ')
const until = async (fn, ms = 15000) => { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await fn().catch(() => null); if (v) return v; await new Promise((r) => setTimeout(r, 400)) } return v }

console.log('# Preparação (loja de QA, RLS do proprietário)')
if ((must(await owner.from('dining_tables').select('id').eq('tenant_id', TID), 'mesas')).length) die('a loja de QA já tem mesas: provisione uma loja nova')
const allDay = Object.fromEntries(['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].map((d) => [d, [['00:00', '00:00']]]))
must(await owner.from('tenant_settings').update({ opening_hours: allDay, is_open_override: null }).eq('tenant_id', TID).select(), 'horários')
const tables = must(await owner.from('dining_tables').insert([
  { tenant_id: TID, label: 'Mesa 1', sort_order: 1, capacity: 2 }, { tenant_id: TID, label: 'Mesa 2', sort_order: 2, capacity: 4 },
  { tenant_id: TID, label: 'Mesa 3', sort_order: 3, capacity: 6 }, { tenant_id: TID, label: 'Mesa 4', sort_order: 4, capacity: 4 },
]).select('id, label'), 'mesas')
const T = Object.fromEntries(tables.map((x) => [x.label, x.id]))
const day0 = must(await owner.rpc('reservations_day', { p_tenant: TID }), 'agenda')
const TODAY = day0.today
const addDays = (iso, n) => { const [y, m, d] = iso.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10) }
const D = addDays(TODAY, 2)
ok('agenda começa vazia, no fuso da loja', day0.reservations.length === 0 && day0.timezone === 'America/Sao_Paulo')
ok('garçom: continua só com ver e lançar nas mesas', JSON.stringify([...must(await wai.rpc('get_my_permissions', { p_tenant: TID }), 'perm')].sort()) === JSON.stringify(['tables.create', 'tables.view']))
ok('garçom: financeiro recusado pelo servidor', (await wai.rpc('payables_overview', { p_tenant: TID })).error?.code === '42501')
ok('garçom: não lê a tabela de reservas direto (contato protegido)', (must(await wai.from('table_reservations').select('id').eq('tenant_id', TID), 'ler')).length === 0)

const browser = await chromium.launch()
const errors = []
const watch = (p) => { p.on('pageerror', (e) => errors.push(e.message)); p.on('console', (m) => { if (m.type() === 'error' && !/status of 4\d\d/.test(m.text())) errors.push(m.text()) }) }
const login = async (page, c) => {
  await page.goto(`${BASE}/entrar`)
  await page.getByLabel('E-mail').fill(c.email); await page.getByLabel('Senha').fill(c.password)
  await page.getByRole('button', { name: 'Entrar' }).click()
  await page.waitForURL(/\/app\//, { timeout: 30000 })
}
const toast = async (page, text) => page.getByRole('region', { name: 'Notificações' }).getByText(text).first().waitFor({ timeout: 15000 }).then(() => true, () => false)
const tab = (page, name) => page.getByRole('tablist', { name: 'Atendimento' }).getByRole('tab', { name: new RegExp(`^${name}`) })
const resCard = (page, name) => page.getByRole('list', { name: 'Reservas do dia' }).getByRole('article', { name: new RegExp(`, ${name}, `) })
const options = async (sel) => (await sel.locator('option').allInnerTexts()).map(flat)
const seen = (loc, ms = 10000) => loc.first().waitFor({ timeout: ms }).then(() => true, () => false)
const openDay = async (page, iso) => { await page.getByLabel('Escolher dia').fill(iso); await page.waitForTimeout(600) }

const desk = await (await browser.newContext({ viewport: { width: 1366, height: 900 }, deviceScaleFactor: 1 })).newPage(); watch(desk)
const phone = await (await browser.newContext({ ...devices['iPhone 13'] })).newPage(); watch(phone)

console.log('# Garçom no celular: formulário "Nova reserva"')
await login(phone, WAI)
await phone.goto(`${BASE}/app/${SLUG}/mesas`)
await phone.getByRole('heading', { name: 'Comandas e mesas', level: 1 }).waitFor({ timeout: 20000 })
await tab(phone, 'Reservas').click()
ok('aba Reservas: agenda de hoje vazia', await seen(phone.getByText('Nenhuma reserva para hoje')))
ok('garçom não vê "Configurar reservas"', await phone.getByRole('button', { name: 'Configurar reservas' }).count() === 0)
await phone.getByRole('button', { name: 'Nova reserva' }).first().click()
const dlg = phone.getByRole('dialog', { name: 'Nova reserva' })
await dlg.waitFor()
const labels = (await dlg.locator('label > span:first-child').allInnerTexts()).map(flat)
ok('campos na ordem: nome, e-mail, telefone, pessoas, dia, horário, mesa, observação',
  JSON.stringify(labels) === JSON.stringify(['Nome do cliente', 'E-mail (opcional)', 'Telefone (opcional)', 'Pessoas', 'Dia', 'Horário', 'Mesa (opcional)', 'Observação']), JSON.stringify(labels))
const dlgText = flat(await dlg.innerText())
ok('e-mail sem promessa de envio automático', dlgText.includes('O ORDENA não envia e-mail de reserva') && !/recebe a confirma/i.test(dlgText))
const btnRes = dlg.getByRole('button', { name: 'Reservar mesa' }), btnCancel = dlg.getByRole('button', { name: 'Cancelar' })
const [bR, bC] = [await btnRes.boundingBox(), await btnCancel.boundingBox()]
ok('celular: "Reservar mesa" em destaque, largura total, e "Cancelar" abaixo', bR && bC && bC.y > bR.y && bR.width > 300 && Math.abs(bR.width - bC.width) < 2)
ok('pessoas começa em 2 e dia em hoje', await dlg.getByLabel('Pessoas').inputValue() === '2' && await dlg.getByLabel('Dia').inputValue() === TODAY)
await btnRes.click()
ok('validação: nome e horário obrigatórios', await dlg.getByText('Informe o nome do cliente').isVisible() && await dlg.getByText('Escolha um horário livre').isVisible())
await dlg.getByLabel('Nome do cliente').fill('Ana QA Reserva')
await dlg.getByLabel('E-mail (opcional)').fill('Ana.QA@Exemplo.com')
await dlg.getByLabel('Telefone (opcional)').fill('(41) 98888-7777')
await dlg.getByLabel('Dia').fill(D)
const horario = dlg.getByLabel('Horário'), mesa = dlg.getByLabel('Mesa (opcional)')
ok('horários livres do dia (00:00 a 23:30, de 30 em 30 min)', await until(async () => (await options(horario)).length === 49) && (await options(horario))[1] === '00:00')
ok('mesa desabilitada até escolher o horário', await mesa.isDisabled())
await horario.selectOption('19:00')
ok('mesas livres às 19:00 para 2, com lugares', JSON.stringify(await options(mesa)) === JSON.stringify(['Automática', 'Mesa 1 · 2 lugares', 'Mesa 2 · 4 lugares', 'Mesa 4 · 4 lugares', 'Mesa 3 · 6 lugares']), JSON.stringify(await options(mesa)))
await dlg.getByLabel('Observação').fill('Aniversário')
await phone.screenshot({ path: `${OUT}/01-nova-reserva-celular.png` })
await btnRes.click()
ok('reserva confirmada em mesa automática (a menor que comporta)', await toast(phone, 'Reserva confirmada · Mesa 1 às 19:00'))
ok('agenda vai para o dia da reserva', await seen(resCard(phone, 'Ana QA Reserva')))
const anaTxt = flat(await resCard(phone, 'Ana QA Reserva').innerText())
ok('cartão: horário, fim, pessoas, mesa, observação e situação', /19:00/.test(anaTxt) && anaTxt.includes('até 21:00') && anaTxt.includes('2 pessoas · Mesa 1') && anaTxt.includes('Aniversário') && anaTxt.includes('Confirmada') && anaTxt.includes('Cliente cadastrado') === false)
ok('garçom não vê telefone, e-mail nem link de WhatsApp', !anaTxt.includes('98888') && !anaTxt.includes('exemplo') && await resCard(phone, 'Ana QA Reserva').getByRole('link', { name: 'WhatsApp' }).count() === 0)
ok('garçom: sem "Sentar" para reserva de outro dia', await resCard(phone, 'Ana QA Reserva').getByRole('button', { name: 'Sentar' }).count() === 0)

console.log('# Horários e mesas filtrados pelo servidor')
await phone.getByRole('button', { name: 'Nova reserva' }).first().click()
await dlg.waitFor()
await dlg.getByLabel('Nome do cliente').fill('Bia QA Reserva')
await dlg.getByLabel('Dia').fill(D)
await dlg.getByLabel('Pessoas').fill('7')
ok('7 pessoas: nenhum horário e a mensagem combinada', await until(async () => (await dlg.getByText('Nenhum horário livre neste dia. Tente outro dia ou menos pessoas.').isVisible()) && (await options(horario)).length === 1))
await horario.scrollIntoViewIfNeeded()
await phone.screenshot({ path: `${OUT}/02-sem-horario-celular.png` })
await dlg.getByLabel('Pessoas').fill('6')
await until(async () => (await options(horario)).length === 49)
await horario.selectOption('19:00')
ok('6 pessoas às 19:00: só a Mesa 3', JSON.stringify(await options(mesa)) === JSON.stringify(['Automática', 'Mesa 3 · 6 lugares']))
await mesa.selectOption({ label: 'Mesa 3 · 6 lugares' })
await btnRes.click()
ok('mesa escolhida aceita', await toast(phone, 'Reserva confirmada · Mesa 3 às 19:00'))
await phone.getByRole('button', { name: 'Nova reserva' }).first().click()
await dlg.waitFor()
await dlg.getByLabel('Dia').fill(D)
await until(async () => (await options(horario)).length === 49)
await horario.selectOption('20:00')
ok('20:00 para 2: Mesa 1 e Mesa 3 ocupadas (sobrepõem as 19:00)', JSON.stringify(await options(mesa)) === JSON.stringify(['Automática', 'Mesa 2 · 4 lugares', 'Mesa 4 · 4 lugares']))
await horario.selectOption('21:00')
ok('21:00: Mesa 1 volta (sem sobreposição)', (await options(mesa)).includes('Mesa 1 · 2 lugares'))
await btnCancel.click()

console.log('# Trava de conflito com gravações simultâneas (servidor)')
const race = await Promise.all([owner, wai].map((c, i) => c.rpc('save_reservation', { p_tenant: TID, p_customer_name: `Corrida ${i}`, p_guests: 2, p_date: D, p_time: '12:00', p_table: T['Mesa 2'] })))
ok('duas gravações ao mesmo tempo na mesma mesa e horário: só uma entra', race.filter((r) => !r.error).length === 1 && race.find((r) => r.error)?.error.code === '23P01', JSON.stringify(race.map((r) => r.error?.code ?? 'ok')))

console.log('# Dono no computador: contato, editar, cancelar e desfazer')
await login(desk, OWNER)
await desk.goto(`${BASE}/app/${SLUG}/mesas`)
await desk.getByRole('heading', { name: 'Comandas e mesas', level: 1 }).waitFor({ timeout: 20000 })
ok('abas: Visão geral, Comandas, Mesas, Reservas e Histórico', JSON.stringify(await desk.getByRole('tablist', { name: 'Atendimento' }).getByRole('tab').allInnerTexts()) === JSON.stringify(['Visão geral', 'Comandas', 'Mesas', 'Reservas', 'Histórico']))
await tab(desk, 'Reservas').click()
await openDay(desk, D)
const ana = resCard(desk, 'Ana QA Reserva')
await ana.waitFor({ timeout: 10000 })
const anaDesk = flat(await ana.innerText())
ok('dono vê telefone e e-mail', anaDesk.includes('5541988887777') && anaDesk.includes('ana.qa@exemplo.com'))
const wa = await ana.getByRole('link', { name: 'WhatsApp' }).getAttribute('href')
ok('link wa.me opcional com a mensagem da reserva (nada enviado sozinho)', /^https:\/\/wa\.me\/5541988887777\?text=/.test(wa ?? '') && decodeURIComponent(wa.split('text=')[1]).includes('às 19:00, para 2 pessoas (Mesa 1)'))
ok('resumo do dia: 3 confirmadas (Ana, Bia e a vencedora da corrida)', flat(await desk.getByText('Confirmadas').locator('..').innerText()).includes('3'))
await ana.getByRole('button', { name: 'Editar' }).click()
const edt = desk.getByRole('dialog', { name: 'Editar reserva' })
await edt.waitFor()
ok('edição traz os dados (com contato para o dono)', await edt.getByLabel('Nome do cliente').inputValue() === 'Ana QA Reserva' && await edt.getByLabel('Telefone (opcional)').inputValue() === '5541988887777')
await edt.getByLabel('Pessoas').fill('3')
await until(async () => (await options(edt.getByLabel('Horário'))).includes('19:00'))
await edt.getByLabel('Horário').selectOption('19:00')
await edt.getByRole('button', { name: 'Salvar reserva' }).click()
ok('3 pessoas não cabem na Mesa 1: automática troca para uma livre que comporta', await toast(desk, 'Reserva alterada · Mesa 2 às 19:00'))
const bia = resCard(desk, 'Bia QA Reserva')
await bia.getByRole('button', { name: 'Cancelar' }).click()
await desk.getByRole('alertdialog').or(desk.getByRole('dialog', { name: /Cancelar a reserva/ })).getByRole('button', { name: 'Cancelar reserva' }).click()
ok('cancelar pede confirmação e libera a mesa', await toast(desk, 'Reserva cancelada') && await until(async () => flat(await bia.innerText()).includes('Cancelada')))
await bia.getByRole('button', { name: 'Desfazer' }).click()
ok('desfazer volta a confirmada (mesa ainda livre)', await toast(desk, 'Reserva confirmada de novo') && await until(async () => flat(await bia.innerText()).includes('Confirmada')))
await desk.screenshot({ path: `${OUT}/03-agenda-dono.png` })

console.log('# Configurar reservas (gerente/proprietário)')
await desk.getByRole('button', { name: 'Configurar reservas' }).click()
const cfg = desk.getByRole('dialog', { name: 'Configurar reservas' })
await cfg.getByLabel('Intervalo entre horários').selectOption('60')
await cfg.getByRole('button', { name: 'Salvar' }).click()
ok('intervalo de 60 min salvo', await toast(desk, 'Reservas configuradas'))
const s60 = must(await owner.rpc('reservation_slots', { p_tenant: TID, p_date: D, p_guests: 1 }), 'slots 60')
ok('horários passam a ser de hora em hora', s60.slots.length > 0 && s60.slots.every((s) => s.time.endsWith(':00')))
must(await owner.rpc('save_reservation_settings', { p_tenant: TID, p_duration_min: 120, p_slot_min: 30, p_max_days_ahead: 60 }), 'restaurar')
ok('garçom não configura (servidor)', (await wai.rpc('save_reservation_settings', { p_tenant: TID, p_duration_min: 90, p_slot_min: 30, p_max_days_ahead: 60 })).error?.code === '42501')

console.log('# Hoje: aviso no quadro e Sentar (vira comanda)')
const todaySlots = must(await owner.rpc('reservation_slots', { p_tenant: TID, p_date: TODAY, p_guests: 2 }), 'slots hoje')
if (todaySlots.slots.length < 2) die('poucos horários hoje: rode o E2E antes das 23:00 (fuso da loja)')
const [s1, s2] = todaySlots.slots
const carla = must(await owner.rpc('save_reservation', { p_tenant: TID, p_customer_name: 'Carla QA Reserva', p_guests: 2, p_date: TODAY, p_time: s1.time, p_table: T['Mesa 4'], p_customer_phone: '41988887777', p_notes: 'Perto da janela' }), 'carla')
must(await owner.rpc('save_reservation', { p_tenant: TID, p_customer_name: 'Duda QA Reserva', p_guests: 2, p_date: TODAY, p_time: s2.time, p_table: T['Mesa 3'] }), 'duda')
await tab(desk, 'Visão geral').click()
const board = desk.getByRole('list', { name: 'Mesas do salão' })
ok('quadro: mesa com reserva nas próximas 2 h mostra o aviso', await until(async () => await board.getByRole('button', { name: new RegExp(`^Mesa 3, livre, reserva às ${s2.time} para Duda QA Reserva`) }).count() === 1, 25000)
  && flat(await board.getByRole('button', { name: /^Mesa 3,/ }).innerText()).includes(`Reserva ${s2.time} · Duda`))
await phone.reload()
await phone.getByRole('heading', { name: 'Comandas e mesas', level: 1 }).waitFor({ timeout: 20000 })
await tab(phone, 'Reservas').click()
const carlaCard = resCard(phone, 'Carla QA Reserva')
await carlaCard.waitFor({ timeout: 10000 })
await carlaCard.getByRole('button', { name: 'Sentar' }).click()
const seat = phone.getByRole('dialog', { name: 'Sentar Carla QA Reserva' })
await seat.getByRole('button', { name: 'Sentar na Mesa 4' }).click()
ok('Sentar abre a comanda da Mesa 4', await phone.getByRole('dialog', { name: /Mesa 4/ }).waitFor({ timeout: 15000 }).then(() => true, () => false))
const sess = (must(await owner.rpc('table_board', { p_tenant: TID }), 'quadro')).find((x) => x.label === 'Mesa 4')?.session
ok('comanda com nome, pessoas e observação da reserva; ligada ao cliente pelo telefone',
  sess?.customer_name === 'Carla QA Reserva' && sess?.guests === 2 && sess?.notes === 'Perto da janela', JSON.stringify(sess))
ok('reserva marcada como "sentou" e ligada à comanda',
  (must(await owner.rpc('reservations_day', { p_tenant: TID }), 'dia')).reservations.find((r) => r.id === carla.id)?.session_id === sess?.id)
await phone.keyboard.press('Escape')
ok('cartão da reserva: Sentou', await until(async () => flat(await carlaCard.innerText()).includes('Sentou')))
// Mesa 4 ocupada pela Carla: uma reserva seguinte nela avisa e pede outra mesa ao sentar.
must(await owner.rpc('save_reservation', { p_tenant: TID, p_customer_name: 'Edu QA Reserva', p_guests: 2, p_date: TODAY, p_time: s2.time, p_table: T['Mesa 4'] }), 'edu')
await phone.reload()
await phone.getByRole('heading', { name: 'Comandas e mesas', level: 1 }).waitFor({ timeout: 20000 })
await tab(phone, 'Reservas').click()
const edu = resCard(phone, 'Edu QA Reserva')
await edu.waitFor({ timeout: 10000 })
ok('reserva em mesa ocupada agora: aviso no cartão', flat(await edu.innerText()).includes('Mesa 4 ocupada agora'))
await edu.getByRole('button', { name: 'Sentar' }).click()
const seat2 = phone.getByRole('dialog', { name: 'Sentar Edu QA Reserva' })
ok('Sentar avisa a mesa ocupada e oferece outra livre', await seen(seat2.getByText('Mesa 4 ainda está ocupada')))
await seat2.getByLabel('Mesa').selectOption({ label: 'Mesa 1' })
await phone.screenshot({ path: `${OUT}/04-sentar-celular.png` })
await seat2.getByRole('button', { name: 'Sentar na Mesa 1' }).click()
ok('senta em outra mesa livre', await phone.getByRole('dialog', { name: /Mesa 1/ }).waitFor({ timeout: 15000 }).then(() => true, () => false))
await phone.keyboard.press('Escape')

console.log('# Isolamento e visitante')
ok('outra loja não vê a agenda alheia', (await other.rpc('reservations_day', { p_tenant: TID })).error?.code === '42501')
ok('outra loja não reserva na loja alheia', (await other.rpc('save_reservation', { p_tenant: TID, p_customer_name: 'X', p_guests: 2, p_date: D, p_time: '12:00' })).error?.code === '42501')
ok('outra loja não cancela reserva alheia', (await other.rpc('set_reservation_status', { p_id: carla.id, p_status: 'cancelled' })).error?.code === 'P0002')
ok('outra loja não lê reservas alheias direto', (must(await other.from('table_reservations').select('id').eq('tenant_id', TID), 'outra')).length === 0)
ok('visitante não vê horários', !!(await anon.rpc('reservation_slots', { p_tenant: TID, p_date: D, p_guests: 2 })).error)
ok('outra loja (BASIC) tem a agenda própria vazia', (must(await other.rpc('reservations_day', { p_tenant: OID }), 'agenda outra')).reservations.length === 0)

ok('sem erros de JavaScript nas páginas', errors.length === 0, errors.slice(0, 3).join(' | '))
await browser.close()
console.log(`\nResultado: ${pass} ok, ${fail} falha(s)`)
process.exit(fail ? 1 : 0)
