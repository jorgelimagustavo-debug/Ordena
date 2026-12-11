import { useId, type ComponentProps, type ReactNode } from 'react'
import { Link, type LinkProps } from 'react-router-dom'
import { Bike, ChevronRight, Clock, MapPin, Store } from 'lucide-react'
import { cn } from '@/components/ui'
import { publicAssetUrl } from '@/lib/supabase'
import { placeLabel, segmentLabel, storeFacts, type PublicStore } from '@/lib/discovery'
import { CategoryIcon, type SegmentKey } from './CategoryIcon'

/*
 * Tema noturno do ORDENA (Fase H): home pública e descoberta de lojas.
 * Grafite profundo + laranja oficial, Manrope 800 nos títulos, e a "comanda" do logotipo como motivo gráfico.
 * Regras: só dados reais vindos do servidor; nada de nota, distância ou notificação inventadas.
 * Tokens em src/index.css (night-*), contraste testado em src/lib/contrast.test.ts.
 */

// ---- Botões -------------------------------------------------------------------
type NightVariant = 'cta' | 'secondary' | 'ghost'
const nightBase = 'inline-flex items-center justify-center gap-2 rounded-full font-bold transition duration-150 disabled:cursor-not-allowed disabled:opacity-60'
const nightStyles: Record<NightVariant, string> = {
  // Branco sobre o laranja oficial tem 3,56:1: só como texto grande (≥ 19 px em negrito).
  cta: 'min-h-13 bg-brand-600 px-7 text-[1.1875rem] text-white shadow-glow hover:bg-brand-700 active:scale-[.98]',
  secondary: 'min-h-11 border border-night-line bg-night-800 px-5 text-sm text-night-text hover:border-night-line-strong hover:bg-night-700',
  ghost: 'min-h-11 px-3 text-sm text-brand-400 hover:text-brand-500',
}
export const nightButtonClass = (variant: NightVariant = 'cta', className?: string) => cn(nightBase, nightStyles[variant], className)
export function NightButton({ variant = 'cta', className, ...rest }: ComponentProps<'button'> & { variant?: NightVariant }) {
  return <button type="button" {...rest} className={nightButtonClass(variant, className)} />
}
export function NightLink({ variant = 'cta', className, ...rest }: LinkProps & { variant?: NightVariant }) {
  return <Link {...rest} className={nightButtonClass(variant, className)} />
}

// ---- Texto e seções ---------------------------------------------------------
/** Etiqueta acima do título ("Cardápio digital"). */
export function Eyebrow({ icon: Icon, children }: { icon?: React.ComponentType<{ className?: string }>; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-brand-600/45 bg-brand-600/10 px-3 py-1 text-sm font-semibold text-brand-400">
      {Icon && <Icon className="size-4" aria-hidden />}{children}
    </span>
  )
}

/** Título de seção com ação opcional à direita ("Ver todas"). */
export function SectionHeader({ id, title, action }: { id?: string; title: string; action?: { label: string; to: string } }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <h2 id={id} className="text-xl font-extrabold tracking-tight text-night-text sm:text-2xl">{title}</h2>
      {action && (
        <Link to={action.to} className="-mr-2 inline-flex min-h-11 items-center gap-0.5 px-2 text-sm font-bold text-brand-400 hover:text-brand-500">
          {action.label}<ChevronRight className="size-4" aria-hidden />
        </Link>
      )}
    </div>
  )
}

/** Borda serrilhada da comanda (símbolo do ORDENA), para fechar cartões e faixas. Dentes de tamanho fixo
 *  (16 × 8 px), como numa comanda de verdade, em qualquer largura. Decorativa. */
export function ComandaEdge({ className, tone = 'night-800' }: { className?: string; tone?: 'night-800' | 'night-900' | 'night-950' }) {
  const id = useId().replace(/:/g, '')
  return (
    <svg aria-hidden="true" focusable="false" className={cn('block h-2 w-full', className)} style={{ color: `var(--color-${tone})` }}>
      <defs><pattern id={`ce${id}`} width="16" height="8" patternUnits="userSpaceOnUse"><path d="M0 0h16L8 8Z" fill="currentColor" /></pattern></defs>
      <rect width="100%" height="8" fill={`url(#ce${id})`} />
    </svg>
  )
}

// ---- Categorias -------------------------------------------------------------
/** Bloco de categoria. Botão de filtro (aria-pressed) quando recebe onClick; link quando recebe "to". */
export function CategoryTile({ segment, label, count, selected, onClick, to }:
  { segment: SegmentKey | 'todas'; label: string; count?: number; selected?: boolean; onClick?: () => void; to?: string }) {
  const cls = cn('group flex w-[6.5rem] shrink-0 snap-start flex-col items-center gap-2 rounded-card border px-1.5 pb-2.5 pt-3 text-center transition duration-150 sm:w-28',
    selected ? 'border-brand-600 bg-brand-600/15' : 'border-night-line bg-night-800 hover:border-night-line-strong hover:bg-night-700')
  const body = (<>
    <CategoryIcon segment={segment} className="size-11 transition-transform duration-150 group-hover:-translate-y-0.5 motion-reduce:transition-none" />
    <span className="max-w-full text-[0.8125rem] font-semibold leading-tight text-night-text sm:text-sm">{label}</span>
    {count !== undefined && <span className="text-xs text-night-muted">{count} {count === 1 ? 'loja' : 'lojas'}</span>}
  </>)
  if (to) return <Link to={to} className={cls}>{body}</Link>
  return <button type="button" aria-pressed={selected} onClick={onClick} className={cls}>{body}</button>
}

