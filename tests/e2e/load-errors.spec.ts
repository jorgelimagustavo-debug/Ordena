// Erro de carga nas telas operacionais (Etapa 4, achados A1 e A4 da auditoria).
// A falha de rede é simulada no próprio navegador (page.route): o banco não é tocado e nada é gravado,
// exceto no teste "dados antigos", que cadastra entregadores e por isso só roda com o Supabase local.
import type { Page, Route } from '@playwright/test'
import { test } from './helpers/fixtures'
import { check } from './helpers/checks'
import { isLocalSupabase } from './helpers/env'
import { loginUI, watchPage } from './helpers/page'

/** Falha de rede nas leituras (GET) de uma tabela; escritas e o resto do app seguem normais. */
async function failReads(page: Page, table: string, how: 'offline' | 'hang' = 'offline') {
  const pattern = new RegExp(`/rest/v1/${table}\\?`)
  const handler = async (route: Route) => {
    if (route.request().method() !== 'GET') return route.continue()
    if (how === 'hang') return // nunca responde: só o tempo limite da tela resolve
    return route.abort('internetdisconnected')
  }
  await page.route(pattern, handler)
  return () => page.unroute(pattern, handler)
}

// pelo título exato ("as saídas" é prefixo de "as saídas concluídas")
const alertWith = (page: Page, title: string) => page.getByRole('alert').filter({ has: page.getByText(title, { exact: true }) })

