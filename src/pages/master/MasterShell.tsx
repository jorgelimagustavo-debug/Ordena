import { Outlet, Link } from 'react-router-dom'
import { Bot, Building2, FlaskConical, Gauge, Layers, LogOut, ScrollText, Settings, Store } from 'lucide-react'
import { useAuth } from '@/lib/auth'
import { ActionProvider } from '@/components/gates'
import { Logo, LogoMark } from '@/components/Logo'
import { PanelShell } from '@/components/PanelShell'

// Mesma estrutura do painel do estabelecimento (Fase D): barra lateral no desktop, trilho no tablet,
// atalhos + gaveta no celular. Tom escuro para distinguir o ambiente da plataforma.
const ITEMS = [
  { to: '/master', label: 'Indicadores', icon: Gauge, end: true },
  { to: '/master/estabelecimentos', label: 'Estabelecimentos', icon: Building2 },
  { to: '/master/planos', label: 'Planos e recursos', icon: Layers },
  { to: '/master/simulador', label: 'Simulador', icon: FlaskConical },
  { to: '/master/auditoria', label: 'Auditoria', icon: ScrollText },
  { to: '/master/configuracoes', label: 'Parâmetros', icon: Settings },
  { to: '/master/nexa', label: 'GESTÃO NEXA', icon: Bot },
]
const NEXA_ONLY = ITEMS.filter((i) => i.to === '/master/nexa')

export default function MasterShell() {
  const { ctx, session, signOut } = useAuth()
  const role = ctx?.platform_role === 'platform_owner' ? 'Platform Owner' : ctx?.platform_role ? 'Platform Admin' : 'NEXA MASTER'
  // equipe do NEXA MASTER sem papel na plataforma vê só a GESTÃO NEXA
  const items = ctx?.platform_role ? ITEMS : NEXA_ONLY
  const badge = <span className="rounded bg-brand-600 px-1.5 py-0.5 text-[10px] font-bold tracking-[0.2em] text-white">MASTER</span>
  return (
    <PanelShell tone="dark" navLabel="Menu MASTER" title="Painel MASTER" subtitle={role}
      groups={[{ label: 'Plataforma', items }]}
      shortcuts={items.slice(0, 4)}
      brand={
        <div className="px-4 py-4">
          <Link to="/master" className="-my-2 inline-flex min-h-11 items-center gap-2"><Logo tone="dark" size="sm" />{badge}</Link>
          <p className="mt-1 text-xs text-stone-400">{role}</p>
          {session?.user.email && <p className="truncate text-xs text-stone-500" title={session.user.email}>{session.user.email}</p>}
        </div>}
      brandCompact={<Link to="/master" aria-label="Painel MASTER" className="grid size-11 place-items-center"><LogoMark tone="dark" className="h-6" /></Link>}
      footer={[
        { label: 'Estabelecimentos (painel)', icon: Store, to: '/app' },
        { label: 'Sair', icon: LogOut, onClick: signOut },
      ]}>
      <ActionProvider><Outlet /></ActionProvider>
    </PanelShell>
  )
}
