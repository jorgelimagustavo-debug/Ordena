import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ComponentProps,
  type ComponentType, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type RefObject } from 'react'
import { Link, type LinkProps } from 'react-router-dom'
import { AlertTriangle, CheckCircle2, Inbox, Info, Loader2, X, XCircle } from 'lucide-react'

/*
 * Peças comuns do ORDENA Design System (Fase C), sobre os tokens de src/index.css.
 * Referência viva: /app/<loja>/design-system.
 */

export function cn(...c: (string | false | null | undefined)[]) { return c.filter(Boolean).join(' ') }

type IconType = ComponentType<{ className?: string }>

// ---- Botões ------------------------------------------------------------------
export type Variant = 'primary' | 'secondary' | 'ghost' | 'danger'
// Em tela de toque (pointer: coarse) todo botão tem ao menos 44 px de altura (WCAG 2.5.5 / Apple HIG).
const buttonBase = 'inline-flex items-center justify-center gap-2 rounded-control px-3.5 py-2 text-sm font-medium transition-colors duration-150 disabled:cursor-not-allowed pointer-coarse:min-h-11'
const buttonStyles: Record<Variant, string> = {
  primary: 'bg-ink text-white hover:bg-stone-800 disabled:bg-stone-400',
  secondary: 'bg-white text-stone-800 border border-stone-300 hover:bg-stone-100 disabled:text-stone-400',
  ghost: 'text-stone-700 hover:bg-stone-100 disabled:text-stone-400',
  danger: 'bg-danger-600 text-white hover:bg-danger-700 disabled:bg-danger-300',
}
export function buttonClass(variant: Variant = 'primary', className?: string) { return cn(buttonBase, buttonStyles[variant], className) }

export function Button({ variant = 'primary', loading, className, children, disabled, ...rest }:
  ComponentProps<'button'> & { variant?: Variant; loading?: boolean }) {
  return (
    <button {...rest} disabled={disabled || loading} aria-busy={loading || undefined} className={buttonClass(variant, className)}>
      {loading && <Loader2 className="size-4 animate-spin" aria-hidden />}
      {children}
    </button>
  )
}

/** Botão só com ícone: o nome acessível (label) é obrigatório; 40 px no mouse e 44 px em tela de toque. */
export function IconButton({ label, icon: Icon, variant = 'ghost', className, ...rest }:
  Omit<ComponentProps<'button'>, 'children' | 'aria-label'> & { label: string; icon: IconType; variant?: Variant }) {
  return (
    <button type="button" {...rest} aria-label={label} title={label} className={cn(buttonClass(variant), 'size-10 p-0 pointer-coarse:size-11', className)}>
      <Icon className="size-5" />
    </button>
  )
}

/** Link com aparência de botão (navegação interna). */
export function ButtonLink({ variant = 'primary', className, ...rest }: LinkProps & { variant?: Variant }) {
  return <Link {...rest} className={buttonClass(variant, className)} />
}

// ---- Campos ------------------------------------------------------------------
export function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string; children: ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-sm font-medium text-stone-700">{label}</span>
      {children}
      {hint && !error && <span className="block text-xs text-stone-500">{hint}</span>}
      {error && <span className="block text-xs text-danger-700">{error}</span>}
    </label>
  )
}

// 16 px em telas de toque (abaixo disso o iPhone/iPad dá zoom ao focar o campo); 14 px só com mouse a partir de sm.
const inputCls = 'w-full rounded-control border border-line-strong bg-white px-3 py-2 text-base sm:text-sm pointer-coarse:min-h-11 pointer-coarse:text-base placeholder:text-stone-500 focus:border-ink focus-visible:outline-offset-0 aria-[invalid=true]:border-danger-600 disabled:border-stone-300 disabled:bg-stone-100'
export const Input = (p: ComponentProps<'input'>) => <input {...p} className={cn(inputCls, p.className)} />
export const Textarea = (p: ComponentProps<'textarea'>) => <textarea rows={3} {...p} className={cn(inputCls, p.className)} />
export const Select = (p: ComponentProps<'select'>) => <select {...p} className={cn(inputCls, p.className)} />

