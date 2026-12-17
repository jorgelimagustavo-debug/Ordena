// Peças comuns do Design System (migrado de scripts/e2e-ui.mjs, mesmas 35 verificações por aparelho).
// Página interna de referência /app/<loja>/design-system (sem consultas nem dados) e telas de login/cadastro.
// Só leitura: nenhuma escrita no banco (conferido pelas requisições).
import { test } from './helpers/fixtures'
import { check } from './helpers/checks'
import { active, bodyScrollFree, bodyScrollLocked, focusInside, focusTrapped, isolated, loginUI, noHorizontalScroll, settle, watchPage } from './helpers/page'

test.describe('Design System: peças comuns', () => {
  test('campos das telas de login e cadastro', async ({ page, layout }) => {
    const size = layout === 'mobile' ? 16 : 14 // 16 px no celular evita o zoom do iPhone ao focar
    for (const path of ['/entrar', '/cadastro']) {
      await page.goto(path); await page.waitForLoadState('networkidle')
      const fonts = await page.locator('input:not([type=checkbox]):not([type=radio]):visible').evaluateAll((els) => els.map((e) => parseFloat(getComputedStyle(e).fontSize)))
      await check(`${path}: campos com ${size} px`, fonts.length > 0 && fonts.every((f) => f === size), fonts.join(','))
    }
    await page.goto('/entrar'); await page.waitForLoadState('networkidle')
    await page.keyboard.press('Tab'); await page.getByLabel('E-mail').focus()
    const outline = await page.getByLabel('E-mail').evaluate((e) => { const s = getComputedStyle(e); return `${s.outlineStyle} ${s.outlineColor}` })
    await check('foco visível laranja nos campos', outline === 'solid rgb(234, 88, 12)', outline)
  })

  test('modal, confirmação, menu, avisos e estados', async ({ page, qa }, testInfo) => {
    const w = watchPage(page)
    const shot = async (name: string, fullPage = false) => testInfo.attach(name, { body: await page.screenshot({ fullPage }), contentType: 'image/png' })
    await loginUI(page, qa.account)
    await page.goto(`/app/${qa.slug}/design-system`)
    await page.getByRole('heading', { name: 'ORDENA Design System' }).waitFor()
    const ds = page.locator('main')
    const border = await ds.getByPlaceholder('Digite algo').evaluate((e) => getComputedStyle(e).borderTopColor)
    await check('borda do campo line-strong (#948d88)', border === 'rgb(148, 141, 136)', border)

    // Modal: foco preso, Esc fecha, foco volta a quem abriu, rolagem do fundo travada.
    // referência ao título antes de abrir: com o modal aberto o fundo fica inerte e o getByRole não o acha mais
    const dsTitle = (await ds.getByRole('heading', { name: 'ORDENA Design System' }).elementHandle())!
    await ds.getByRole('button', { name: 'Abrir modal' }).click()
    const dlg = page.getByRole('dialog', { name: 'Modal de exemplo' })
    await dlg.waitFor()
    await check('modal recebe o foco ao abrir', focusInside(page, 'dialog'))
    await check('fundo sem rolagem com o modal aberto', bodyScrollLocked(page))
    await check('Tab e Shift+Tab não saem do modal', focusTrapped(page, 'dialog', 8, 4))
    await settle(page); await shot('modal')
    await check('fundo fora do alcance do leitor de tela com o modal aberto', isolated(dsTitle))
    await check('o próprio modal continua acessível', async () => !(await isolated(dlg)))
    // Aviso com o modal aberto: segue anunciável (região aria-live fora do isolamento) e clicável sem fechar o modal.
    await dlg.getByRole('button', { name: 'Mostrar aviso' }).click()
    const dsToast = page.getByText('Aviso sobre o modal (exemplo)')
    await dsToast.waitFor({ timeout: 3000 })
    await check('aviso não fica isolado com o modal aberto', async () => !(await isolated(dsToast)))
    await page.getByRole('button', { name: 'Fechar aviso' }).first().click()
    await check('fechar o aviso não fecha o modal', async () => { await dsToast.waitFor({ state: 'detached', timeout: 3000 }); return dlg.isVisible() })
    // Confirmação empilhada: Esc fecha só a de cima e o foco volta para dentro do modal.
    await dlg.getByRole('button', { name: 'Confirmação por cima' }).click()
    await page.getByRole('alertdialog').waitFor()
    await check('confirmação por cima do modal recebe o foco', focusInside(page, 'alertdialog'))
    await page.keyboard.press('Escape'); await page.getByRole('alertdialog').waitFor({ state: 'detached' })
    await check('Esc fecha só a confirmação; o modal continua aberto', () => dlg.isVisible())
    await check('foco volta ao botão do modal que abriu a confirmação', async () => (await active(page)) === 'Confirmação por cima', () => active(page))
    await page.keyboard.press('Escape'); await dlg.waitFor({ state: 'detached' })
    await check('Esc fecha o modal e devolve o foco ao botão', async () => (await active(page)) === 'Abrir modal', () => active(page))
    await check('rolagem do fundo restaurada', bodyScrollFree(page))
    await check('fundo volta a ficar acessível ao fechar', async () => !(await isolated(dsTitle)))
    await ds.getByRole('button', { name: 'Abrir modal' }).click(); await dlg.waitFor()
    await dlg.getByRole('button', { name: 'Fechar' }).click()
    await check('botão "Fechar" do modal funciona', dlg.waitFor({ state: 'detached' }).then(() => true, () => false))

    // Confirmação própria (alertdialog), nunca a nativa do navegador.
    const answer = ds.getByTestId('ds-answer')
    await ds.getByRole('button', { name: 'Confirmar', exact: true }).click()
    const conf = page.getByRole('alertdialog')
    await conf.waitFor()
    await check('confirmação é um alertdialog com título e descrição', async () => !!(await conf.getAttribute('aria-labelledby')) && !!(await conf.getAttribute('aria-describedby')) && (await conf.innerText()).includes('Confirmar exemplo?'))
    await check('foco inicial no botão de confirmar (ação comum)', async () => (await active(page)) === 'Confirmar', () => active(page))
    await page.keyboard.press('Escape'); await conf.waitFor({ state: 'detached' })
    await check('Esc cancela e devolve o foco', async () => (await answer.innerText()) === 'cancelado' && (await active(page)) === 'Confirmar', () => answer.innerText())
    await ds.getByRole('button', { name: 'Excluir', exact: true }).click(); await conf.waitFor()
    await check('ação destrutiva: foco inicial em "Cancelar"', async () => (await active(page)) === 'Cancelar', () => active(page))
    await settle(page); await shot('confirmacao')
    await check('Tab não sai da confirmação', focusTrapped(page, 'alertdialog', 4))
    await conf.getByRole('button', { name: 'Excluir' }).click(); await conf.waitFor({ state: 'detached' })
    await check('confirmar resolve como confirmado', async () => (await answer.innerText()) === 'confirmado')
    await ds.getByRole('button', { name: 'Excluir', exact: true }).click(); await conf.waitFor()
    // o Radix passa a ouvir o clique fora logo depois de montar o diálogo: espera assentar antes de clicar fora
    await settle(page); await page.mouse.click(5, 5); await conf.waitFor({ state: 'detached' })
    await check('clique fora cancela', async () => (await answer.innerText()) === 'cancelado')
    await check('nenhuma confirmação nativa do navegador', w.native.length === 0, w.native.join(' | '))

    // Menu de ações: teclado, Esc, item executa, clique fora.
    const menuBtn = ds.getByRole('button', { name: 'Mais ações (exemplo)' })
    await menuBtn.click()
    const menu = page.getByRole('menu', { name: 'Mais ações (exemplo)' })
    await menu.waitFor()
    await check('menu abre com foco no 1º item e aria-expanded', async () => (await active(page)) === 'Duplicar' && (await menuBtn.getAttribute('aria-expanded')) === 'true', () => active(page))
    await page.keyboard.press('ArrowDown'); await check('seta ↓ vai ao próximo item', async () => (await active(page)) === 'Editar')
    await page.keyboard.press('End'); await check('End vai ao último item', async () => (await active(page)) === 'Excluir')
    await page.keyboard.press('ArrowDown'); await check('seta ↓ no último volta ao primeiro', async () => (await active(page)) === 'Duplicar')
    await page.keyboard.press('Escape'); await menu.waitFor({ state: 'detached' })
    await check('Esc fecha o menu e devolve o foco ao botão', async () => (await active(page)) === 'Mais ações (exemplo)', () => active(page))
    await menuBtn.click(); await menu.getByRole('menuitem', { name: 'Excluir' }).click()
    const toast = page.getByText('Excluir (exemplo)')
    // o aviso aparece um quadro depois do clique (Sonner): espera curta em vez de olhar na hora
    await check('item do menu executa a ação (toast de atenção)', toast.waitFor({ timeout: 3000 }).then(() => true, () => false))
    await page.getByRole('region', { name: 'Notificações' }).getByRole('button', { name: 'Fechar aviso' }).first().click()
    await check('toast fecha pelo botão "Fechar aviso"', toast.waitFor({ state: 'detached', timeout: 3000 }).then(() => true, () => false))
    await menuBtn.click(); await page.mouse.click(5, 5)
    await check('clique fora fecha o menu', menu.waitFor({ state: 'detached' }).then(() => true, () => false))

    // Aviso com fechamento, erro anunciado, esqueleto, vazio com orientação, segmentado e botão de ícone.
    const warn = ds.getByRole('status').filter({ hasText: 'Este aviso pode ser fechado.' })
    await warn.getByRole('button', { name: 'Fechar aviso' }).click()
    await check('aviso some pelo botão "Fechar aviso"', async () => (await warn.count()) === 0)
    await check('aviso de erro é anunciado (role=alert)', async () => (await ds.getByRole('alert').filter({ hasText: 'Algo deu errado' }).count()) === 1)
    await check('esqueleto anuncia carregamento', async () => (await ds.getByRole('status').filter({ hasText: 'Carregando exemplo' }).count()) === 1)
    await check('estado vazio com orientação e ação', async () => (await ds.getByText('Explique o que aparece aqui e como começar.').isVisible()) && (await ds.getByRole('button', { name: 'Criar o primeiro' }).isVisible()))
    const seg = ds.getByRole('group', { name: 'Período (exemplo)' })
    await seg.getByRole('button', { name: 'Turno' }).click()
    await check('seletor segmentado marca aria-pressed', async () => (await seg.getByRole('button', { name: 'Turno' }).getAttribute('aria-pressed')) === 'true')
    await check('botão de ícone tem nome acessível e 40 px', ds.getByRole('button', { name: 'Imprimir (exemplo)' }).evaluate((e) => e.getBoundingClientRect().height >= 40))

    await check('sem rolagem lateral', noHorizontalScroll(page))
    await check('nenhuma escrita no banco', w.writes.length === 0, w.writes.join(' | '))
    await check('sem erros de JavaScript', w.errs.length === 0, w.errs.join(' | '))
    await shot('design-system', true)
  })
})
