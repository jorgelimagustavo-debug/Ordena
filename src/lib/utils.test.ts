import { describe, expect, it } from 'vitest'
import { cn } from './utils'
import { buttonClass, buttonVariants } from '@/components/ui/button'
import { isToastTarget } from '@/components/ui/dialog'

// O `cn` anterior (src/components/ui.tsx até a Camada 1): o novo precisa dar o mesmo texto para os mesmos usos.
const legacyCn = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ')

describe('cn (clsx, no formato do shadcn/ui)', () => {
  it('dá o mesmo resultado do cn anterior para textos e valores vazios', () => {
    const cases: (string | false | null | undefined)[][] = [
      ['a', 'b'], ['a', false, 'b'], [null, 'a', undefined, '', 'b'], [], ['rounded-card border', undefined, 'p-4'],
    ]
    for (const c of cases) expect(cn(...c)).toBe(legacyCn(...c))
  })
  it('aceita objetos e listas (condicionais do shadcn)', () => {
    expect(cn('a', { b: true, c: false }, ['d', ['e', false]])).toBe('a b d e')
  })
  it('não funde classes concorrentes (sem tailwind-merge: o visual atual não muda)', () => {
    expect(cn('px-3.5', 'p-0')).toBe('px-3.5 p-0')
    expect(cn('font-logo leading-none', 'text-lg')).toBe('font-logo leading-none text-lg')
    expect(cn('text-h2 text-ink')).toBe('text-h2 text-ink')
  })
})

describe('buttonVariants (cva) mantém as classes exatas do botão do DS', () => {
  const base = 'inline-flex items-center justify-center gap-2 rounded-control px-3.5 py-2 text-sm font-medium transition-colors duration-150 disabled:cursor-not-allowed pointer-coarse:min-h-11'
  const legacy = {
    primary: `${base} bg-ink text-white hover:bg-stone-800 disabled:bg-stone-400`,
    secondary: `${base} bg-white text-stone-800 border border-stone-300 hover:bg-stone-100 disabled:text-stone-400`,
    ghost: `${base} text-stone-700 hover:bg-stone-100 disabled:text-stone-400`,
    danger: `${base} bg-danger-600 text-white hover:bg-danger-700 disabled:bg-danger-300`,
  } as const
  it.each(Object.entries(legacy))('%s', (variant, cls) => {
    expect(buttonClass(variant as keyof typeof legacy)).toBe(cls)
    expect(buttonVariants({ variant: variant as keyof typeof legacy })).toBe(cls)
  })
  it('padrão é primary e a classe extra vem no fim', () => {
    expect(buttonClass()).toBe(legacy.primary)
    expect(buttonClass('ghost', 'size-10 p-0')).toBe(`${legacy.ghost} size-10 p-0`)
  })
})

describe('isToastTarget', () => {
  it('só reconhece elementos dentro da área de avisos do Sonner (e não quebra sem DOM)', () => {
    expect(isToastTarget(null)).toBe(false)
    expect(isToastTarget({} as EventTarget)).toBe(false)
    const had = 'Element' in globalThis
    class FakeElement { constructor(private inside: boolean) {} closest(sel: string) { return this.inside && sel === '[data-sonner-toaster]' ? this : null } }
    Object.assign(globalThis, { Element: FakeElement })
    try {
      expect(isToastTarget(new FakeElement(true) as unknown as EventTarget)).toBe(true)
      expect(isToastTarget(new FakeElement(false) as unknown as EventTarget)).toBe(false)
    } finally { if (!had) delete (globalThis as { Element?: unknown }).Element }
  })
})
