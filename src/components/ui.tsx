import { lazy, Suspense, useCallback, useEffect, useId, useRef, useState, type ComponentProps,
  type ComponentType, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'
import { Link, type LinkProps } from 'react-router-dom'
import { AlertTriangle, CheckCircle2, Inbox, Info, Loader2, X, XCircle } from 'lucide-react'
import { m } from 'motion/react'
import { pop, rise } from '@/lib/motion'
import { notify, Notifications, type NotifyTone } from '@/lib/notify'
import { cn } from '@/lib/utils'
import { Button, buttonClass, type Variant } from '@/components/ui/button'
import { Field, FieldControl, useFieldControl } from '@/components/ui/field'

/*
 * Peças comuns do ORDENA Design System (Fase C), sobre os tokens de src/index.css.
 * Camada 2: o botão, os diálogos e o Field usam a base shadcn/ui (src/components/ui/*, Radix + cva);
 * a API usada pelas telas continua a mesma. Referência viva: /app/<loja>/design-system.
 */

export { cn, Button, buttonClass }
export type { Variant }

type IconType = ComponentType<{ className?: string }>

// ---- Botões ------------------------------------------------------------------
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
  return <Button asChild variant={variant} className={className}><Link {...rest} /></Button>
}

// ---- Campos ------------------------------------------------------------------
export { Field, FieldControl }

// 16 px em telas de toque (abaixo disso o iPhone/iPad dá zoom ao focar o campo); 14 px só com mouse a partir de sm.
const inputCls = 'w-full rounded-control border border-line-strong bg-white px-3 py-2 text-base sm:text-sm pointer-coarse:min-h-11 pointer-coarse:text-base placeholder:text-stone-500 focus:border-ink focus-visible:outline-offset-0 aria-[invalid=true]:border-danger-600 disabled:border-stone-300 disabled:bg-stone-100'
// Dentro de um Field, os três recebem aria-describedby (dica/erro) e aria-invalid (erro) — ver ui/field.tsx.
export const Input = (p: ComponentProps<'input'>) => <input {...useFieldControl(p)} className={cn(inputCls, p.className)} />
export const Textarea = (p: ComponentProps<'textarea'>) => <textarea rows={3} {...useFieldControl(p)} className={cn(inputCls, p.className)} />
export const Select = (p: ComponentProps<'select'>) => <select {...useFieldControl(p)} className={cn(inputCls, p.className)} />

/** Chave liga/desliga (role="switch"): rótulo e descrição clicáveis, acessível por teclado. */
export function Switch({ label, description, checked, onChange, disabled }:
  { label: ReactNode; description?: ReactNode; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  const id = useId()
  return (
    <div className={cn('flex items-start justify-between gap-4', disabled && 'opacity-60')}>
      <div className="min-w-0">
        <label htmlFor={id} className="text-sm font-medium text-ink">{label}</label>
        {description && <p id={id + '-d'} className="mt-0.5 text-sm text-stone-500">{description}</p>}
      </div>
      <button id={id} type="button" role="switch" aria-checked={checked} aria-describedby={description ? id + '-d' : undefined} disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn('relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border transition-colors duration-150 disabled:cursor-not-allowed',
          checked ? 'border-ink bg-ink' : 'border-stone-300 bg-stone-200')}>
        <span aria-hidden className={cn('inline-block size-5 rounded-full bg-white shadow transition-transform duration-150', checked ? 'translate-x-6' : 'translate-x-1')} />
      </button>
    </div>
  )
}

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
    <m.div role="alert" {...rise}>
      <Empty icon={AlertTriangle} title={title} action={onRetry && <RetryButton onRetry={onRetry} />}>
        {message ? `${message} ` : ''}Verifique a conexão e tente de novo. Nada foi alterado.
      </Empty>
    </m.div>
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

