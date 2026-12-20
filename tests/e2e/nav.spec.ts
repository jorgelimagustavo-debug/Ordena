// Estrutura e navegação dos painéis (migrado de scripts/e2e-nav.mjs, mesmas verificações por tamanho de tela).
// Parte 1: painel do estabelecimento numa loja de QA (só leitura: navega, não salva nada).
// Parte 2: painel MASTER com o Supabase SIMULADO no navegador (route): nenhuma chamada ao projeto real
//          e nenhum acesso de administrador concedido a ninguém.
import type { Locator, Page } from '@playwright/test'
import { test } from './helpers/fixtures'
import type { Layout } from './helpers/fixtures'
import { check } from './helpers/checks'
import { bodyScrollFree, bodyScrollLocked, focusInside, isCurrent, loginUI, noHorizontalScroll, watchPage } from './helpers/page'
import { SUPABASE_URL } from './helpers/env'

const GROUPS = ['Operação do Dia', 'Gestão', 'Configurações e Conta']
const MASTER = ['Indicadores', 'Estabelecimentos', 'Planos e recursos', 'Simulador', 'Auditoria', 'Parâmetros']

async function shell(page: Page, layout: Layout, navName: string) {
  const nav = page.getByRole('navigation', { name: navName })
  const bar = page.getByRole('navigation', { name: 'Atalhos' })
  if (layout === 'mobile') {
    // no celular o menu completo fica na gaveta; a navegação visível é a barra de atalhos
    await bar.getByRole('link').nth(1).waitFor({ timeout: 20_000 })
    await check('celular: menu completo fora da tela até abrir a gaveta', async () => (await nav.count()) === 0)
  } else {
    await nav.getByRole('link').nth(2).waitFor({ timeout: 20_000 }) // itens aparecem depois que as permissões carregam
    await check(`${layout}: uma única navegação "${navName}" visível`, async () => (await nav.count()) === 1 && (await nav.isVisible()), () => nav.count())
  }
  const aside = page.locator('aside')
  if (layout === 'desktop') {
    await check('desktop: barra lateral de 248 px e sem barra de atalhos', async () => Math.round((await aside.boundingBox())!.width) === 248 && !(await bar.isVisible()))
  } else if (layout === 'rail') {
    await check('tablet em retrato: navegação continua na tela (trilho de 72 px)', async () => (await aside.isVisible()) && Math.round((await aside.boundingBox())!.width) === 72)
    await check('tablet: sem barra de atalhos (o trilho já está visível)', async () => !(await bar.isVisible()))
  } else {
    await check('celular: sem barra lateral; barra de atalhos visível', async () => !(await aside.isVisible()) && (await bar.isVisible()))
  }
  return { nav, bar }
}

// Gaveta: foco preso, Esc fecha e devolve o foco, X com 44 px dentro do painel, navegar fecha.
async function drawer(page: Page, opener: Locator, navName: string, target: string, url: RegExp) {
  // com a gaveta aberta o fundo fica inerte e o getByRole não acha mais o botão: guarda a referência antes
  const openerEl = (await opener.elementHandle())!
  await opener.click()
  const dlg = page.getByRole('dialog', { name: navName })
  await dlg.waitFor({ timeout: 5_000 })
  await page.waitForTimeout(300)
  await check('gaveta abre como diálogo com o nome do menu e foco dentro', focusInside(page, 'dialog'))
  await check('botão do menu informa aria-expanded', async () => (await openerEl.getAttribute('aria-expanded')) === 'true')
  let trapped = true
  for (let i = 0; i < 45 && trapped; i++) { await page.keyboard.press('Tab'); trapped = await focusInside(page, 'dialog') }
  await check('Tab não sai da gaveta', trapped)
  const x = (await dlg.getByRole('button', { name: 'Fechar menu' }).boundingBox())!, d = (await dlg.boundingBox())!
  await check('"Fechar menu" com 44 px, dentro do painel', x.width >= 44 && x.height >= 44 && x.x >= d.x && x.x + x.width <= d.x + d.width + 0.5, JSON.stringify(x))
  await check('rolagem do fundo travada com a gaveta aberta', bodyScrollLocked(page))
  await page.keyboard.press('Escape')
  await dlg.waitFor({ state: 'detached', timeout: 5_000 }).catch(() => {})
  await check('Esc fecha e o foco volta ao botão do menu', async () => !(await dlg.isVisible()) && (await openerEl.evaluate(async (e) => { await new Promise((r) => setTimeout(r, 0)); return e === document.activeElement })))
  await check('rolagem do fundo liberada ao fechar', bodyScrollFree(page))
  await opener.click(); await dlg.waitFor()
  await dlg.getByRole('link', { name: target, exact: true }).click()
  await page.waitForURL(url, { timeout: 15_000 })
  await dlg.waitFor({ state: 'detached', timeout: 5_000 }).catch(() => {})
  await check(`gaveta: "${target}" navega e a gaveta fecha`, async () => !(await dlg.isVisible()))
}

