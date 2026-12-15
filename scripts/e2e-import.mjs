// E2E no celular da importação de cardápio por planilha (etapa 7): Excel e CSV, recusa de arquivos inválidos,
// mapeamento de colunas, revisão com duplicados/sem preço/fórmula, mudança no cardápio durante a revisão,
// aplicação (criar/atualizar preço/ignorar), cancelamento e isolamento entre lojas.
// Uso: QA_OWNER_FILE=/caminho/qa-owner.json QA_OTHER_FILE=/caminho/qa-outro.json BASE_URL=http://localhost:4173 \
//      node scripts/e2e-import.mjs <slug-qa> <pasta-capturas>
// Os arquivos JSON têm {email,password} de contas qa.*@ordena.test (nunca versionar); a primeira SEM a loja <slug-qa>.
// Travas: só e-mails qa.*@ordena.test, só slug "qa-…", recusa a morge; tudo com contas de QA (RLS normal).
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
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

console.log('# Arquivos de teste (gerados na pasta de capturas)')
const F = (n) => `${OUT}/${n}`
// Excel real (openpyxl): duplicado de produto existente, repetido na planilha (com acento/maiúsculas), sem preço,
// fórmula sem valor salvo (não é executada), produto inativo existente, categoria nova e linha vazia.
execFileSync('python3', ['-I', '-c', `
import openpyxl, sys
wb = openpyxl.Workbook(); ws = wb.active; ws.title = 'Cardápio'
ws.append(['Categoria', 'Produto', 'Descrição', 'Preço'])
ws.append(['Pizzas', 'Calabresa', 'Calabresa e cebola', 45.9])
ws.append(['Pizzas', 'Quatro Queijos', 'Mussarela, provolone, parmesão e gorgonzola', '52,50'])
ws.append(['Pizzas', 'Frango com Catupiry', None, None])
ws.append([None, None, None, None])
ws.append(['Bebidas', 'Refrigerante 2L', None, '=10+2'])
ws.append(['Sobremesas', 'Pudim de Leite', None, 12])
ws.append(['Sobremesas', 'Petit Gâteau', 'Com sorvete', 'R$ 18,00'])
ws.append(['Sobremesas', 'Mousse de Maracujá', None, 'R$ 14,00'])
ws.append(['Pizzas', 'quatro  queijos', None, 50])
wb.save(sys.argv[1])`, F('cardapio-qa.xlsx')])
// CSV do Excel brasileiro: Windows-1252, separado por ";" e cabeçalho com outros nomes
fs.writeFileSync(F('cardapio-qa.csv'), Buffer.from('Item;Valor;Grupo\r\nAçaí 500ml;19,90;Sobremesas\r\nPão de Queijo;8,5;Lanches\r\n', 'latin1'))
fs.writeFileSync(F('falso.xlsx'), 'isto não é um Excel')
fs.writeFileSync(F('cardapio.docx'), 'PK documento do Word')
ok('arquivos gerados', ['cardapio-qa.xlsx', 'cardapio-qa.csv', 'falso.xlsx', 'cardapio.docx'].every((n) => fs.statSync(F(n)).size > 0))

