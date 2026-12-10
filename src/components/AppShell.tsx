import { useState, type ComponentType } from 'react'
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom'
import { BarChart3, Bike, Boxes, ChefHat, ClipboardList, CreditCard, FlaskConical, Gift, HeartHandshake,
  LayoutDashboard, Lock, LogOut, Menu, MessageCircle, Package, Percent, Settings, ShieldCheck, Store, Tag, Rocket, TrendingUp, Users,
  Wallet, X, ClipboardCheck } from 'lucide-react'
import { useAuth } from '@/lib/auth'
import { useTenant } from '@/lib/tenant'
import { cn } from './ui'
import { Logo, LogoMark } from '@/components/Logo'

interface NavItem { to: string; label: string; icon: ComponentType<{ className?: string }>; perm: string; feature?: string }
export const NAV: NavItem[] = [
  { to: '', label: 'Início', icon: LayoutDashboard, perm: 'dashboard.view' },
  { to: 'pedidos', label: 'Pedidos', icon: ClipboardList, perm: 'orders.view', feature: 'order_management' },
  { to: 'resumo', label: 'Resumo do dia', icon: ClipboardCheck, perm: 'orders.view', feature: 'order_management' },
  { to: 'cozinha', label: 'Cozinha', icon: ChefHat, perm: 'kitchen.view', feature: 'order_management' },
  { to: 'entregas', label: 'Entregas', icon: Bike, perm: 'deliveries.view', feature: 'delivery_management' },
  { to: 'minhas-entregas', label: 'Minhas entregas', icon: Bike, perm: 'deliveries.update_own', feature: 'delivery_management' },
  { to: 'cardapio', label: 'Cardápio', icon: Package, perm: 'products.view', feature: 'product_management' },
  { to: 'combos', label: 'Combos', icon: Gift, perm: 'products.view', feature: 'combos' },
  { to: 'promocoes', label: 'Promoções', icon: Percent, perm: 'products.view', feature: 'promotions' },
  { to: 'cupons', label: 'Cupons', icon: Tag, perm: 'coupons.view', feature: 'coupons' },
  { to: 'estoque', label: 'Estoque', icon: Boxes, perm: 'inventory.view', feature: 'inventory_management' },
  { to: 'clientes', label: 'Clientes', icon: Users, perm: 'customers.view', feature: 'customer_management' },
  { to: 'crm', label: 'CRM', icon: HeartHandshake, perm: 'crm.view', feature: 'crm' },
  { to: 'financeiro', label: 'Financeiro', icon: Wallet, perm: 'financial.view', feature: 'financial_management' },
  { to: 'relatorios', label: 'Relatórios', icon: BarChart3, perm: 'reports.view' },
  { to: 'analises', label: 'Análises', icon: TrendingUp, perm: 'analytics.view', feature: 'advanced_analytics' },
  { to: 'equipe', label: 'Equipe', icon: ShieldCheck, perm: 'employees.view', feature: 'employee_management' },
  { to: 'configurar', label: 'Configurar loja', icon: Rocket, perm: 'settings.edit' },
  { to: 'divulgacao', label: 'WhatsApp e divulgação', icon: MessageCircle, perm: 'settings.view' },
  { to: 'configuracoes', label: 'Configurações', icon: Settings, perm: 'settings.view' },
  { to: 'assinatura', label: 'Plano e assinatura', icon: CreditCard, perm: 'subscription.view' },
]

export function AppShell() {
  const t = useTenant()
  const { ctx, signOut } = useAuth()
  const nav = useNavigate()
  const [open, setOpen] = useState(false)
  const base = `/app/${t.tenant.slug}`
  // item aparece se o perfil tem a permissão; se o plano não libera, aparece com cadeado
  const items = NAV.filter((i) => t.hasPermission(i.perm))

  const sidebar = (
    <nav aria-label="Menu do estabelecimento" className="flex h-full flex-col">
      <div className="border-b border-stone-200 px-4 py-4">
        <Link to="/" className="inline-flex"><Logo size="sm" /></Link>
        <p className="mt-1 truncate font-semibold">{t.tenant.name}</p>
        <p className="text-xs text-stone-500">{t.tenant.role_name}{t.tenant.is_test && ' · ambiente de teste'}</p>
        {(ctx?.memberships.length ?? 0) > 1 && (
          <Link to="/app" className="mt-1 inline-block text-xs text-brand-700 hover:underline">Trocar estabelecimento</Link>
        )}
      </div>
      <ul className="flex-1 space-y-0.5 overflow-y-auto p-2">
        {items.map((i) => {
          const locked = i.feature && !t.hasFeature(i.feature)
          return (
            <li key={i.to}>
              <NavLink end={i.to === ''} to={i.to ? `${base}/${i.to}` : base} onClick={() => setOpen(false)}
                className={({ isActive }) => cn('flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm',
                  isActive ? 'bg-stone-900 text-white' : 'text-stone-700 hover:bg-stone-100')}>
                <i.icon className="size-4 shrink-0" />
                <span className="flex-1">{i.label}</span>
                {locked && <Lock className="size-3.5 opacity-60" aria-label="Recurso de outro plano" />}
              </NavLink>
            </li>
          )
        })}
      </ul>
      <div className="space-y-1 border-t border-stone-200 p-2">
        <a href={`/${t.tenant.slug}`} target="_blank" rel="noreferrer"
          className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-stone-700 hover:bg-stone-100">
          <Store className="size-4" /> Ver loja pública
        </a>
        {ctx?.platform_role && (
          <Link to="/master" className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-stone-700 hover:bg-stone-100">
            <FlaskConical className="size-4" /> Painel MASTER
          </Link>
        )}
        <button onClick={async () => { await signOut(); nav('/entrar') }}
          className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-stone-700 hover:bg-stone-100">
          <LogOut className="size-4" /> Sair
        </button>
      </div>
    </nav>
  )

  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[248px_1fr]">
      <aside className="hidden border-r border-stone-200 bg-white lg:block lg:h-dvh lg:sticky lg:top-0">{sidebar}</aside>
      <div className="sticky top-0 z-30 flex items-center justify-between border-b border-stone-200 bg-white px-4 py-3 lg:hidden">
        <button onClick={() => setOpen(true)} aria-label="Abrir menu"><Menu className="size-5" /></button>
        <span className="truncate font-semibold">{t.tenant.name}</span>
        <Link to="/" aria-label="ORDENA"><LogoMark className="h-5" /></Link>
      </div>
      {open && (
        <div className="fixed inset-0 z-40 bg-black/40 lg:hidden" onClick={() => setOpen(false)}>
          <aside className="h-full w-72 bg-white" onClick={(e) => e.stopPropagation()}>
            <button className="absolute left-60 top-3 rounded p-1 text-white" onClick={() => setOpen(false)} aria-label="Fechar menu"><X /></button>
            {sidebar}
          </aside>
        </div>
      )}
      <main className="mx-auto w-full max-w-6xl p-4 sm:p-6">
        {t.tenant.tenant_status !== 'active' && (
          <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            Este estabelecimento está {t.tenant.tenant_status === 'suspended' ? 'suspenso' : 'cancelado'} pela administração da plataforma.
            Os dados estão preservados.
          </div>
        )}
        <Outlet />
      </main>
    </div>
  )
}