// ---- Diálogos: base shadcn/ui + Radix (src/components/ui/dialog.tsx, aparência em src/components/dialogs.tsx) ----
// Foco preso, Esc só no diálogo do topo, foco devolvido ao fechar, fundo sem rolagem e fora do alcance de
// leitores de tela. O código do Radix fica num pedaço separado do bundle: é pedido quando o navegador fica
// ocioso (preloadDialogs, na raiz) ou, no máximo, quando o primeiro diálogo abre.
const loadDialogs = () => import('@/components/dialogs')
const ModalView = lazy(() => loadDialogs().then((r) => ({ default: r.ModalView })))
const DrawerView = lazy(() => loadDialogs().then((r) => ({ default: r.DrawerView })))
const ConfirmView = lazy(() => loadDialogs().then((r) => ({ default: r.ConfirmView })))

/** Baixa o pedaço dos diálogos sem bloquear a primeira tela (chamado uma vez, na raiz). */
function usePreloadDialogs() {
  useEffect(() => {
    const go = () => { void loadDialogs().catch(() => {}) }
    if ('requestIdleCallback' in window) { const id = window.requestIdleCallback(go, { timeout: 4000 }); return () => window.cancelIdleCallback(id) }
    const t = setTimeout(go, 1500); return () => clearTimeout(t)
  }, [])
}

export function Modal({ open, onClose, title, children, footer, wide }:
  { open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  if (!open) return null
  return <Suspense fallback={null}><ModalView onClose={onClose} title={title} footer={footer} wide={wide}>{children}</ModalView></Suspense>
}

/** Gaveta lateral (menu no celular/tablet): mesmo comportamento do Modal — foco preso, Esc, foco devolvido. */
export function Drawer({ open, onClose, title, children, closeLabel = 'Fechar', className }:
  { open: boolean; onClose: () => void; title: string; children: ReactNode; closeLabel?: string; className?: string }) {
  if (!open) return null
  return <Suspense fallback={null}><DrawerView onClose={onClose} title={title} closeLabel={closeLabel} className={className}>{children}</DrawerView></Suspense>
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
  if (!req) return null
  return (
    <Suspense fallback={null}>
      <ConfirmView message={req.message} title={req.title} confirmLabel={req.confirmLabel} cancelLabel={req.cancelLabel} tone={req.tone} onFinish={finish} />
    </Suspense>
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
        <m.div {...pop} ref={list} id={id} role="menu" aria-label={label} onKeyDown={onKey}
          className={cn('absolute z-40 mt-1 min-w-48 overflow-hidden rounded-card border border-line bg-white py-1 shadow-e2', align === 'end' ? 'right-0' : 'left-0')}>
          {items.map((it) => (
            <button key={it.label} type="button" role="menuitem" tabIndex={-1} disabled={it.disabled}
              onClick={() => { setOpen(false); btn.current?.focus(); it.onSelect() }}
              className={cn('flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm outline-none hover:bg-stone-100 focus-visible:bg-stone-100 disabled:opacity-50',
                it.danger ? 'text-danger-700' : 'text-stone-800')}>
              {it.icon && <it.icon className="size-4 shrink-0" />}{it.label}
            </button>
          ))}
        </m.div>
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
// Os avisos passam pelo ponto único de notificações (src/lib/notify.tsx, sobre o Sonner).
// `useToast()` continua igual para as telas: toast(texto, 'ok' | 'error' | 'warning' | 'info').
export type ToastTone = NotifyTone
const legacyToast = (text: string, tone: ToastTone = 'ok') => { notify(text, tone) }
/** Raiz dos avisos e das confirmações. Montar uma vez só, perto da raiz do app. */
export function ToastProvider({ children }: { children: ReactNode }) {
  usePreloadDialogs()
  return (
    <>
      {children}
      <ConfirmHost />
      <Notifications />
    </>
  )
}
/** Atalho da API antiga; telas novas podem importar `notify` de '@/lib/notify' direto. */
export const useToast = () => legacyToast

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