export function Checkbox({ label, checked, onChange, disabled }: { label: ReactNode; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <label className={cn('flex min-h-8 items-center gap-2 text-sm pointer-coarse:min-h-11', disabled && 'opacity-60')}>
      <input type="checkbox" className="size-4 shrink-0 accent-ink pointer-coarse:size-5" checked={checked} disabled={disabled}
        onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  )
}

// ---- Superfícies -------------------------------------------------------------
export function Card({ title, actions, children, className }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    // min-w-0: dentro de grid/flex, uma tabela larga rola dentro do cartão em vez de alargar a página no celular.
    <section className={cn('min-w-0 rounded-card border border-line bg-white', className)}>
      {(title || actions) && (
        <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-stone-100 px-4 py-3">
          <h2 className="min-w-0 text-sm font-semibold text-stone-800">{title}</h2>
          {actions && <div className="flex flex-wrap items-center justify-end gap-2">{actions}</div>}
        </header>
      )}
      <div className="p-4">{children}</div>
    </section>
  )
}

const tones: Record<string, string> = {
  stone: 'bg-stone-100 text-stone-700', green: 'bg-success-50 text-success-700', red: 'bg-danger-50 text-danger-700',
  amber: 'bg-warning-50 text-warning-800', blue: 'bg-blue-50 text-blue-700', violet: 'bg-violet-50 text-violet-700',
  teal: 'bg-teal-50 text-teal-700', sky: 'bg-sky-50 text-sky-700', orange: 'bg-orange-50 text-orange-700',
}
export function Badge({ tone = 'stone', children }: { tone?: string; children: ReactNode }) {
  return <span className={cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium', tones[tone] ?? tones.stone)}>{children}</span>
}

// ---- Carregamento e vazio ----------------------------------------------------
export function Spinner({ label = 'Carregando…' }: { label?: string }) {
  return <div role="status" aria-live="polite" className="flex items-center gap-2 p-6 text-sm text-stone-500"><Loader2 className="size-4 animate-spin" aria-hidden />{label}</div>
}

/** Bloco cinza animado no lugar do conteúdo que ainda está carregando (nunca com números de mentira). */
export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cn('ui-skeleton rounded-control bg-stone-200/70', className)} />
}
/** Linhas-esqueleto com rótulo acessível de carregamento. */
export function SkeletonList({ rows = 3, label = 'Carregando…' }: { rows?: number; label?: string }) {
  return (
    <div role="status" aria-live="polite" className="space-y-2">
      <span className="sr-only">{label}</span>
      {Array.from({ length: rows }, (_, i) => <Skeleton key={i} className="h-14 w-full rounded-card" />)}
    </div>
  )
}

/** Esqueleto de página inteira (título, números e lista) enquanto a tela carrega pela primeira vez. */
export function PageSkeleton({ label = 'Carregando…', stats = 0, rows = 3 }: { label?: string; stats?: number; rows?: number }) {
  return (
    <div role="status" aria-live="polite" className="space-y-5">
      <span className="sr-only">{label}</span>
      <div className="space-y-2"><Skeleton className="h-7 w-48" /><Skeleton className="h-4 w-72 max-w-full" /></div>
      {stats > 0 && <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{Array.from({ length: stats }, (_, i) => <Skeleton key={i} className="h-24 rounded-card" />)}</div>}
      <div className="space-y-2">{Array.from({ length: rows }, (_, i) => <Skeleton key={i} className="h-14 w-full rounded-card" />)}</div>
    </div>
  )
}