// ---- Lojas ------------------------------------------------------------------
/** Situação vinda do servidor: "Aberto agora" ou "Fechado agora". */
export function OpenStatus({ open, className }: { open: boolean; className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-1.5 text-sm font-semibold', open ? 'text-success-400' : 'text-night-muted', className)}>
      <span aria-hidden className={cn('size-2 rounded-full', open ? 'bg-success-400' : 'bg-night-muted')} />
      {open ? 'Aberto agora' : 'Fechado agora'}
    </span>
  )
}

/** Logotipo da loja; sem logotipo, a inicial sobre a comanda (nunca uma imagem inventada). */
export function StoreLogo({ store, className }: { store: Pick<PublicStore, 'name' | 'logo_path'>; className?: string }) {
  const url = publicAssetUrl(store.logo_path)
  return (
    <span className={cn('grid size-16 shrink-0 place-items-center overflow-hidden rounded-full border-2 border-brand-600 bg-night-950', className)}>
      {url ? <img src={url} alt="" loading="lazy" decoding="async" className="size-full object-cover" />
        : <span aria-hidden className="text-2xl font-extrabold text-brand-400">{store.name.trim().charAt(0).toUpperCase() || '·'}</span>}
    </span>
  )
}

const FACT_ICON = [Clock, Bike]

/** Cartão de loja da lista: tudo o que aparece vem do cadastro da loja. */
export function StoreCard({ store, featured }: { store: PublicStore; featured?: boolean }) {
  const cover = publicAssetUrl(store.cover_path)
  const place = placeLabel(store)
  const facts = storeFacts(store)
  return (
    <Link to={`/${store.slug}`} className={cn('group relative flex h-full items-center gap-4 overflow-hidden rounded-sheet border border-night-line bg-night-800 p-4 transition duration-150 hover:border-night-line-strong',
      featured && 'sm:p-5')}>
      {cover && (
        <span aria-hidden className="pointer-events-none absolute inset-y-0 right-0 w-2/5 max-w-56">
          <img src={cover} alt="" loading="lazy" decoding="async" className="size-full object-cover opacity-90" />
          <span className="absolute inset-0 bg-gradient-to-r from-night-800 via-night-800/60 to-transparent" />
        </span>
      )}
      <StoreLogo store={store} className={featured ? 'sm:size-20' : undefined} />
      <span className="relative min-w-0 flex-1">
        <span className="block truncate text-lg font-extrabold text-night-text">{store.name}</span>
        <span className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1">
          <OpenStatus open={store.is_open} />
          <span className="text-sm text-night-muted">{segmentLabel(store.segment)}</span>
        </span>
        {(facts.length > 0 || place) && (
          <span className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-night-soft">
            {facts.map((f, i) => { const I = FACT_ICON[i] ?? Store; return <span key={f} className="inline-flex items-center gap-1"><I className="size-4 text-night-muted" aria-hidden />{f}</span> })}
            {place && <span className="inline-flex min-w-0 items-center gap-1"><MapPin className="size-4 shrink-0 text-night-muted" aria-hidden /><span className="truncate">{place}</span></span>}
          </span>
        )}
      </span>
      <span aria-hidden className="relative grid size-10 shrink-0 place-items-center rounded-full bg-night-950/80 text-night-text ring-1 ring-night-line transition group-hover:bg-brand-600 group-hover:ring-brand-600">
        <ChevronRight className="size-5" />
      </span>
    </Link>
  )
}

// ---- Benefícios e passos ----------------------------------------------------
export function BenefitStrip({ items }: { items: { icon: React.ComponentType<{ className?: string }>; title: string }[] }) {
  return (
    <ul className="grid grid-cols-1 divide-y divide-night-line rounded-sheet border border-night-line bg-night-900/80 sm:grid-cols-3 sm:divide-x sm:divide-y-0">
      {items.map(({ icon: Icon, title }) => (
        <li key={title} className="flex items-center gap-3 px-4 py-3.5">
          <Icon className="size-7 shrink-0 text-brand-500" aria-hidden />
          <span className="text-sm font-semibold leading-snug text-night-text">{title}</span>
        </li>
      ))}
    </ul>
  )
}

/** "Como funciona" em passos numerados (lista ordenada). */
export function Steps({ steps }: { steps: { icon: React.ComponentType<{ className?: string }>; title: string; text: string }[] }) {
  return (
    <ol className="grid gap-4 sm:grid-cols-3">
      {steps.map(({ icon: Icon, title, text }, i) => (
        <li key={title} className="flex items-start gap-3 sm:flex-col sm:items-center sm:text-center">
          <span className="relative grid size-14 shrink-0 place-items-center rounded-card bg-night-700 text-brand-500">
            <Icon className="size-7" aria-hidden />
            <span aria-hidden className="absolute -right-1.5 -top-1.5 grid size-6 place-items-center rounded-full bg-brand-600 text-xs font-extrabold text-white">{i + 1}</span>
          </span>
          <span>
            <span className="block font-bold text-night-text">{title}</span>
            <span className="mt-0.5 block text-sm text-night-muted">{text}</span>
          </span>
        </li>
      ))}
    </ol>
  )
}
