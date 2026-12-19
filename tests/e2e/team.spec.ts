// Equipe: cadastro e convite de funcionários simplificados.
// - "Como funciona", cartões por função e o formulário: só leitura (nada é enviado), em qualquer ambiente;
// - estados de carregando, vazio e erro: simulados no navegador (page.route), sem tocar no banco;
// - adicionar, convidar, confirmar e o primeiro acesso do convidado: gravam membros e contas, por isso só rodam
//   com o Supabase local (contas @ordena.test criadas e apagadas pelo helper qa-local).
import type { BrowserContext, Page, Route } from '@playwright/test'
import { test } from './helpers/fixtures'
import { check, until } from './helpers/checks'
import { BASE_URL, isLocalSupabase } from './helpers/env'
import { publicClient } from './helpers/qa'
import { loginUI, noHorizontalScroll, watchPage } from './helpers/page'

const ROLES = ['Atendente', 'Garçom', 'Cozinha', 'Entregador', 'Gerente']
const MAILPIT = (process.env.MAILPIT_URL ?? 'http://127.0.0.1:54324').replace(/\/$/, '')

async function openTeam(page: Page, slug: string) {
  await page.goto(`/app/${slug}/equipe`)
  await page.getByRole('heading', { name: 'Equipe', exact: true }).waitFor({ timeout: 20_000 })
}

/** Leituras de tenant_users: falham, nunca respondem ou voltam só com o proprietário (equipe vazia). */
async function membersReads(page: Page, how: 'offline' | 'hang' | 'only-owner') {
  const pattern = /\/rest\/v1\/tenant_users\?/
  const handler = async (route: Route) => {
    if (route.request().method() !== 'GET') return route.continue()
    if (how === 'hang') return
    if (how === 'offline') return route.abort('internetdisconnected')
    const res = await route.fetch()
    const rows = (await res.json()) as { is_owner: boolean }[]
    return route.fulfill({ response: res, json: rows.filter((r) => r.is_owner) })
  }
  await page.route(pattern, handler)
  return () => page.unroute(pattern, handler)
}

/** Com STAFF_INVITE_URL (só local), a chamada à função staff-invite vai para o código da função servido à parte. */
async function forwardStaffInvite(ctx: BrowserContext) {
  const target = process.env.STAFF_INVITE_URL
  if (!target) return
  await ctx.route('**/functions/v1/staff-invite', async (route) => {
    const r = route.request()
    const res = await fetch(target, { method: r.method(), headers: r.headers(), body: r.postData() ?? undefined })
    await route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), body: Buffer.from(await res.arrayBuffer()) })
  })
}