/** Falha ao carregar: explica e oferece tentar de novo (no lugar de um carregando que nunca termina). */
export function LoadError({ title = 'Não foi possível carregar esta tela', message, onRetry }: { title?: string; message?: string | null; onRetry?: () => unknown }) {
  return (
    <div role="alert">
      <Empty icon={AlertTriangle} title={title} action={onRetry && <RetryButton onRetry={onRetry} />}>
        {message ? `${message} ` : ''}Verifique a conexão e tente de novo. Nada foi alterado.
      </Empty>
    </div>
  )
}

/** A recarga falhou, mas a tela já tinha dados: avisa sem esconder a lista (que pode estar desatualizada). */
export function StaleDataAlert({ title = 'Não foi possível atualizar esta tela', message, onRetry, className }:
  { title?: string; message?: string | null; onRetry?: () => unknown; className?: string }) {
  return (
    <Alert tone="warning" title={title} className={className} action={onRetry && <RetryButton onRetry={onRetry} />}>
      {message ? `${message} ` : ''}Mostrando os últimos dados carregados; podem estar desatualizados.
    </Alert>
  )
}

/** "Tentar de novo" com carregando enquanto a recarga não termina (evita cliques repetidos). */
function RetryButton({ onRetry }: { onRetry: () => unknown }) {
  const [busy, setBusy] = useState(false)
  return (
    <Button variant="secondary" loading={busy} onClick={async () => { setBusy(true); try { await onRetry() } finally { setBusy(false) } }}>
      Tentar de novo
    </Button>
  )
}

/** Estado vazio com orientação: o que é esta área e o que fazer (ação opcional). */
export function Empty({ title, children, icon: Icon = Inbox, action }:
  { title: string; children?: ReactNode; icon?: IconType; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center rounded-card border border-dashed border-stone-300 px-6 py-8 text-center">
      <span aria-hidden className="mb-3 grid size-10 place-items-center rounded-full bg-stone-100 text-stone-500"><Icon className="size-5" /></span>
      <p className="font-semibold text-stone-800">{title}</p>
      {children && <div className="mt-1 max-w-sm text-sm text-stone-500">{children}</div>}
      {action && <div className="mt-4 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  )
}

// ---- Alertas -----------------------------------------------------------------
export type Tone = 'success' | 'warning' | 'danger' | 'info'
const alertStyle: Record<Tone, { box: string; icon: IconType }> = {
  success: { box: 'border-success-200 bg-success-50 text-success-700', icon: CheckCircle2 },
  warning: { box: 'border-warning-200 bg-warning-50 text-warning-800', icon: AlertTriangle },
  danger: { box: 'border-danger-200 bg-danger-50 text-danger-700', icon: XCircle },
  info: { box: 'border-info-200 bg-info-50 text-info-700', icon: Info },
}
/** Aviso dentro da página. Com onClose ganha o botão "Fechar aviso". Erros são anunciados (role="alert"). */
export function Alert({ tone = 'info', title, children, onClose, action, className }:
  { tone?: Tone; title?: ReactNode; children?: ReactNode; onClose?: () => void; action?: ReactNode; className?: string }) {
  const s = alertStyle[tone]
  return (
    <div role={tone === 'danger' ? 'alert' : 'status'} className={cn('flex items-start gap-3 rounded-card border p-3 text-sm', s.box, className)}>
      <s.icon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1">
        {title && <p className="font-semibold">{title}</p>}
        {children && <div className={cn(!!title && 'mt-0.5')}>{children}</div>}
        {action && <div className="mt-2">{action}</div>}
      </div>
      {onClose && (
        <button type="button" onClick={onClose} aria-label="Fechar aviso" className="-m-1 grid size-8 shrink-0 pointer-coarse:size-11 place-items-center rounded-control opacity-70 hover:bg-black/5 hover:opacity-100">
          <X className="size-4" aria-hidden />
        </button>
      )}
    </div>
  )
}

// ---- Diálogos: captura de foco, Esc só no diálogo do topo, foco devolvido ao fechar ----
const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])'
const dialogStack: HTMLElement[] = []
let savedOverflow = ''