console.log('# Preparação (conta de QA, RLS normal): loja, cardápio existente, publicação e um pedido')
const tid = must(await sb.rpc('create_tenant', { p_name: 'QA Importação (teste)', p_slug: SLUG, p_whatsapp: '41900000000', p_segment: 'pizzaria' }), 'criar loja')
must(await sb.from('tenant_settings').update({ accepts_pickup: true, payment_methods: ['pix'], is_open_override: true }).eq('tenant_id', tid).select('tenant_id'), 'configurar')
const cats = must(await sb.from('categories').insert(['Pizzas', 'Bebidas'].map((name, i) => ({ tenant_id: tid, name, sort_order: (i + 1) * 10 }))).select('id,name'), 'categorias')
const cid = Object.fromEntries(cats.map((c) => [c.name, c.id]))
const prods = must(await sb.from('products').insert([
  { tenant_id: tid, category_id: cid.Pizzas, name: 'Calabresa', price: 40, sort_order: 10, is_active: true },
  { tenant_id: tid, category_id: cid.Bebidas, name: 'Refrigerante lata', price: 6, sort_order: 10, is_active: true },
  { tenant_id: tid, category_id: null, name: 'Pudim de Leite', price: 10, sort_order: 10, is_active: false },
]).select('id,name'), 'produtos')
const pid = Object.fromEntries(prods.map((p) => [p.name, p.id]))
must(await sb.rpc('publish_storefront', { p_tenant: tid }), 'publicar')
const order = must(await anonSb.rpc('place_order', { p_slug: SLUG, p_customer_name: 'Cliente QA', p_customer_phone: '41900000001', p_fulfillment: 'pickup',
  p_payment_method: 'pix', p_items: [{ product_id: pid.Calabresa, quantity: 2 }] }), 'pedido')
const orderSnap = async () => JSON.stringify(must(await sb.from('order_items').select('*').eq('order_id', order.order_id).order('id'), 'itens'))
  + JSON.stringify(must(await sb.from('orders').select('total,subtotal,status').eq('id', order.order_id).single(), 'pedido'))
const orderBefore = await orderSnap()
const allProducts = async () => must(await sb.from('products').select('id,name,price,is_active,category_id,description,sort_order').eq('tenant_id', tid).order('name'), 'produtos')
const productsBefore = JSON.stringify(await allProducts())
ok('loja de QA publicada com 3 produtos (1 inativo) e 1 pedido antigo', !!order.order_id)

const errs = []
const b = await chromium.launch()
const ctx = await b.newContext({ ...devices['iPhone 13'], acceptDownloads: true })
const page = await ctx.newPage()
page.on('pageerror', (e) => errs.push(e.message))
let acceptDialogs = false
const dialogs = []
page.on('dialog', (d) => { dialogs.push(d.message()); acceptDialogs ? d.accept() : d.dismiss() })
const shot = (n, full = false) => page.screenshot({ path: `${OUT}/${n}.png`, fullPage: full })
const noHScroll = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
const fileInput = () => page.getByLabel('Arquivo da planilha')
const item = (name) => page.locator('li', { has: page.getByRole('combobox', { name: `Decisão para ${name}`, exact: true }) })
const decide = async (name, label) => {
  await page.getByRole('combobox', { name: `Decisão para ${name}`, exact: true }).selectOption({ label })
  await page.waitForTimeout(400); await page.waitForLoadState('networkidle')
}
const itemsOf = async (impId) => must(await sb.from('menu_import_items').select('name,decision,price,issues,duplicate_of').eq('import_id', impId).order('row_number'), 'itens')

console.log('# Entrar e abrir a importação pelo cardápio')
await page.goto(`${BASE}/entrar`)
await page.getByLabel('E-mail').fill(qa.email); await page.getByLabel('Senha').fill(qa.password)
await page.getByRole('button', { name: /Entrar/ }).click()
await page.waitForURL((u) => !u.pathname.startsWith('/entrar'), { timeout: 20000 })
await page.goto(`${BASE}/app/${SLUG}/cardapio`)
await page.getByRole('link', { name: 'Importar cardápio' }).click()
await page.getByRole('heading', { name: 'Importar cardápio' }).waitFor({ timeout: 20000 })
ok('link "Importar cardápio" leva à tela de importação', page.url().endsWith(`/app/${SLUG}/cardapio/importar`), page.url())
ok('sem rolagem horizontal (envio)', await noHScroll())
{ const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Baixar modelo (CSV)' }).click()])
  const txt = fs.readFileSync(await dl.path(), 'utf8')
  ok('modelo CSV só com o cabeçalho (sem produtos fictícios)', dl.suggestedFilename() === 'modelo-cardapio-ordena.csv' && txt.replace(/^\ufeff/, '').trim() === 'categoria;produto;descricao;preco', JSON.stringify(txt)) }