/** Link do e-mail de convite capturado pelo Mailpit do Supabase local. */
async function inviteLink(email: string): Promise<string | null> {
  return until(async () => {
    const list = await (await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`)).json() as { messages: { ID: string }[] }
    if (!list.messages?.length) return null
    const msg = await (await fetch(`${MAILPIT}/api/v1/message/${list.messages[0].ID}`)).json() as { HTML: string }
    return /href="([^"]+type=invite[^"]*)"/.exec(msg.HTML)?.[1]?.replace(/&amp;/g, '&') ?? null
  }, 20_000, 500)
}

test.describe('Equipe: cadastro e convite de funcionários', () => {
  test('como funciona, cartões por função e formulário enxuto (só leitura)', async ({ page, qa }) => {
    const w = watchPage(page)
    await loginUI(page, qa.account)
    await openTeam(page, qa.slug)
    const how = page.getByRole('region', { name: 'Como funciona em 3 passos' })
    await check('"Como funciona em 3 passos" visível', how.isVisible())
    await check('três passos numerados', how.getByRole('listitem').count().then((n) => n === 3))
    await check('explica o login do funcionário (/entrar)', how.getByText(/\/entrar/).isVisible())

    await page.getByRole('button', { name: 'Adicionar funcionário', exact: true }).click()
    const dlg = page.getByRole('dialog', { name: 'Adicionar funcionário' })
    await dlg.waitFor()
    const group = dlg.getByRole('group', { name: 'Função' })
    for (const r of ROLES) await check(`cartão da função ${r}`, group.getByRole('radio', { name: r, exact: true }).isVisible())
    await check('papel de proprietário não é oferecido', group.getByRole('radio', { name: 'Proprietário' }).count().then((n) => n === 0))
    await check('começa em Atendente', group.getByRole('radio', { name: 'Atendente', exact: true }).isChecked())
    await check('cada cartão diz o que a pessoa acessa', group.getByRole('radio', { name: 'Cozinha', exact: true })
      .evaluate((el) => document.getElementById(el.getAttribute('aria-describedby') ?? '')?.textContent ?? '').then((t) => /fila da cozinha/.test(t)))
    await group.getByRole('radio', { name: 'Entregador', exact: true }).check()
    await check('escolher outra função muda a seleção', group.getByRole('radio', { name: 'Entregador', exact: true }).isChecked())

    const perms = dlg.locator('details').filter({ hasText: 'Ver permissões desta função' })
    await check('permissões detalhadas ficam recolhidas', perms.evaluate((d) => !(d as HTMLDetailsElement).open))
    await perms.locator('summary').click()
    await check('ao abrir, lista as permissões reais da função', perms.getByRole('listitem').count().then((n) => n >= 1))

    const add = dlg.getByRole('button', { name: 'Adicionar', exact: true })
    await check('"Adicionar" desativado sem e-mail', add.isDisabled())
    await dlg.getByLabel('E-mail de login').fill('nao-e-email')
    await check('"Adicionar" desativado com e-mail inválido', add.isDisabled())
    await dlg.getByLabel('E-mail de login').fill('pessoa@exemplo.com')
    await check('"Adicionar" liberado com e-mail válido', add.isEnabled())
    await check('formulário enxuto: nome, e-mail e WhatsApp opcional', dlg.getByRole('textbox').count().then((n) => n === 3))
    await check('sem rolagem lateral', noHorizontalScroll(page))
    await dlg.getByRole('button', { name: 'Cancelar' }).click()
    await check('"Cancelar" fecha sem enviar', dlg.waitFor({ state: 'detached' }).then(() => true, () => false))
    await check('nada gravado no banco', w.writes.length === 0, w.writes)
    await check('sem erro de JavaScript', w.errs.length === 0, w.errs)
  })

  test('estados: carregando, erro com "Tentar de novo" e vazio com atalho para o primeiro funcionário', async ({ page, qa }) => {
    test.setTimeout(90_000)
    const w = watchPage(page)
    await loginUI(page, qa.account)
    let restore = await membersReads(page, 'hang')
    await page.goto(`/app/${qa.slug}/equipe`)
    await check('carregando com texto para leitor de tela', page.getByRole('status').filter({ hasText: 'Carregando equipe' }).first().waitFor({ timeout: 10_000 }).then(() => true, () => false))
    await restore()

    restore = await membersReads(page, 'offline')
    await page.goto(`/app/${qa.slug}/equipe`)
    const err = page.getByRole('alert').filter({ has: page.getByText('Não foi possível carregar a equipe', { exact: true }) })
    await check('erro de carga claro', err.waitFor({ timeout: 15_000 }).then(() => true, () => false))
    await check('mensagem de rede em português', err.getByText('Sem conexão com o servidor.').isVisible())
    await restore()

    restore = await membersReads(page, 'only-owner')
    await err.getByRole('button', { name: 'Tentar de novo' }).click()
    await check('"Tentar de novo" recupera a tela', page.getByRole('heading', { name: 'Equipe', exact: true }).waitFor({ timeout: 15_000 }).then(() => true, () => false))
    await check('vazio explica e orienta', page.getByText('Nenhum funcionário ainda', { exact: true }).isVisible())
    await page.getByRole('button', { name: 'Adicionar o primeiro funcionário' }).click()
    await check('atalho do vazio abre o cadastro', page.getByRole('dialog', { name: 'Adicionar funcionário' }).waitFor().then(() => true, () => false))
    await restore()
    await check('nada gravado no banco', w.writes.length === 0, w.writes)
    await check('sem erro de JavaScript', w.errs.length === 0, w.errs)
  })

  test.describe('com gravação (só Supabase local)', () => {
    test.use({ permissions: ['clipboard-read', 'clipboard-write'] })

    test('adicionar conta existente e convidar conta nova: confirmação, copiar, WhatsApp e primeiro acesso', async ({ page, context, browser, qa }, info) => {
      test.skip(!isLocalSupabase, 'grava membros e contas: só no Supabase local')
      test.setTimeout(150_000)
      const tag = `${info.project.name.replace(/[^a-z0-9]/g, '')}${info.repeatEachIndex}${Date.now().toString(36)}`
      const existing = { email: `qa.dsh.k${tag}@ordena.test`, password: `Qa-${tag}-local` }
      const fresh = `qa.dsh.n${tag}@ordena.test`
      const su = await publicClient().auth.signUp(existing)
      await check('conta existente de QA criada (local)', !su.error, su.error?.message)

      const w = watchPage(page)
      const addCalls: string[] = []
      page.on('request', (r) => { if (/\/rpc\/add_member$/.test(r.url())) addCalls.push(r.url()) })
      await forwardStaffInvite(context)
      await loginUI(page, qa.account)
      await openTeam(page, qa.slug)

      // 1) conta existente → Cozinha; duplo clique em "Adicionar" faz uma chamada só
      await page.getByRole('button', { name: 'Adicionar funcionário', exact: true }).click()
      const dlg = page.getByRole('dialog', { name: 'Adicionar funcionário' })
      await dlg.getByRole('radio', { name: 'Cozinha', exact: true }).check()
      await dlg.getByLabel('Nome').fill(`Cozinha QA ${tag}`)
      await dlg.getByLabel('E-mail de login').fill(existing.email)
      await dlg.getByRole('button', { name: 'Adicionar', exact: true }).dblclick()
      const done = page.getByRole('dialog', { name: 'Acesso do funcionário' })
      await check('confirmação aparece', done.waitFor({ timeout: 20_000 }).then(() => true, () => false))
      await check('duplo clique gera uma chamada só', addCalls.length === 1, addCalls.length)
      await check('confirmação: "Funcionário adicionado"', done.getByRole('heading', { name: 'Funcionário adicionado' }).isVisible())
      await check('resumo com função e e-mail', done.getByText('Cozinha', { exact: true }).isVisible().then(async (a) => a && await done.getByText(existing.email, { exact: true }).isVisible()))
      const message = await done.locator('pre').innerText()
      await check('mensagem com o endereço de login', message.includes('/entrar') && message.includes(existing.email))
      await done.getByRole('button', { name: 'Copiar acesso' }).click()
      await check('"Copiar acesso" copia a mensagem', until(async () => (await page.evaluate(() => navigator.clipboard.readText())) === message, 5_000).then(Boolean))
      await check('botão confirma a cópia', done.getByRole('button', { name: 'Acesso copiado' }).isVisible())
      const wa = await done.getByRole('link', { name: 'Enviar no WhatsApp' }).getAttribute('href')
      await check('WhatsApp sem número abre a escolha do contato, com a mensagem', wa === `https://wa.me/?text=${encodeURIComponent(message)}`, wa)

      // 2) conta nova → Entregador: convite por e-mail, telefone no wa.me e cadastro de entregador
      await done.getByRole('button', { name: 'Adicionar outro' }).click()
      await dlg.getByRole('radio', { name: 'Entregador', exact: true }).check()
      await dlg.getByLabel('Nome').fill(`Entregador QA ${tag}`)
      await dlg.getByLabel('E-mail de login').fill(fresh)
      await dlg.getByLabel('WhatsApp do funcionário (opcional)').fill('(41) 98888-7777')
      await dlg.getByRole('button', { name: 'Adicionar', exact: true }).click()
      await check('confirmação do convite', done.getByRole('heading', { name: 'Convite enviado' }).waitFor({ timeout: 30_000 }).then(() => true, () => false))
      await check('situação: aguardando criar a senha', done.getByText('aguardando criar a senha').isVisible())
      const wa2 = await done.getByRole('link', { name: 'Enviar no WhatsApp' }).getAttribute('href')
      await check('WhatsApp com o número informado', wa2?.startsWith('https://wa.me/5541988887777?text=') ?? false, wa2)
      await done.getByRole('button', { name: 'Criar cadastro de entregador' }).click()
      await check('cadastro de entregador ligado ao acesso', done.getByText(/Cadastro de entregador criado/).waitFor({ timeout: 15_000 }).then(() => true, () => false))
      await done.getByRole('button', { name: 'Concluir' }).click()
      for (const n of [`Cozinha QA ${tag}`, `Entregador QA ${tag}`])
        await check(`na lista: ${n}`, page.getByRole('row').filter({ hasText: n }).waitFor({ timeout: 15_000 }).then(() => true, () => false))

      // 3) primeiro acesso do convidado: link do e-mail → criar senha → painel; depois entra com a senha
      const link = await inviteLink(fresh)
      await check('e-mail de convite recebido (Mailpit local)', !!link)
      if (link) {
        const ctx2 = await browser.newContext({ baseURL: BASE_URL })
        const p2 = await ctx2.newPage()
        await p2.goto(link)
        await check('o link leva a "Crie sua senha de acesso" (não ao login sem senha)', p2.getByRole('heading', { name: 'Crie sua senha de acesso' }).waitFor({ timeout: 20_000 }).then(() => true, () => false), p2.url())
        await p2.getByLabel('Nova senha', { exact: true }).fill(`Nova-${tag}-1`)
        await p2.getByLabel('Repita a nova senha').fill(`Nova-${tag}-1`)
        await p2.getByRole('button', { name: 'Salvar nova senha' }).click()
        await check('senha criada', p2.getByRole('heading', { name: 'Senha criada' }).waitFor({ timeout: 15_000 }).then(() => true, () => false))
        await p2.getByRole('button', { name: 'Continuar para o painel' }).click()
        await check('entra no painel da loja como Entregador', p2.getByText(/como Entregador/).waitFor({ timeout: 20_000 }).then(() => true, () => false))
        await ctx2.close()
        const ctx3 = await browser.newContext({ baseURL: BASE_URL })
        const p3 = await ctx3.newPage()
        await check('nas próximas vezes entra com e-mail e senha', loginUI(p3, { email: fresh, password: `Nova-${tag}-1` }).then(() => true, () => false))
        await ctx3.close()
      }

      // 4) revoga os dois (libera o limite do plano para as próximas execuções)
      for (const n of [`Cozinha QA ${tag}`, `Entregador QA ${tag}`]) {
        await page.getByRole('row').filter({ hasText: n }).getByRole('button', { name: 'Revogar' }).click()
        await page.getByRole('alertdialog').getByRole('button', { name: 'Revogar acesso' }).click()
        await check(`acesso revogado: ${n}`, page.getByRole('row').filter({ hasText: n }).getByRole('button', { name: 'Reativar' }).waitFor({ timeout: 15_000 }).then(() => true, () => false))
      }
      await check('sem erro de JavaScript', w.errs.length === 0, w.errs)
    })
  })
})
