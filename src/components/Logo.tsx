import { cn } from '@/components/ui'

// Marca ORDENA: símbolo "comanda" + escrita "ordena." (Plus Jakarta Sans 800).
// Arquivos oficiais em docs/marca. tone="light" para fundos claros, "dark" para escuros.
const TICKET = 'M20 12 h56 a6 6 0 0 1 6 6 v62 l-8.5 -6 -8.5 6 -8.5 -6 -8.5 6 -8.5 -6 -8.5 6 -8.5 -6 -8.5 6 v-62 a6 6 0 0 1 6 -6 z'

type Tone = 'light' | 'dark'
type Size = 'xs' | 'sm' | 'md' | 'lg'

const SIZES: Record<Size, { mark: string; text: string; gap: string }> = {
  xs: { mark: 'h-3.5', text: 'text-sm', gap: 'gap-1' },
  sm: { mark: 'h-5', text: 'text-lg', gap: 'gap-1.5' },
  md: { mark: 'h-7', text: 'text-2xl', gap: 'gap-2' },
  lg: { mark: 'h-10', text: 'text-4xl', gap: 'gap-3' },
}

export function LogoMark({ tone = 'light', className }: { tone?: Tone; className?: string }) {
  const paper = tone === 'light' ? '#1C1917' : '#FAFAF9'
  const ink = tone === 'light' ? '#FAFAF9' : '#1C1917'
  return (
    <svg viewBox="8 6 80 82" aria-hidden="true" className={cn('h-7 w-auto shrink-0', className)}>
      <path d={TICKET} fill={paper} />
      <rect x="26" y="28" width="30" height="7" rx="3.5" fill={ink} />
      <rect x="26" y="43" width="44" height="7" rx="3.5" fill={ink} />
      <rect x="26" y="58" width="22" height="7" rx="3.5" fill="var(--color-brand-600)" />
    </svg>
  )
}

export function Logo({ tone = 'light', size = 'md', className }: { tone?: Tone; size?: Size; className?: string }) {
  const s = SIZES[size]
  return (
    <span className={cn('inline-flex items-center', s.gap, className)}>
      <LogoMark tone={tone} className={s.mark} />
      <span aria-hidden="true" className={cn('font-logo leading-none font-extrabold tracking-[-0.04em]', s.text, tone === 'light' ? 'text-stone-900' : 'text-stone-50')}>
        ordena<span className="text-brand-600">.</span>
      </span>
      <span className="sr-only">ORDENA</span>
    </span>
  )
}

// Assinatura discreta nas páginas públicas das lojas (vitrine, acompanhamento de pedido).
export function PoweredBy({ className }: { className?: string }) {
  return (
    <a href="/" className={cn('inline-flex items-center gap-1.5 text-xs text-stone-500 hover:text-stone-700', className)}>
      Pedidos por <Logo size="xs" />
    </a>
  )
}