await shot('01-envio')

console.log('# Arquivos recusados no navegador (nada vai ao servidor)')
await fileInput().setInputFiles(F('falso.xlsx'))
ok('"Excel" falso recusado', await page.getByText('Este arquivo não é um Excel .xlsx válido.').waitFor({ timeout: 10000 }).then(() => true, () => false))
await fileInput().setInputFiles(F('cardapio.docx'))
ok('Word recusado com a lista de formatos aceitos', await page.getByText('Formato não aceito. Envie uma planilha CSV ou Excel').waitFor({ timeout: 10000 }).then(() => true, () => false))
ok('servidor: nenhuma importação criada', must(await sb.from('menu_imports').select('id').eq('tenant_id', tid), 'importações').length === 0)

console.log('# Excel: colunas reconhecidas e prévia')
await fileInput().setInputFiles(F('cardapio-qa.xlsx'))
await page.getByText('2. Confirme as colunas').waitFor({ timeout: 15000 })
const sel = (label) => page.getByRole('combobox', { name: label, exact: true })
ok('colunas detectadas pelo cabeçalho', await sel('Nome do produto (obrigatório)').inputValue() === '1' && await sel('Preço').inputValue() === '3'
  && await sel('Categoria').inputValue() === '0' && await sel('Descrição').inputValue() === '2',
  [await sel('Nome do produto (obrigatório)').inputValue(), await sel('Preço').inputValue(), await sel('Categoria').inputValue(), await sel('Descrição').inputValue()].join(','))
ok('prévia: 8 linhas com dados (linha vazia descartada)', await page.getByText('Prévia (8 linhas com dados)').isVisible())
ok('sem rolagem horizontal (mapeamento)', await noHScroll())
await shot('02-colunas')
await page.getByRole('button', { name: 'Enviar para revisão' }).click()
await page.getByRole('heading', { name: 'Revisar importação' }).waitFor({ timeout: 20000 })
const imp1 = must(await sb.from('menu_imports').select('*').eq('tenant_id', tid).single(), 'importação')
ok('servidor: rascunho em revisão, nada gravado no cardápio', imp1.status === 'review' && imp1.source_kind === 'xlsx' && imp1.file_name === 'cardapio-qa.xlsx'
  && JSON.stringify(await allProducts()) === productsBefore)

console.log('# Revisão')
const it1 = await itemsOf(imp1.id)
const byName = Object.fromEntries(it1.map((i) => [i.name, i]))
ok('servidor: 8 itens; preço "52,50" e "R$ 18,00" interpretados', it1.length === 8 && byName['Quatro Queijos'].price === 52.5 && byName['Petit Gâteau'].price === 18, JSON.stringify(it1))
ok('fórmula não executada: Refrigerante 2L fica sem preço', byName['Refrigerante 2L'].price === null && byName['Refrigerante 2L'].issues.includes('missing_price'))
ok('duplicados começam como "Ignorar"', byName.Calabresa.decision === 'skip' && byName['Pudim de Leite'].decision === 'skip' && byName['quatro queijos'].decision === 'skip')
ok('selo "Já existe" com preço atual', await item('Calabresa').getByText(/Já existe: Calabresa \(R\$\s?40,00\)/).isVisible())
ok('selo de existente inativo', await item('Pudim de Leite').getByText(/Já existe: Pudim de Leite \(R\$\s?10,00, inativo\)/).isVisible())
ok('selo "Repetido na planilha" (acentos/maiúsculas/espaços)', await item('quatro queijos').getByText('Repetido na planilha').isVisible())
ok('selos "Sem preço"', await item('Frango com Catupiry').getByText('Sem preço').isVisible() && await item('Refrigerante 2L').getByText('Sem preço').isVisible())
ok('resumo: 2 produtos precisam de preço; botão Importar bloqueado', await page.getByText('2 produtos precisam de preço').isVisible()
  && await page.getByRole('button', { name: /^Importar/ }).isDisabled())
