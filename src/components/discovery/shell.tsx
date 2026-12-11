import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Link, NavLink } from 'react-router-dom'
import { ClipboardList, Home, Store } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { sortStores, type PublicStore } from '@/lib/discovery'
import { cn } from '@/components/ui'
import { Logo, LogoMark } from '@/components/Logo'
import { ComandaEdge, nightButtonClass } from './night'

/*
 * Moldura das páginas públicas no tema noturno (home, /lojas e /pedidos): cabeçalho, barra inferior, rodapé,
 * carregamento das lojas, esqueleto e avisos. Dados só de public.list_public_stores().
 * Celular e tablet (< lg): barra inferior Início · Lojas · Pedidos, acima da área segura do iPhone.
 * Computador (≥ lg): os mesmos destinos no cabeçalho; sem barra inferior.
 */

export type StoresLoad = { state: 'loading' } | { state: 'error' } | { state: 'ready'; stores: PublicStore[] }

/** Lojas públicas (abertas primeiro), com recarga para o "Tentar de novo". */
export function usePublicStores() {
  const [load, setLoad] = useState<StoresLoad>({ state: 'loading' })
  const reload = useCallback(() => {
    setLoad({ state: 'loading' })
    supabase.rpc('list_public_stores').then(({ data, error }) => {
      if (error) setLoad({ state: 'error' })
      else setLoad({ state: 'ready', stores: sortStores((data ?? []) as PublicStore[]) })
    }, () => setLoad({ state: 'error' }))
  }, [])
  useEffect(() => { reload() }, [reload])
  return { load, reload }
}

/** Fundo escuro também na área de rolagem elástica do iPhone e na barra do navegador. */
export function useNightChrome(title: string) {
  useEffect(() => {
    const prevTitle = document.title
    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
    const prevTheme = meta?.content
    document.title = title
    document.documentElement.style.backgroundColor = '#0c0a09'
    meta?.setAttribute('content', '#0c0a09')
    return () => {
      document.title = prevTitle
      document.documentElement.style.backgroundColor = ''
      if (meta && prevTheme) meta.setAttribute('content', prevTheme)
    }
  }, [title])
}

const MAIN_NAV = [
  { to: '/', label: 'Início', icon: Home, end: true },
  { to: '/lojas', label: 'Lojas', icon: Store, end: false },
  { to: '/pedidos', label: 'Pedidos', icon: ClipboardList, end: false },
] as const

export function NightHeader() {
  return (
    <header className="sticky top-0 z-30 border-b border-night-line/70 bg-night-950/90 pt-[env(safe-area-inset-top)] backdrop-blur supports-[backdrop-filter]:bg-night-950/75">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-5 py-2.5">
        <Link to="/" aria-label="ORDENA, página inicial" className="-ml-1 inline-flex min-h-11 items-center rounded-control px-1"><Logo tone="dark" size="sm" /></Link>
        <nav aria-label="Principal" className="flex items-center gap-1">
          {MAIN_NAV.map((n) => (
            <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => cn('hidden min-h-11 items-center rounded-full px-3 text-sm font-bold hover:text-night-text lg:inline-flex',
              isActive ? 'text-brand-400' : 'text-night-soft')}>{n.label}</NavLink>
          ))}
          <Link to="/#para-lojistas" className={nightButtonClass('secondary', 'px-4 lg:ml-2')}>
            <Store className="size-4 text-brand-400" aria-hidden />Para lojistas
          </Link>
        </nav>
      </div>
    </header>
  )
}

/** Teclado virtual aberto: um campo de texto em foco ou a área visível bem menor que a janela. */
function useKeyboardOpen() {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const isField = (el: Element | null) => !!el && (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT'
      || (el.tagName === 'INPUT' && !['button', 'checkbox', 'radio', 'submit', 'reset', 'range', 'color', 'file'].includes((el as HTMLInputElement).type)))
    const vv = window.visualViewport
    const keyboardNow = () => isField(document.activeElement) || (!!vv && window.innerHeight - vv.height > 150)
    // Some na hora quando o teclado abre; volta só depois do toque terminar (e o teclado fechar). Assim a barra
    // nunca aparece embaixo do dedo e não "rouba" o toque de um botão perto do fim da tela.
    let timer: ReturnType<typeof setTimeout> | undefined
    const update = () => {
      clearTimeout(timer)
      if (keyboardNow()) setOpen(true)
      else timer = setTimeout(() => setOpen(keyboardNow()), 300)
    }
    document.addEventListener('focusin', update); document.addEventListener('focusout', update)
    vv?.addEventListener('resize', update)
    return () => { clearTimeout(timer); document.removeEventListener('focusin', update); document.removeEventListener('focusout', update); vv?.removeEventListener('resize', update) }
  }, [])
  return open
}

