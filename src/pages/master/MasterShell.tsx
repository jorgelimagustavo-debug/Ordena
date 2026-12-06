import { NavLink, Outlet, Link } from 'react-router-dom'
import { Building2, FlaskConical, Gauge, Layers, ScrollText, Settings } from 'lucide-react'
import { useAuth } from '@/lib/auth'
import { ActionProvider } from '@/components/gates'
import { cn } from '@/components/ui'
import { Logo } from '@/components/Logo'

const ITEMS = [
  { to: '/master', label: 'Indicadores', icon: Gauge, end: true },
  { to: '/master/estabelecimentos', label: 'Estabelecimentos', icon: Building2 },
  { to: '/master/planos', label: 'Planos e recursos', icon: Layers },
  { to: '/master/simulador', label: 'Simulador', icon: FlaskConical },
  { to: '/master/auditoria', label: 'Auditoria', icon: ScrollText },
  { to: '/master/configuracoes', label: 'Parâmetros', icon: Settings },
]

export default function MasterShell() {
  const { ctx, signOut } = useAuth()
  return (
    <div className="min-h-dvh bg-stone-50">
      <header className="border-b border-stone-800 bg-stone-900 text-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
          <Link to="/master" className="inline-flex items-center gap-2"><Logo tone="dark" className="[&>span:nth-child(2)]:text-xl" markClassName="h-6" /><span className="rounded bg-brand-600 px-1.5 py-0.5 text-[10px] font-bold tracking-[0.2em] text-white">MASTER</span></Link>
          <nav aria-label="Menu MASTER" className="flex flex-1 flex-wrap gap-1 text-sm">
            {ITEMS.map((i) => <NavLink key={i.to} to={i.to} end={i.end} className={({ isActive }) => cn('flex items-center gap-1.5 rounded-md px-2.5 py-1.5', isActive ? 'bg-white/15' : 'text-stone-300 hover:text-white')}><i.icon className="size-4" />{i.label}</NavLink>)}
          </nav>
          <span className="text-xs text-stone-400">{ctx?.platform_role === 'platform_owner' ? 'Platform Owner' : 'Platform Admin'}</span>
          <Link to="/app" className="text-xs text-stone-300 hover:text-white">Estabelecimentos</Link>
          <button onClick={signOut} className="text-xs text-stone-300 hover:text-white">Sair</button>
        </div>
      </header>
      <main className="mx-auto max-w-7xl p-4 sm:p-6"><ActionProvider><Outlet /></ActionProvider></main>
    </div>
  )
}