test.describe('Navegação dos painéis', () => {
  test('painel do estabelecimento (loja de QA, só leitura)', async ({ page, qa, layout }, testInfo) => {
    const w = watchPage(page, { readRpc: /^(get_|quote_|storefront_readiness)/ })
    await loginUI(page, qa.account)
    await page.goto(`/app/${qa.slug}/design-system`)
    await page.getByRole('heading', { name: 'ORDENA Design System' }).waitFor({ timeout: 20_000 })
    const { nav, bar } = await shell(page, layout, 'Menu do estabelecimento')
    await check('conteúdo da página aparece', async () => (await page.locator('main').innerText()).length > 0)

    if (layout !== 'mobile') {
      for (const g of GROUPS) await check(`grupo "${g}" na navegação`, async () => (await nav.getByRole('list', { name: g }).count()) === 1)
      const inGroup = async (g: string, names: string[]) => {
        for (const n of names) if ((await nav.getByRole('list', { name: g }).getByRole('link', { name: n, exact: true }).count()) !== 1) return false
        return true
      }
      await check('Operação do Dia contém Pedidos, Comandas e mesas, Cozinha, Central de Despacho e Entregas',
        () => inGroup('Operação do Dia', ['Pedidos', 'Comandas e mesas', 'Cozinha', 'Central de Despacho', 'Entregas']))
      await check('Gestão contém Resumo do dia, ORDENA Insight e Relatórios', () => inGroup('Gestão', ['Resumo do dia', 'ORDENA Insight', 'Relatórios']))
      await check('Configurações e Conta contém Configurações e Plano e assinatura', () => inGroup('Configurações e Conta', ['Configurações', 'Plano e assinatura']))
      // contrato do e2e-shift: o item do menu continua com o mesmo nome e visível
      await check('item "Resumo do dia" visível no menu (contrato E2E)', nav.getByRole('link', { name: 'Resumo do dia' }).isVisible())
      // fundo da barra lateral acompanha a página inteira e o menu continua na tela ao rolar
      const h = await page.evaluate(() => ({ aside: Math.round(document.querySelector('aside')!.getBoundingClientRect().height), doc: document.documentElement.scrollHeight, vh: innerHeight }))
      await check('coluna da barra lateral cobre a página toda (fundo não acaba ao rolar)', h.doc > h.vh && Math.abs(h.aside - h.doc) <= 1, JSON.stringify(h))
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight)); await page.waitForTimeout(200)
      const inicio = await nav.getByRole('link', { name: 'Início' }).boundingBox()
      await check('rolando até o fim, o menu continua visível no topo', !!inicio && inicio.y >= 0 && inicio.y < h.vh)
      await check('no fim da página, o canto inferior esquerdo ainda é a barra lateral', page.evaluate(() => !!document.elementFromPoint(8, innerHeight - 4)?.closest('aside')))
      if (layout === 'rail') {
        const lbl = await nav.getByRole('link', { name: 'Pedidos', exact: true }).evaluate((e) => ({ w: e.querySelector('span')?.getBoundingClientRect().width ?? 0, title: e.getAttribute('title'), h: e.getBoundingClientRect().height }))
        await check('trilho: só ícone, nome acessível e dica (title), alvo de 44 px', lbl.w <= 1 && lbl.title === 'Pedidos' && lbl.h >= 44, JSON.stringify(lbl))
        const opener = page.getByRole('button', { name: 'Abrir menu completo' })
        await check('trilho: botão "Abrir menu completo" com 44 px', async () => (await opener.boundingBox())!.height >= 44)
        await drawer(page, opener, 'Menu do estabelecimento', 'Cardápio', /\/cardapio$/)
        await check('trilho marca a página atual (aria-current)', isCurrent(nav.getByRole('link', { name: 'Cardápio', exact: true })))
        await check('conteúdo começa depois do trilho', async () => (await page.locator('main').boundingBox())!.x >= 72)
      } else {
        // item do último grupo: navega, fica marcado e aparece na barra lateral sem rolar a página
        await nav.getByRole('link', { name: 'Plano e assinatura' }).click()
        await page.waitForURL(/\/assinatura$/, { timeout: 15_000 })
        const cur = nav.getByRole('link', { name: 'Plano e assinatura' })
        await page.waitForTimeout(200)
        await check('desktop: página atual marcada (aria-current) e visível na lista', async () => (await isCurrent(cur))
          && (await cur.evaluate((e) => { const r = e.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight })))
        await check('desktop: sem barra superior do celular', async () => !(await page.locator('header').filter({ hasText: qa.membership.name }).first().isVisible()))
      }
    } else {
      const names = await bar.getByRole('link').allInnerTexts()
      await check('celular: atalhos Início e Pedidos + botão Menu', async () => names.some((n) => n.includes('Início')) && names.some((n) => n.includes('Pedidos'))
        && (await bar.getByRole('button', { name: 'Menu' }).isVisible()), names.join(','))
      const heights = await bar.locator('a,button').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().height)))
      await check('celular: alvos de toque da barra com 44 px ou mais', heights.every((v) => v >= 44), heights.join(','))
      await check('celular: barra superior com o nome da loja', page.locator('header').filter({ hasText: qa.membership.name }).first().isVisible())
      // nada do conteúdo fica escondido atrás da barra de atalhos
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight)); await page.waitForTimeout(200)
      const gap = await page.evaluate(() => {
        const m = document.querySelector('main')!; const last = (m.lastElementChild?.lastElementChild ?? m.lastElementChild)!
        const b = document.querySelector('nav[aria-label="Atalhos"]')!.getBoundingClientRect()
        return { last: Math.round(last.getBoundingClientRect().bottom), bar: Math.round(b.top) }
      })
      await check('celular: fim do conteúdo fica acima da barra de atalhos', gap.last <= gap.bar, JSON.stringify(gap))
      await bar.getByRole('link', { name: 'Pedidos' }).click()
      await page.waitForURL(/\/pedidos$/, { timeout: 15_000 })
      await check('celular: atalho marca a página atual (aria-current)', isCurrent(bar.getByRole('link', { name: 'Pedidos' })))
      const menuBtn = bar.getByRole('button', { name: 'Menu' })
      await menuBtn.click()
      const dlg = page.getByRole('dialog', { name: 'Menu do estabelecimento' })
      await dlg.waitFor()
      for (const g of GROUPS) await check(`gaveta: grupo "${g}"`, async () => (await dlg.getByRole('list', { name: g }).count()) === 1)
      const th = await dlg.getByRole('link').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().height)).filter((v) => v > 0))
      await check('gaveta: itens com 44 px', th.every((v) => v >= 44), th.join(','))
      await page.keyboard.press('Escape'); await dlg.waitFor({ state: 'detached' })
      await drawer(page, menuBtn, 'Menu do estabelecimento', 'Clientes', /\/clientes$/)
    }
    await check('sem rolagem lateral', noHorizontalScroll(page))
    await check('nenhuma escrita no banco', w.writes.length === 0, w.writes.join(' | '))
    await check('sem erros de JavaScript', w.errs.length === 0, w.errs.join(' | '))
    await page.evaluate(() => window.scrollTo(0, 0))
    await testInfo.attach('painel', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('painel MASTER com Supabase simulado', async ({ page, context, layout }, testInfo) => {
    test.skip(!SUPABASE_URL, 'defina VITE_SUPABASE_URL (ENV_FILE) para saber qual host simular')
    // sessão fictícia só no navegador: o token não é válido em lugar nenhum e nenhuma chamada sai para o projeto real
    const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url')
    const jwt = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: 'u1', exp: 4102444800, role: 'authenticated' })}.x`
    const session = { access_token: jwt, refresh_token: 'r', token_type: 'bearer', expires_in: 3600, expires_at: 4102444800,
      user: { id: 'u1', aud: 'authenticated', role: 'authenticated', email: 'master@exemplo.local', user_metadata: {}, app_metadata: {} } }
    const leaked: string[] = []
    await context.addInitScript(([k, v]) => localStorage.setItem(k, v), [`sb-${new URL(SUPABASE_URL).hostname.split('.')[0]}-auth-token`, JSON.stringify(session)])
    await context.route('**/*', (route) => {
      const u = route.request().url()
      if (!u.startsWith(SUPABASE_URL)) return route.continue()
      const p = new URL(u).pathname
      const json = (x: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(x) })
      if (p.endsWith('/rpc/get_my_context')) return json({ user_id: 'u1', platform_role: 'platform_owner', memberships: [] })
      if (p.includes('/rpc/')) return json(null)
      return json([])
    })
    page.on('request', (r) => { if (r.url().startsWith(SUPABASE_URL) && r.isNavigationRequest()) leaked.push(r.url()) })
    const errs: string[] = []; page.on('pageerror', (e) => errs.push(e.message))
    await page.goto('/master/estabelecimentos')
    const { nav, bar } = await shell(page, layout, 'Menu MASTER')
    if (layout === 'mobile') {
      await check('MASTER celular: 4 atalhos + Menu', async () => (await bar.getByRole('link').count()) === 4 && (await bar.getByRole('button', { name: 'Menu' }).isVisible()))
      await drawer(page, bar.getByRole('button', { name: 'Menu' }), 'Menu MASTER', 'Auditoria', /\/master\/auditoria$/)
    } else {
      const names = await nav.getByRole('link').evaluateAll((els) => els.map((e) => e.getAttribute('title') || (e.textContent ?? '').trim()))
      await check('MASTER: os 6 itens na navegação', MASTER.every((m) => names.includes(m)), names.join(','))
      await check('MASTER: Sair disponível', async () => (await nav.getByRole('button', { name: 'Sair' }).count()) === 1)
      if (layout === 'rail') await drawer(page, page.getByRole('button', { name: 'Abrir menu completo' }), 'Menu MASTER', 'Auditoria', /\/master\/auditoria$/)
      else {
        await nav.getByRole('link', { name: 'Auditoria' }).click(); await page.waitForURL(/\/master\/auditoria$/)
        await check('MASTER desktop: página atual marcada', isCurrent(nav.getByRole('link', { name: 'Auditoria' })))
      }
    }
    await check('MASTER: sem rolagem lateral', noHorizontalScroll(page))
    await check('MASTER: nenhuma chamada saiu para o projeto real', leaked.length === 0, leaked.join(' | '))
    await testInfo.attach('master', { body: await page.screenshot(), contentType: 'image/png' })
    // páginas com dados simulados vazios podem reclamar; fora do escopo da estrutura (como na suíte antiga)
    if (errs.length) testInfo.annotations.push({ type: 'aviso', description: `erros com dados simulados vazios: ${errs.join(' | ').slice(0, 300)}` })
  })
})