export function focusables(root: HTMLElement) {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.getClientRects().length > 0)
}

/** Comportamento comum dos diálogos (Modal e confirmação). */
function useDialog(open: boolean, ref: RefObject<HTMLDivElement | null>, onClose: () => void, initial?: RefObject<HTMLElement | null>) {
  // onClose costuma ser uma função nova a cada render (ex.: () => setX(null)); guardá-la em ref evita
  // que os efeitos abaixo rodem a cada tecla digitada.
  const closeRef = useRef(onClose)
  useEffect(() => { closeRef.current = onClose })
  useEffect(() => {
    const el = ref.current
    if (!open || !el) return
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    dialogStack.push(el)
    if (dialogStack.length === 1) { savedOverflow = document.body.style.overflow; document.body.style.overflow = 'hidden' }
    const onKey = (e: KeyboardEvent) => {
      if (dialogStack[dialogStack.length - 1] !== el) return
      if (e.key === 'Escape') { e.preventDefault(); closeRef.current(); return }
      if (e.key !== 'Tab') return
      const items = focusables(el)
      if (!items.length) { e.preventDefault(); el.focus(); return }
      const first = items[0], last = items[items.length - 1], a = document.activeElement
      if (e.shiftKey && (a === first || a === el || !el.contains(a))) { e.preventDefault(); last.focus() }
      else if (!e.shiftKey && (a === last || !el.contains(a))) { e.preventDefault(); first.focus() }
    }
    document.addEventListener('keydown', onKey)
    // Foco inicial só ao abrir, e só se nada dentro do diálogo já estiver focado: nunca rouba o foco
    // de um campo em edição (no celular isso fechava o teclado a cada letra).
    if (!el.contains(document.activeElement)) (initial?.current ?? el).focus({ preventScroll: true })
    return () => {
      document.removeEventListener('keydown', onKey)
      const i = dialogStack.indexOf(el)
      if (i >= 0) dialogStack.splice(i, 1)
      if (!dialogStack.length) document.body.style.overflow = savedOverflow
      // devolve o foco a quem abriu, se ainda existir e se o foco não estiver em outro diálogo aberto
      const active = document.activeElement
      if (opener?.isConnected && !dialogStack.some((d) => d.contains(active))) opener.focus({ preventScroll: true })
    }
  }, [open, ref, initial])
  return closeRef
}