ok('sem rolagem horizontal (revisão)', await noHScroll())
{ const f = page.getByRole('textbox', { name: 'Preço de Frango com Catupiry', exact: true })
  ok('campo sem preço destacado ("Falta o preço")', (await f.getAttribute('placeholder')) === 'Falta o preço' && (await f.getAttribute('aria-invalid')) === 'true') }
ok('preço com centavos no campo (52,50)', (await page.getByRole('textbox', { name: 'Preço de Quatro Queijos', exact: true }).inputValue()) === '52,50')
ok('barra diz o que falta para importar', await page.getByText(/Para importar: preencha o preço de 2 itens/).isVisible())
await shot('03-revisao', true)
await page.getByRole('button', { name: /^Com aviso/ }).click()
ok('filtro "Com aviso" esconde itens sem pendência', !(await item('Quatro Queijos').isVisible()) && await item('Calabresa').isVisible())
await page.getByRole('button', { name: /^Todos/ }).click()

await page.getByRole('textbox', { name: 'Preço de Frango com Catupiry', exact: true }).fill('49,90')
await page.getByRole('textbox', { name: 'Preço de Frango com Catupiry', exact: true }).blur()
await decide('Refrigerante 2L', 'Ignorar')
await decide('Calabresa', 'Atualizar preço do existente')
await page.waitForTimeout(800)
const it2 = Object.fromEntries((await itemsOf(imp1.id)).map((i) => [i.name, i]))
ok('servidor: preço digitado salvo no rascunho; decisões gravadas', it2['Frango com Catupiry'].price === 49.9 && it2['Refrigerante 2L'].decision === 'skip' && it2.Calabresa.decision === 'update', JSON.stringify(it2))
ok('botão: "Importar 4 produtos e 1 preço"', await page.getByRole('button', { name: 'Importar 4 produtos e 1 preço' }).isEnabled())
ok('ainda nada gravado no cardápio', JSON.stringify(await allProducts()) === productsBefore)

console.log('# Cardápio muda durante a revisão (outro aparelho cadastra "Petit Gateau")')
const extra = must(await sb.from('products').insert({ tenant_id: tid, category_id: null, name: 'Petit Gateau', price: 17, sort_order: 20 }).select('id').single(), 'produto extra')
await page.getByRole('button', { name: 'Importar 4 produtos e 1 preço' }).click()
ok('servidor recusa e avisa para revisar duplicados', await page.getByText('revise os itens marcados como duplicados').first().waitFor({ timeout: 15000 }).then(() => true, () => false))
ok('nada aplicado pela tentativa', must(await sb.from('menu_imports').select('status').eq('id', imp1.id).single(), 'status').status === 'review'
  && (await allProducts()).length === 4)
ok('Petit Gâteau agora marcado como já existente', await item('Petit Gâteau').getByText(/Já existe: Petit Gateau/).waitFor({ timeout: 10000 }).then(() => true, () => false))
await decide('Petit Gâteau', 'Ignorar')
await shot('04-mudou-durante', true)

console.log('# Aplicar')
const btn = page.getByRole('button', { name: 'Importar 3 produtos e 1 preço' })
ok('botão: "Importar 3 produtos e 1 preço"', await btn.waitFor({ timeout: 10000 }).then(() => btn.isEnabled(), () => false))
await btn.click()
await page.getByRole('heading', { name: 'Importação concluída' }).waitFor({ timeout: 20000 })
ok('tela final: 3 criados, 1 preço, 1 categoria, 4 ignorados', await page.getByText('3 produtos criados.').isVisible() && await page.getByText('1 preço atualizado.').isVisible()
  && await page.getByText('1 categoria nova.').isVisible() && await page.getByText('4 itens ignorados.').isVisible())
