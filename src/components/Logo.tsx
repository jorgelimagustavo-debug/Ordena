import { cn } from '@/components/ui'

// Marca ORDENA: símbolo "comanda" + escrita "ordena." (Plus Jakarta Sans 800).
// tone="light" para fundos claros, "dark" para fundos escuros.
const TICKET = 'M20 12 h56 a6 6 0 0 1 6 6 v62 l-8.5 -6 -8.5 6 -8.5 -6 -8.5 6 -8.5 -6 -8.5 6 -8.5 -6 -8.5 6 v-62 a6 6 0 0 1 6 -6 z'

export function LogoMark({ tone = 'light', className }: { tone?: 'light' | 'dark'; className?: string }) {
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

export function Logo({ tone = 'light', className, markClassName }: { tone?: 'light' | 'dark'; className?: string; markClassName?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-2', className)}>
      <LogoMark tone={tone} className={markClassName} />
      <span className={cn('font-logo text-2xl leading-none font-extrabold tracking-[-0.04em]', tone === 'light' ? 'text-stone-900' : 'text-stone-50')}>
        ordena<span className="text-brand-600">.</span>
      </span>
      <span className="sr-only">ORDENA</span>
    </span>
  )
}