/** Barra inferior do consumidor (celular e tablet). Some com o teclado aberto para não cobrir o campo. */
export function BottomNav() {
  const keyboard = useKeyboardOpen()
  return (
    <nav aria-label="Navegação" data-keyboard={keyboard || undefined}
      className={cn('fixed inset-x-0 bottom-0 z-40 border-t border-night-line bg-night-900/95 pb-[env(safe-area-inset-bottom)] backdrop-blur supports-[backdrop-filter]:bg-night-900/85 lg:hidden',
        keyboard && 'hidden')}>
      <ul className="mx-auto grid max-w-xl grid-cols-3 pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]">
        {MAIN_NAV.map(({ to, label, icon: Icon, end }) => (
          <li key={to}>
            <NavLink to={to} end={end} className={({ isActive }) => cn('flex min-h-16 flex-col items-center justify-center gap-1 text-xs font-bold transition-colors',
              isActive ? 'text-brand-400' : 'text-night-muted hover:text-night-text')}>
              {({ isActive }) => (<>
                <span className={cn('grid h-7 w-12 place-items-center rounded-full transition-colors', isActive && 'bg-brand-600/20')}><Icon className="size-5" aria-hidden /></span>
                {label}
              </>)}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  )
}

/** Página noturna completa: fundo, respiro inferior para a barra e laterais (área segura do iPhone, inclusive na horizontal) e a barra. */
export function NightPage({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-dvh bg-night-950 pb-[calc(4rem+env(safe-area-inset-bottom))] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] text-night-text lg:pb-0">
      {children}
      <BottomNav />
    </div>
  )
}

export function NightFooter() {
  return (
    <footer className="border-t border-night-line bg-night-900">
      <div className="mx-auto grid max-w-6xl gap-6 px-5 py-10 sm:grid-cols-[1fr_auto] sm:items-start">
        <div>
          <Link to="/" aria-label="ORDENA, página inicial" className="-ml-1 inline-flex min-h-11 items-center rounded-control px-1"><Logo tone="dark" size="sm" /></Link>
          <p className="mt-2 max-w-sm text-sm text-night-muted">Cardápio digital, pedidos e gestão para restaurantes e deliveries.</p>
        </div>
        <nav aria-label="Rodapé" className="grid grid-cols-2 gap-x-6 text-sm sm:flex sm:flex-wrap sm:gap-x-2">
          <Link to="/lojas" className="inline-flex min-h-11 items-center text-night-soft hover:text-night-text sm:px-2">Todas as lojas</Link>
          <Link to="/pedidos" className="inline-flex min-h-11 items-center text-night-soft hover:text-night-text sm:px-2">Pedidos neste aparelho</Link>
          <Link to="/#para-lojistas" className="inline-flex min-h-11 items-center font-bold text-brand-400 hover:text-brand-500 sm:px-2">Para lojistas</Link>
          <Link to="/entrar" className="inline-flex min-h-11 items-center text-night-soft hover:text-night-text sm:px-2">Entrar no painel</Link>
          <Link to="/termos" className="inline-flex min-h-11 items-center text-night-soft hover:text-night-text sm:px-2">Termos de uso</Link>
          <Link to="/privacidade" className="inline-flex min-h-11 items-center text-night-soft hover:text-night-text sm:px-2">Privacidade</Link>
        </nav>
      </div>
      <p className="mx-auto max-w-6xl px-5 pb-8 text-xs text-night-muted">
        © {new Date().getFullYear()} ORDENA® · <a href="mailto:suporte@ordenaapp.com.br" className="inline-flex min-h-11 items-center underline-offset-2 hover:underline">suporte@ordenaapp.com.br</a>
      </p>
    </footer>
  )
}

export function StoresSkeleton() {
  return (
    <div role="status" aria-label="Carregando lojas" className="grid gap-3 sm:grid-cols-2">
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="flex items-center gap-4 rounded-sheet border border-night-line bg-night-800 p-4">
          <span className="size-16 shrink-0 animate-pulse rounded-full bg-night-700 motion-reduce:animate-none" />
          <span className="flex-1 space-y-2">
            <span className="block h-4 w-2/3 animate-pulse rounded-full bg-night-700 motion-reduce:animate-none" />
            <span className="block h-3 w-1/2 animate-pulse rounded-full bg-night-700 motion-reduce:animate-none" />
          </span>
        </div>
      ))}
    </div>
  )
}

export function Notice({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="overflow-hidden rounded-sheet border border-night-line bg-night-800">
      <div className="flex flex-col items-center px-6 py-10 text-center">
        <LogoMark tone="dark" className="h-10" />
        <p className="mt-4 text-lg font-extrabold text-night-text">{title}</p>
        {children && <p className="mt-1 max-w-md text-sm text-night-soft">{children}</p>}
        {action && <div className="mt-5">{action}</div>}
      </div>
      <ComandaEdge tone="night-950" />
    </div>
  )
}