test.describe('Telas operacionais: erro de carga', () => {
  test('Pedidos: queda de rede mostra o erro, não "Nenhum pedido aqui", e "Tentar de novo" recupera', async ({ page, qa }) => {
    const w = watchPage(page)
    await loginUI(page, qa.account)
    const restore = await failReads(page, 'orders')
    await page.goto(`/app/${qa.slug}/pedidos`)
    const err = alertWith(page, 'Não foi possível carregar os pedidos')
    await check('erro de carga visível', err.waitFor({ timeout: 15_000 }).then(() => true, () => false))
    await check('mensagem de rede em português', err.getByText('Sem conexão com o servidor.').isVisible())
    await check('não finge lista vazia', page.getByText('Nenhum pedido aqui').isHidden())
    await restore()
    await err.getByRole('button', { name: 'Tentar de novo' }).click()
    await check('depois de "Tentar de novo" o erro some', err.waitFor({ state: 'detached', timeout: 15_000 }).then(() => true, () => false))
    await check('e a fila real aparece (loja de QA sem pedidos)', page.getByText('Nenhum pedido aqui').isVisible())
    await check('nada gravado no banco', w.writes.length === 0, w.writes)
    await check('sem erro de JavaScript', w.errs.length === 0, w.errs)
  })

  test('Pedidos: consulta presa termina em erro pelo tempo limite (20 s), sem "carregando" eterno', async ({ page, qa }) => {
    test.setTimeout(90_000)
    await loginUI(page, qa.account)
    const restore = await failReads(page, 'orders', 'hang')
    await page.goto(`/app/${qa.slug}/pedidos`)
    const err = alertWith(page, 'Não foi possível carregar os pedidos')
    await check('erro de tempo limite aparece', err.waitFor({ timeout: 35_000 }).then(() => true, () => false))
    await check('mensagem de demora', err.getByText('A consulta demorou demais para responder.').isVisible())
    await restore()
    await err.getByRole('button', { name: 'Tentar de novo' }).click()
    await check('recupera depois que a rede volta', page.getByText('Nenhum pedido aqui').waitFor({ timeout: 15_000 }).then(() => true, () => false))
  })

  test('Central de Despacho: pedidos, saídas e entregadores mostram erro próprio', async ({ page, qa }) => {
    const w = watchPage(page, { readRpc: /^(get_|delivery_runs_summary$)/ }) // o resumo do dia é leitura
    await loginUI(page, qa.account)
    const restores = [await failReads(page, 'orders'), await failReads(page, 'delivery_runs'), await failReads(page, 'couriers')]
    await page.goto(`/app/${qa.slug}/despacho`)
    await page.getByRole('heading', { name: 'Central de Despacho' }).waitFor()
    for (const title of ['Não foi possível carregar os pedidos', 'Não foi possível carregar as saídas', 'Não foi possível carregar os entregadores'])
      await check(`erro: ${title}`, alertWith(page, title).waitFor({ timeout: 15_000 }).then(() => true, () => false))
    await check('não diz "Nenhum pedido pronto para sair"', page.getByText('Nenhum pedido pronto para sair').isHidden())
    await check('não diz "Nenhum entregador ativo"', page.getByText('Nenhum entregador ativo').isHidden())
    for (const r of restores) await r()
    // um "Tentar de novo" recarrega o quadro inteiro (pedidos, saídas e entregadores)
    await alertWith(page, 'Não foi possível carregar os pedidos').getByRole('button', { name: 'Tentar de novo' }).click()
    await check('recupera: pedidos', page.getByText('Nenhum pedido pronto para sair').waitFor({ timeout: 15_000 }).then(() => true, () => false))
    await check('recupera: entregadores', alertWith(page, 'Não foi possível carregar os entregadores').waitFor({ state: 'detached', timeout: 15_000 }).then(() => true, () => false))
    await check('recupera: saídas sem erro', page.getByRole('alert').filter({ hasText: 'Não foi possível' }).count().then((n) => n === 0))
    await check('nada gravado no banco', w.writes.length === 0, w.writes)
    await check('sem erro de JavaScript', w.errs.length === 0, w.errs)
  })

  test('Entregas: erro de carga nas entregas e nos entregadores', async ({ page, qa }) => {
    const w = watchPage(page)
    await loginUI(page, qa.account)
    const restores = [await failReads(page, 'orders'), await failReads(page, 'couriers')]
    await page.goto(`/app/${qa.slug}/entregas`)
    await page.getByRole('heading', { name: 'Entregas', exact: true }).waitFor()
    for (const title of ['Não foi possível carregar as entregas', 'Não foi possível carregar os entregadores', 'Não foi possível carregar as saídas'])
      await check(`erro: ${title}`, alertWith(page, title).waitFor({ timeout: 15_000 }).then(() => true, () => false))
    await check('não diz "Nenhuma entrega pendente"', page.getByText('Nenhuma entrega pendente').isHidden())
    for (const r of restores) await r()
    // um "Tentar de novo" recarrega entregas, saídas e entregadores
    await alertWith(page, 'Não foi possível carregar as entregas').getByRole('button', { name: 'Tentar de novo' }).click()
    await check('recupera: entregas', page.getByText('Nenhuma entrega pendente').waitFor({ timeout: 15_000 }).then(() => true, () => false))
    await check('recupera: entregadores', alertWith(page, 'Não foi possível carregar os entregadores').waitFor({ state: 'detached', timeout: 15_000 }).then(() => true, () => false))
    await check('recupera: sem erros na tela', until0(page))
    await check('nada gravado no banco', w.writes.length === 0, w.writes)
    await check('sem erro de JavaScript', w.errs.length === 0, w.errs)
  })

  test('Entregas: falha na recarga mantém os dados antigos com aviso (só Supabase local: grava um entregador)', async ({ page, qa }, info) => {
    test.skip(!isLocalSupabase, 'grava um entregador: só no Supabase local')
    await loginUI(page, qa.account)
    await page.goto(`/app/${qa.slug}/entregas`)
    await page.getByRole('heading', { name: 'Entregadores' }).waitFor()
    const fill = async (dialog: string, name: string) => {
      const dlg = page.getByRole('dialog', { name: dialog })
      await dlg.getByLabel('Nome').fill(name)
      await dlg.getByRole('button', { name: 'Salvar' }).click()
      await dlg.waitFor({ state: 'detached' })
    }
    // idempotente: cria um entregador só na primeira vez e depois sempre edita o mesmo (o plano tem limite)
    // um entregador por aparelho e repetição: rodam em paralelo na mesma loja
    const key = `Entregador QA ${info.project.name}#${info.repeatEachIndex}`
    const rows = page.getByRole('row').filter({ hasText: key })
    await page.waitForLoadState('networkidle')
    if (await rows.count() === 0) {
      await page.getByRole('button', { name: 'Novo entregador' }).click()
      await fill('Novo entregador', key)
      await rows.first().waitFor()
    }
    const row = rows.first()
    const before = (await row.getByRole('cell').first().innerText()).trim()
    const after = `${key} ${Date.now().toString(36)}`
    const restore = await failReads(page, 'couriers')
    await row.getByRole('button', { name: 'Editar' }).click()
    await fill('Editar entregador', after) // grava de verdade (local); a recarga da lista falha
    const stale = page.getByRole('status').filter({ hasText: 'Não foi possível atualizar as entregas' })
    await check('aviso de dados desatualizados', stale.waitFor({ timeout: 15_000 }).then(() => true, () => false))
    await check('a lista anterior continua na tela', page.getByRole('cell', { name: before, exact: true }).first().isVisible())
    await restore()
    await stale.getByRole('button', { name: 'Tentar de novo' }).click()
    await check('depois de recarregar, o aviso some', stale.waitFor({ state: 'detached', timeout: 15_000 }).then(() => true, () => false))
    await check('e o nome novo aparece', page.getByRole('cell', { name: after, exact: true }).isVisible())
  })
})

const until0 = (page: Page) => page.getByRole('alert').filter({ hasText: 'Não foi possível' }).count().then((n) => n === 0)
