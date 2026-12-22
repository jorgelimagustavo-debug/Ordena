// Estrutura comum dos painéis (estabelecimento e MASTER) — Fase D do Design System.
// Uma única lista de navegação, que muda de forma conforme a largura:
//   • celular (< 768 px): barra superior com o nome + barra de atalhos fixa embaixo; o menu completo abre numa gaveta;
//   • tablet (768–1023 px, ex.: iPad em retrato): trilho lateral só com ícones (o nome fica para leitores de tela e
//     na dica), botão para abrir o menu completo;
//   • desktop (≥ 1024 px): barra lateral completa, com os grupos.
// A coluna da barra lateral acompanha toda a altura da página (o fundo não "acaba" ao rolar) e o conteúdo dela
// fica fixo na tela.
import { useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react'
import { Link, NavLink, useLocation } from 'react-router-dom'
import { Lock, Menu as MenuIcon, PanelLeftOpen } from 'lucide-react'
import { cn, Drawer } from './ui'

type Icon = ComponentType<{ className?: string; 'aria-hidden'?: boolean }>
export interface ShellItem { to: string; label: string; icon: Icon; end?: boolean; locked?: boolean
  /** número de pendências ao lado do item (ex.: contas a pagar de hoje e atrasadas); `badgeLabel` é o texto para leitores de tela */
  badge?: number; badgeLabel?: string }
export interface ShellGroup { label?: string; items: ShellItem[] }
export interface ShellAction { label: string; icon: Icon; to?: string; href?: string; onClick?: () => void }

interface Props {
  /** nome acessível da navegação (contrato dos E2E: "Menu do estabelecimento") */
  navLabel: string
  groups: ShellGroup[]
  /** atalhos da barra inferior do celular (até 4; o 5º botão é sempre "Menu") */
  shortcuts: ShellItem[]
  footer: ShellAction[]
  /** bloco opcional acima do rodapé do menu (ex.: destaque do NEXA); some no trilho do tablet */
  aside?: ReactNode
  brand: ReactNode
  brandCompact: ReactNode
  title: string
  subtitle?: ReactNode
  tone?: 'light' | 'dark'
  children: ReactNode
}

const toneCls = {
  light: { side: 'bg-white text-stone-700 border-line', head: 'text-stone-500', item: 'text-stone-700 hover:bg-stone-100 hover:text-ink',
    active: 'bg-ink text-white hover:bg-ink hover:text-white', rule: 'border-line', bar: 'bg-white/95 border-line text-stone-600' },
  dark: { side: 'bg-ink text-stone-300 border-stone-800', head: 'text-stone-500', item: 'text-stone-300 hover:bg-white/10 hover:text-white',
    active: 'bg-white/15 text-white', rule: 'border-stone-800', bar: 'bg-stone-900/95 border-stone-800 text-stone-300' },
}

function NavList({ p, responsive, onNavigate }: { p: Props; responsive: boolean; onNavigate?: () => void }) {
  const c = toneCls[p.tone ?? 'light']
  // no trilho (tablet) o texto some da tela, mas continua sendo o nome do link
  const label = responsive ? 'md:max-lg:sr-only' : ''
  const itemCls = (active: boolean) => cn('relative flex items-center gap-2.5 rounded-control px-3 text-sm',
    responsive ? 'min-h-11 md:max-lg:justify-center md:max-lg:px-0 lg:min-h-9' : 'min-h-11', active ? c.active : c.item)
  const groups = p.groups.filter((g) => g.items.length)
  // a lista é longa: a página atual sempre aparece na barra lateral/gaveta (sem rolar a página)
  const listRef = useRef<HTMLDivElement>(null)
  const { pathname } = useLocation()
  useEffect(() => {
    const box = listRef.current, cur = box?.querySelector<HTMLElement>('[aria-current="page"]')
    if (!box || !cur || !box.getClientRects().length) return
    const b = box.getBoundingClientRect(), c = cur.getBoundingClientRect()
    if (c.top < b.top || c.bottom > b.bottom) box.scrollTop += c.top - b.top - (b.height - c.height) / 2
  }, [pathname])
  return (
    <nav aria-label={p.navLabel} className="flex min-h-0 flex-1 flex-col">
      <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2">
        {groups.map((g, gi) => {
          const id = `${responsive ? 'r' : 'd'}-nav-g${gi}`
          return (
            <div key={gi} className={cn(gi > 0 && 'mt-3', gi > 0 && responsive && cn('md:max-lg:mt-2 md:max-lg:border-t md:max-lg:pt-2', c.rule))}>
              {g.label && <p id={id} className={cn('px-3 pb-1 text-[11px] font-semibold uppercase tracking-wide', c.head, label)}>{g.label}</p>}
              <ul className="space-y-0.5" aria-labelledby={g.label ? id : undefined}>
                {g.items.map((i) => (
                  <li key={i.to}>
                    <NavLink end={i.end} to={i.to} onClick={onNavigate} title={responsive ? i.label : undefined} className={({ isActive }) => itemCls(isActive)}>
                      <i.icon className="size-4 shrink-0" aria-hidden />
                      <span className={cn('flex-1', label)}>{i.label}</span>
                      {!!i.badge && !i.locked && (
                        <span className={cn('min-w-5 rounded-full bg-danger-600 px-1.5 text-center text-[11px] font-semibold leading-5 text-white tabular', responsive && 'md:max-lg:absolute md:max-lg:right-1 md:max-lg:top-0.5 md:max-lg:min-w-4 md:max-lg:px-1 md:max-lg:text-[10px] md:max-lg:leading-4')}>
                          <span aria-hidden>{i.badge > 99 ? '99+' : i.badge}</span><span className="sr-only">{i.badgeLabel ?? `${i.badge} pendências`}</span>
                        </span>
                      )}
                      {i.locked && <Lock className={cn('size-3.5 opacity-60', responsive && 'md:max-lg:hidden')} aria-label="Recurso de outro plano" />}
                    </NavLink>
                  </li>
                ))}
              </ul>
            </div>
          )
        })}
      </div>
      {p.aside}
      <ul className={cn('space-y-0.5 border-t p-2', c.rule)}>
        {p.footer.map((a) => {
          const inner = <><a.icon className="size-4 shrink-0" aria-hidden /><span className={label}>{a.label}</span></>
          const cls = cn(itemCls(false), 'w-full')
          return (
            <li key={a.label}>
              {a.href ? <a href={a.href} target="_blank" rel="noreferrer" className={cls} title={responsive ? a.label : undefined}>{inner}</a>
                : a.to ? <Link to={a.to} onClick={onNavigate} className={cls} title={responsive ? a.label : undefined}>{inner}</Link>
                : <button type="button" onClick={() => { onNavigate?.(); a.onClick?.() }} className={cls} title={responsive ? a.label : undefined}>{inner}</button>}
            </li>
          )
        })}
      </ul>
    </nav>
  )
}

export function PanelShell(p: Props) {
  const [open, setOpen] = useState(false)
  const c = toneCls[p.tone ?? 'light']
  const dark = p.tone === 'dark'
  return (
    // --panel-bottom: altura da barra de atalhos do celular; telas com barras próprias fixas embaixo usam esse valor
    <div className="flex min-h-dvh bg-paper [--panel-bottom:calc(4rem+env(safe-area-inset-bottom))] md:[--panel-bottom:0px]">
      {/* coluna da barra lateral: estica até o fim da página; o conteúdo fica preso no topo da janela */}
      <aside className={cn('hidden shrink-0 self-stretch border-r md:block md:w-[72px] lg:w-[248px]', c.side)}>
        <div className="sticky top-0 flex h-dvh flex-col">
          <div className={cn('border-b', c.rule)}>
            <div className="hidden lg:block">{p.brand}</div>
            <div className="flex flex-col items-center gap-1 py-2 lg:hidden">
              {p.brandCompact}
              <button type="button" onClick={() => setOpen(true)} aria-label="Abrir menu completo" aria-haspopup="dialog" aria-expanded={open}
                title="Abrir menu completo" className={cn('grid size-11 place-items-center rounded-control', c.item)}>
                <PanelLeftOpen className="size-5" aria-hidden /></button>
            </div>
          </div>
          <NavList p={p} responsive />
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className={cn('sticky top-0 z-30 flex min-h-14 items-center gap-3 border-b px-4 pt-[env(safe-area-inset-top)] backdrop-blur lg:hidden', c.bar)}>
          <span className="md:hidden">{p.brandCompact}</span>
          <div className="min-w-0 flex-1">
            <p className={cn('truncate font-semibold', dark ? 'text-white' : 'text-ink')}>{p.title}</p>
            {p.subtitle && <p className="truncate text-xs opacity-80">{p.subtitle}</p>}
          </div>
        </header>
        <main className="mx-auto w-full max-w-6xl p-4 pb-[calc(var(--panel-bottom)+1.5rem)] sm:p-6 sm:pb-[calc(var(--panel-bottom)+1.5rem)]">{p.children}</main>
      </div>

      {/* celular: atalhos sempre à mão + menu completo */}
      <nav aria-label="Atalhos" className={cn('fixed inset-x-0 bottom-0 z-30 border-t pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden', c.bar)}>
        <ul className="mx-auto flex max-w-lg">
          {p.shortcuts.slice(0, 4).map((i) => (
            <li key={i.to} className="flex-1">
              <NavLink end={i.end} to={i.to} className={({ isActive }) => cn('flex h-16 flex-col items-center justify-center gap-1 px-1 text-[11px] font-medium leading-tight',
                isActive ? (dark ? 'text-white' : 'text-brand-700') : '')}>
                {({ isActive }) => <><i.icon className={cn('size-5', isActive && !dark && 'text-brand-600')} aria-hidden /><span className="max-w-full truncate">{i.label}</span></>}
              </NavLink>
            </li>
          ))}
          <li className="flex-1">
            <button type="button" onClick={() => setOpen(true)} aria-haspopup="dialog" aria-expanded={open}
              className="flex h-16 w-full flex-col items-center justify-center gap-1 px-1 text-[11px] font-medium">
              <MenuIcon className="size-5" aria-hidden /><span>Menu</span></button>
          </li>
        </ul>
      </nav>

      <Drawer open={open} onClose={() => setOpen(false)} title={p.navLabel} closeLabel="Fechar menu" className={c.side}>
        <div className={cn('border-b pr-12 pt-[env(safe-area-inset-top)]', c.rule)}>{p.brand}</div>
        <NavList p={p} responsive={false} onNavigate={() => setOpen(false)} />
      </Drawer>
    </div>
  )
}