await shot('05-concluida')
const done1 = must(await sb.from('menu_imports').select('status,result').eq('id', imp1.id).single(), 'importação')
ok('servidor: importação aplicada com o resultado', done1.status === 'applied' && done1.result.created === 3 && done1.result.updated === 1 && done1.result.skipped === 4 && done1.result.categories_created === 1, JSON.stringify(done1))
const after = await allProducts()
const P = Object.fromEntries(after.map((p) => [p.name, p]))
const catsAfter = must(await sb.from('categories').select('id,name,sort_order').eq('tenant_id', tid).order('sort_order'), 'categorias')
const C = Object.fromEntries(catsAfter.map((c) => [c.name, c.id]))
ok('servidor: 7 produtos (nenhum apagado)', after.length === 7, after.map((p) => p.name).join(','))
ok('Calabresa: só o preço mudou (40 → 45,90)', P.Calabresa.price === 45.9 && P.Calabresa.description === null && P.Calabresa.category_id === cid.Pizzas && P.Calabresa.id === pid.Calabresa)
ok('novos ativos, nas categorias certas, com descrição', P['Quatro Queijos'].price === 52.5 && P['Quatro Queijos'].category_id === cid.Pizzas && P['Quatro Queijos'].is_active
  && P['Quatro Queijos'].description.startsWith('Mussarela') && P['Frango com Catupiry'].price === 49.9 && P['Mousse de Maracujá'].category_id === C.Sobremesas)
ok('categoria nova "Sobremesas" no fim; nenhuma duplicada', catsAfter.map((c) => c.name).join(',') === 'Pizzas,Bebidas,Sobremesas', catsAfter.map((c) => c.name).join(','))
ok('ignorados não criados; Pudim continua inativo e com o preço antigo', !P['Refrigerante 2L'] && !P['Petit Gâteau'] && !P['quatro queijos']
  && !P['Pudim de Leite'].is_active && P['Pudim de Leite'].price === 10 && P['Petit Gateau'].id === extra.id)
ok('novos entram depois dos existentes na categoria', P['Quatro Queijos'].sort_order > P.Calabresa.sort_order && P['Frango com Catupiry'].sort_order > P['Quatro Queijos'].sort_order)
ok('pedido antigo intacto (preço da época)', (await orderSnap()) === orderBefore)
{ const sf = must(await anonSb.rpc('get_storefront', { p_slug: SLUG }), 'vitrine')
  const names = sf.products.map((p) => p.name)
  ok('loja pública mostra os novos e o preço novo', ['Quatro Queijos', 'Frango com Catupiry', 'Mousse de Maracujá'].every((n) => names.includes(n))
    && Number(sf.products.find((p) => p.name === 'Calabresa').price) === 45.9 && !names.includes('Pudim de Leite'), names.join(',')) }
{ const u = must(await sb.from('audit_logs').select('action').eq('tenant_id', tid).in('action', ['import_created', 'import_applied']), 'auditoria')
  ok('auditoria registrou envio e aplicação', u.length === 2) }
{ const r = await sb.rpc('apply_menu_import', { p_import: imp1.id, p_activate: true })
  ok('aplicar de novo é recusado (sem duplicar)', !!r.error && (await allProducts()).length === 7, JSON.stringify(r.data)) }

console.log('# CSV (Windows-1252, ";") e cancelamento')
await page.getByRole('button', { name: 'Importar outra planilha' }).click()
await fileInput().setInputFiles(F('cardapio-qa.csv'))
await page.getByText('2. Confirme as colunas').waitFor({ timeout: 15000 })
ok('acentos corretos na prévia (Açaí, Pão de Queijo)', await page.getByRole('cell', { name: 'Açaí 500ml' }).isVisible() && await page.getByRole('cell', { name: 'Pão de Queijo' }).isVisible())
ok('colunas "Item/Valor/Grupo" reconhecidas', await sel('Nome do produto (obrigatório)').inputValue() === '0' && await sel('Preço').inputValue() === '1' && await sel('Categoria').inputValue() === '2')
await page.getByRole('button', { name: 'Enviar para revisão' }).click()
await page.getByRole('heading', { name: 'Revisar importação' }).waitFor({ timeout: 20000 })
const imp2 = must(await sb.from('menu_imports').select('*').eq('tenant_id', tid).eq('status', 'review').single(), 'importação CSV')
const it3 = await itemsOf(imp2.id)
ok('servidor: CSV com 2 itens e preços 19,90 / 8,50', imp2.source_kind === 'csv' && it3.map((i) => `${i.name}:${i.price}`).join(',') === 'Açaí 500ml:19.9,Pão de Queijo:8.5', JSON.stringify(it3))
ok('resumo: só "Lanches" é categoria nova', await page.getByText('1 categoria nova').isVisible())