export function Modal({ open, onClose, title, children, footer, wide }:
  { open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  const closeRef = useDialog(open, ref, onClose)
  if (!open) return null
  return (
    <div className="ui-overlay fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center sm:p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) closeRef.current() }}>
      <div ref={ref} tabIndex={-1} role="dialog" aria-modal aria-label={title} onMouseDown={(e) => e.stopPropagation()}
        className={cn('ui-sheet max-h-[92vh] w-full overflow-y-auto rounded-t-sheet bg-white shadow-e3 outline-none sm:rounded-sheet', wide ? 'sm:max-w-3xl' : 'sm:max-w-lg')}>
        <header className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-stone-100 bg-white py-2 pl-5 pr-3">
          <h2 className="font-semibold">{title}</h2>
          <button type="button" onClick={() => closeRef.current()} aria-label="Fechar" className="grid size-10 shrink-0 place-items-center rounded-control text-stone-600 hover:bg-stone-100 hover:text-ink"><X className="size-5" aria-hidden /></button>
        </header>
        <div className="space-y-4 p-5">{children}</div>
        {footer && <footer className="sticky bottom-0 flex flex-wrap justify-end gap-2 border-t border-stone-100 bg-white px-5 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">{footer}</footer>}
      </div>
    </div>
  )
}

/** Gaveta lateral (menu no celular/tablet): mesmo comportamento do Modal — foco preso, Esc, foco devolvido. */
export function Drawer({ open, onClose, title, children, closeLabel = 'Fechar', className }:
  { open: boolean; onClose: () => void; title: string; children: ReactNode; closeLabel?: string; className?: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const closeRef = useDialog(open, ref, onClose)
  if (!open) return null
  return (
    <div className="ui-overlay fixed inset-0 z-50 bg-black/40" onMouseDown={(e) => { if (e.target === e.currentTarget) closeRef.current() }}>
      <div ref={ref} tabIndex={-1} role="dialog" aria-modal aria-label={title} onMouseDown={(e) => e.stopPropagation()}
        className={cn('ui-drawer relative flex h-full w-[min(20rem,86vw)] flex-col shadow-e3 outline-none', className ?? 'bg-white')}>
        <button type="button" onClick={() => closeRef.current()} aria-label={closeLabel}
          className="absolute right-2 top-[max(0.5rem,env(safe-area-inset-top))] z-10 grid size-11 place-items-center rounded-control text-current opacity-70 hover:bg-black/5 hover:opacity-100">
          <X className="size-5" aria-hidden /></button>
        {children}
      </div>
    </div>
  )
}

// ---- Confirmação própria (substitui window.confirm) --------------------------
export interface ConfirmOptions {
  message: ReactNode
  title?: string
  confirmLabel?: string
  cancelLabel?: string
  /** 'danger' pinta o botão de vermelho e põe o foco inicial em "Cancelar". */
  tone?: 'default' | 'danger'
}
type ConfirmRequest = ConfirmOptions & { resolve: (v: boolean) => void }
let confirmBridge: ((o: ConfirmOptions) => Promise<boolean>) | null = null

/** Pede confirmação num diálogo acessível. Resolve true só se a pessoa confirmar; Esc, clique fora ou "Cancelar" = false. */
export function confirmAction(o: string | ConfirmOptions): Promise<boolean> {
  const opts = typeof o === 'string' ? { message: o } : o
  if (confirmBridge) return confirmBridge(opts)
  return Promise.resolve(window.confirm([opts.title, typeof opts.message === 'string' ? opts.message : ''].filter(Boolean).join('\n\n')))
}

function ConfirmHost() {
  const [req, setReq] = useState<ConfirmRequest | null>(null)
  const cur = useRef<ConfirmRequest | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const okRef = useRef<HTMLButtonElement>(null)
  const ids = useId()
  const finish = useCallback((v: boolean) => { const r = cur.current; cur.current = null; setReq(null); r?.resolve(v) }, [])
  useEffect(() => {
    confirmBridge = (o) => new Promise<boolean>((resolve) => {
      cur.current?.resolve(false)
      const r = { ...o, resolve }
      cur.current = r
      setReq(r)
    })
    return () => { confirmBridge = null; cur.current?.resolve(false); cur.current = null }
  }, [])
  const danger = req?.tone === 'danger'
  const closeRef = useDialog(!!req, ref, () => finish(false), danger ? cancelRef : okRef)
  if (!req) return null
  return (
    <div className="ui-overlay fixed inset-0 z-[70] flex items-end justify-center bg-black/40 sm:items-center sm:p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) closeRef.current() }}>
      <div ref={ref} tabIndex={-1} role="alertdialog" aria-modal aria-labelledby={`${ids}-t`} aria-describedby={`${ids}-m`}
        className="ui-sheet w-full rounded-t-sheet bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-e3 outline-none sm:max-w-md sm:rounded-sheet">
        <div className="flex gap-3">
          {danger && <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-full bg-danger-50 text-danger-600"><AlertTriangle className="size-5" /></span>}
          <div className="min-w-0">
            <h2 id={`${ids}-t`} className="text-h2 font-semibold text-ink">{req.title ?? 'Confirmar ação'}</h2>
            <div id={`${ids}-m`} className="mt-1 whitespace-pre-line text-sm text-stone-600">{req.message}</div>
          </div>
        </div>
        <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button ref={cancelRef} variant="secondary" className="py-2.5 sm:py-2" onClick={() => finish(false)}>{req.cancelLabel ?? 'Cancelar'}</Button>
          <Button ref={okRef} variant={danger ? 'danger' : 'primary'} className="py-2.5 sm:py-2" onClick={() => finish(true)}>{req.confirmLabel ?? 'Confirmar'}</Button>
        </div>
      </div>
    </div>
  )
}

// ---- Cabeçalho e números -----------------------------------------------------
export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-ink">{title}</h1>
        {subtitle && <p className="mt-0.5 text-sm text-stone-500">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  )
}

export function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: ReactNode }) {
  return (
    <div className="rounded-card border border-line bg-white p-4">
      <p className="text-xs font-medium uppercase tracking-wide text-stone-500">{label}</p>
      <p className="tabular mt-1 text-2xl font-semibold text-ink">{value}</p>
      {hint && <p className="mt-1 text-xs text-stone-500">{hint}</p>}
    </div>
  )
}

