import { describe, expect, it } from 'vitest'
import { createElement as h, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Field, FieldControl, Input, Select, Textarea } from '@/components/ui'
import { mergeIds } from '@/components/ui/field'

const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el)
type FieldProps = Omit<Parameters<typeof Field>[0], 'children'>
const field = (props: FieldProps, child: ReactNode) => h(Field, { ...props, children: child })
const attr = (markup: string, tag: string, name: string) => new RegExp(`<${tag}[^>]*\\s${name}="([^"]*)"`).exec(markup)?.[1]
const idOf = (markup: string, text: string) => new RegExp(`<span id="([^"]+)"[^>]*>${text}</span>`).exec(markup)?.[1]

describe('Field (padrão FormControl do shadcn)', () => {
  it('dica fora do rótulo e ligada ao campo por aria-describedby', () => {
    const m = html(field({ label: 'WhatsApp', hint: 'Com DDD' }, h(Input, {})))
    const label = /<label[^>]*>(.*?)<\/label>/.exec(m)![1]
    expect(label).toContain('WhatsApp')
    expect(label).not.toContain('Com DDD')
    expect(attr(m, 'input', 'aria-describedby')).toBe(idOf(m, 'Com DDD'))
    expect(attr(m, 'input', 'aria-invalid')).toBeUndefined()
  })

  it('erro troca a dica, liga o erro e marca aria-invalid', () => {
    const m = html(field({ label: 'Troco para', hint: 'Opcional', error: 'Valor inválido' }, h(Input, {})))
    expect(m).not.toContain('Opcional')
    expect(attr(m, 'input', 'aria-describedby')).toBe(idOf(m, 'Valor inválido'))
    expect(attr(m, 'input', 'aria-invalid')).toBe('true')
  })

  it('o que a tela passa vale mais: aria-invalid explícito e descrições somadas', () => {
    const m = html(field({ label: 'Nome', error: 'Obrigatório' }, h(Input, { 'aria-invalid': false, 'aria-describedby': 'extra' })))
    expect(attr(m, 'input', 'aria-invalid')).toBe('false')
    expect(attr(m, 'input', 'aria-describedby')).toBe(`extra ${idOf(m, 'Obrigatório')}`)
  })

  it('Textarea, Select e FieldControl também recebem a ligação', () => {
    for (const [el, tag] of [[h(Textarea, {}), 'textarea'], [h(Select, {}), 'select'], [h(FieldControl, null, h('input', { type: 'file' })), 'input']] as const) {
      const m = html(field({ label: 'Campo', hint: 'Ajuda' }, el))
      expect(attr(m, tag, 'aria-describedby')).toBe(idOf(m, 'Ajuda'))
    }
  })

  it('fora de um Field e sem dica nada é acrescentado', () => {
    expect(html(h(Input, {}))).not.toMatch(/\saria-[a-z]+="/)
    expect(html(field({ label: 'Só rótulo' }, h(Input, {})))).not.toMatch(/\saria-[a-z]+="/)
  })

  it('mergeIds junta sem repetir e ignora vazios', () => {
    expect(mergeIds(undefined, undefined)).toBeUndefined()
    expect(mergeIds('a b', 'b', undefined, 'c')).toBe('a b c')
  })
})