console.log('# Isolamento: outra conta não vê nem mexe no rascunho')
{ const r = await otherSb.from('menu_imports').select('id').eq('id', imp2.id); ok('outra conta não lê a importação (RLS)', !r.error && r.data.length === 0) }
{ const r = await otherSb.from('menu_import_items').select('id').eq('import_id', imp2.id); ok('outra conta não lê os itens (RLS)', !r.error && r.data.length === 0) }
{ const r = await otherSb.rpc('apply_menu_import', { p_import: imp2.id, p_activate: true }); ok('outra conta não aplica (42501)', r.error?.code === '42501', JSON.stringify(r.error)) }
{ const r = await otherSb.rpc('menu_import_summary', { p_import: imp2.id }); ok('outra conta não lê o resumo (42501)', r.error?.code === '42501', JSON.stringify(r.error)) }
{ const itemId = must(await sb.from('menu_import_items').select('id').eq('import_id', imp2.id).limit(1).single(), 'item').id
  const r = await otherSb.rpc('update_menu_import_item', { p_item: itemId, p_patch: { price: '0,01' } }); ok('outra conta não altera item (42501)', r.error?.code === '42501', JSON.stringify(r.error))
  const r2 = await otherSb.rpc('create_menu_import', { p_tenant: tid, p_kind: 'csv', p_file_name: 'x.csv', p_rows: [{ name: 'Invasor', price: 1 }] }); ok('outra conta não cria importação na loja (42501)', r2.error?.code === '42501', JSON.stringify(r2.error))
  const r3 = await otherSb.from('menu_import_items').update({ price: 0.01 }).eq('id', itemId).select('id'); ok('escrita direta na tabela é negada', !!r3.error || r3.data.length === 0)
  const r4 = await sb.from('menu_import_items').update({ price: 0.01 }).eq('id', itemId).select('id'); ok('nem o dono escreve direto na tabela (só pelas funções)', !!r4.error || r4.data.length === 0) }
{ const r = await anonSb.from('menu_imports').select('id').limit(1); ok('visitante sem login não lê importações', !!r.error || r.data.length === 0) }

await page.getByRole('button', { name: 'Cancelar importação' }).click()
// confirmação própria (alertdialog) no lugar do window.confirm
{ const conf = page.getByRole('alertdialog')
  await conf.waitFor({ timeout: 5000 })
  ok('confirmação própria explica que nada será adicionado', (await conf.innerText()).includes('Nada será adicionado ao cardápio') && dialogs.length === 0, await conf.innerText())
  await conf.getByRole('button', { name: 'Cancelar importação' }).click() }
await page.getByText('Importação cancelada').first().waitFor({ timeout: 15000 })
ok('servidor: cancelada e nada criado', must(await sb.from('menu_imports').select('status').eq('id', imp2.id).single(), 'status').status === 'cancelled'
  && (await allProducts()).length === 7 && must(await sb.from('categories').select('id').eq('tenant_id', tid), 'cat').length === 3)
ok('sem rascunho pendente na tela', !(await page.getByText('Aguardando sua revisão').isVisible()))
ok('sem rolagem horizontal ao final', await noHScroll())
await shot('06-final')
ok('sem erros de JavaScript', errs.length === 0, errs.join(' | '))
await b.close()
console.log(`${pass}/${pass + fail} verificações aprovadas`)
process.exit(fail ? 1 : 0)