// ---- Menu de ações -----------------------------------------------------------
export interface MenuItem { label: string; onSelect: () => void; icon?: IconType; danger?: boolean; disabled?: boolean }
/** Menu suspenso: setas ↑/↓, Home/End, Enter, Esc (devolve o foco ao botão), Tab e clique fora fecham. */
export function Menu({ label, items, trigger, align = 'end' }:
  { label: string; items: MenuItem[]; trigger?: ReactNode; align?: 'start' | 'end' }) {
  const [open, setOpen] = useState(false)
  const btn = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const id = useId()
  const enabled = () => [...(list.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not([disabled])') ?? [])]
  useEffect(() => {
    if (!open) return
    enabled()[0]?.focus()
    const onDown = (e: MouseEvent) => { if (!list.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])
  const onKey = (e: ReactKeyboardEvent) => {
    const els = enabled(); const i = els.indexOf(document.activeElement as HTMLButtonElement)
    if (e.key === 'ArrowDown') { e.preventDefault(); els[(i + 1) % els.length]?.focus() }
    else if (e.key === 'ArrowUp') { e.preventDefault(); els[(i - 1 + els.length) % els.length]?.focus() }
    else if (e.key === 'Home') { e.preventDefault(); els[0]?.focus() }
    else if (e.key === 'End') { e.preventDefault(); els.at(-1)?.focus() }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setOpen(false); btn.current?.focus() }
    else if (e.key === 'Tab') setOpen(false)
  }
  return (
    <div className="relative inline-block">
      <button ref={btn} type="button" aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined} aria-label={trigger ? undefined : label}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={(e) => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setOpen(true) } }}
        className={trigger ? buttonClass('secondary') : cn(buttonClass('ghost'), 'size-10 p-0')}>
        {trigger ?? <span aria-hidden className="text-lg leading-none">⋯</span>}
      </button>
      {open && (
        <div ref={list} id={id} role="menu" aria-label={label} onKeyDown={onKey}
          className={cn('ui-pop absolute z-40 mt-1 min-w-48 overflow-hidden rounded-card border border-line bg-white py-1 shadow-e2', align === 'end' ? 'right-0' : 'left-0')}>
          {items.map((it) => (
            <button key={it.label} type="button" role="menuitem" tabIndex={-1} disabled={it.disabled}
              onClick={() => { setOpen(false); btn.current?.focus(); it.onSelect() }}
              className={cn('flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm outline-none hover:bg-stone-100 focus-visible:bg-stone-100 disabled:opacity-50',
                it.danger ? 'text-danger-700' : 'text-stone-800')}>
              {it.icon && <it.icon className="size-4 shrink-0" />}{it.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

// ---- Seletor segmentado ------------------------------------------------------
/** Grupo de opções exclusivas (aria-pressed), para filtros curtos como "Mensal / Anual". */
export function SegmentedControl<T extends string>({ label, value, onChange, options, className }:
  { label: string; value: T; onChange: (v: T) => void; options: { value: T; label: ReactNode }[]; className?: string }) {
  return (
    <div role="group" aria-label={label} className={cn('inline-flex rounded-control border border-line bg-white p-0.5', className)}>
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={value === o.value} onClick={() => onChange(o.value)}
          className={cn('rounded-[calc(var(--radius-control)-2px)] px-3 py-1.5 text-sm font-medium transition-colors duration-150',
            value === o.value ? 'bg-ink text-white' : 'text-stone-600 hover:bg-stone-100')}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

// ---- Toasts ----------------------------------------------------------------
export type ToastTone = 'ok' | 'error' | 'warning' | 'info'
type Toast = { id: number; text: string; tone: ToastTone }
const toastStyle: Record<ToastTone, { box: string; icon: ReactNode }> = {
  ok: { box: 'bg-ink text-white', icon: <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success-400" aria-hidden /> },
  error: { box: 'bg-danger-700 text-white', icon: <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden /> },
  warning: { box: 'bg-warning-100 text-warning-950 ring-1 ring-warning-300', icon: <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning-700" aria-hidden /> },
  info: { box: 'bg-ink text-white', icon: <Info className="mt-0.5 size-4 shrink-0 text-info-300" aria-hidden /> },
}
const ToastCtx = createContext<(text: string, tone?: ToastTone) => void>(() => {})
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([])
  const dismiss = useCallback((id: number) => setItems((x) => x.filter((t) => t.id !== id)), [])
  const push = useCallback((text: string, tone: ToastTone = 'ok') => {
    const id = Date.now() + Math.random()
    setItems((x) => [...x.slice(-3), { id, text, tone }])
    setTimeout(() => dismiss(id), tone === 'error' || tone === 'warning' ? 7000 : 3500)
  }, [dismiss])
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <ConfirmHost />
      {/* no topo: as barras fixas de ação (seleção em massa, revisão de importação) ficam embaixo e não escondem o aviso */}
      <section aria-label="Notificações" className="pointer-events-none fixed inset-x-0 top-[max(0.75rem,env(safe-area-inset-top))] z-[80] flex flex-col items-center gap-2 px-4">
        <div aria-live="polite" className="flex flex-col items-center gap-2">
          {items.filter((t) => t.tone !== 'error').map((t) => <ToastItem key={t.id} t={t} onClose={() => dismiss(t.id)} />)}
        </div>
        <div aria-live="assertive" className="flex flex-col items-center gap-2">
          {items.filter((t) => t.tone === 'error').map((t) => <ToastItem key={t.id} t={t} onClose={() => dismiss(t.id)} />)}
        </div>
      </section>
    </ToastCtx.Provider>
  )
}
function ToastItem({ t, onClose }: { t: Toast; onClose: () => void }) {
  const s = toastStyle[t.tone]
  return (
    <div className={cn('ui-pop pointer-events-auto flex max-w-md items-start gap-2 rounded-card py-2.5 pl-4 pr-1.5 text-sm font-medium shadow-e2', s.box)}>
      {s.icon}
      <span className="min-w-0 flex-1 py-px">{t.text}</span>
      <button type="button" onClick={onClose} aria-label="Fechar aviso" className="-my-1 grid size-7 shrink-0 pointer-coarse:-my-2.5 pointer-coarse:size-11 place-items-center rounded-control opacity-70 hover:bg-white/10 hover:opacity-100">
        <X className="size-4" aria-hidden />
      </button>
    </div>
  )
}
export const useToast = () => useContext(ToastCtx)

export function Table({ head, children }: { head: ReactNode[]; children: ReactNode }) {
  return (
    <div className="overflow-x-auto rounded-card border border-line bg-white">
      <table className="w-full text-left text-sm">
        <thead className="bg-stone-50 text-xs uppercase tracking-wide text-stone-500">
          <tr>{head.map((h, i) => <th key={i} className="px-3 py-2 font-medium">{h}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-stone-100">{children}</tbody>
      </table>
    </div>
  )
}
