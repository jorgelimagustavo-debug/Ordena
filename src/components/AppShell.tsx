import type { ComponentType } from 'react'
import { Link, Outlet, useNavigate } from 'react-router-dom'
import { BarChart3, Bike, Boxes, ChefHat, ClipboardList, CreditCard, FlaskConical, Gift, HeartHandshake,
  LayoutDashboard, LogOut, MessageCircle, Package, Percent, Settings, ShieldCheck, Store, Tag, Rocket, TrendingUp, Users,
  Wallet, ClipboardCheck, UtensilsCrossed, Route, Radar, CalendarClock } from 'lucide-react'
import { useAuth } from '@/lib/auth'
import { useTenant } from '@/lib/tenant'
import { PanelShell } from './PanelShell'
import { Logo, LogoMark } from '@/components/Logo'
import { PayablesReminderProvider, usePayablesReminders } from '@/lib/payablesReminders'
import { pendingTotal, reminderText } from '@/lib/payables'

export type NavGroup = 'Operação' | 'Cardápio' | 'Vendas & Clientes' | 'Financeiro & Relatórios' | 'Loja & Equipe'
interface NavItem { to: string; label: string; icon: ComponentType<{ className?: string }>; perm: string; feature?: string; group?: NavGroup }
// Grupos aprovados na Fase A (decisão 2). Rótulos e rotas são os mesmos de antes (contratos dos E2E).
export const NAV_GROUPS: NavGroup[] = ['Operação', 'Cardápio', 'Vendas & Clientes', 'Financeiro & Relatórios', 'Loja & Equipe']
export const NAV: NavItem[] = [
  { to: '', label: 'Início', icon: LayoutDashboard, perm: 'dashboard.view' },
  { to: 'pedidos', label: 'Pedidos', icon: ClipboardList, perm: 'orders.view', feature: 'order_management', group: 'Operação' },
  { to: 'mesas', label: 'Comandas e mesas', icon: UtensilsCrossed, perm: 'tables.view', feature: 'order_management', group: 'Operação' },
  { to: 'resumo', label: 'Resumo do dia', icon: ClipboardCheck, perm: 'orders.view', feature: 'order_management', group: 'Operação' },
  { to: 'insight', label: 'ORDENA Insight', icon: Radar, perm: 'dashboard.view', group: 'Operação' },
  { to: 'cozinha', label: 'Cozinha', icon: ChefHat, perm: 'kitchen.view', feature: 'order_management', group: 'Operação' },
  { to: 'despacho', label: 'Central de Despacho', icon: Route, perm: 'deliveries.view', feature: 'delivery_management', group: 'Operação' },
  { to: 'entregas', label: 'Entregas', icon: Bike, perm: 'deliveries.view', feature: 'delivery_management', group: 'Operação' },
  { to: 'minhas-entregas', label: 'Minhas entregas', icon: Bike, perm: 'deliveries.update_own', feature: 'delivery_management', group: 'Operação' },
  { to: 'cardapio', label: 'Cardápio', icon: Package, perm: 'products.view', feature: 'product_management', group: 'Cardápio' },
  { to: 'combos', label: 'Combos', icon: Gift, perm: 'products.view', feature: 'combos', group: 'Cardápio' },
  { to: 'estoque', label: 'Estoque', icon: Boxes, perm: 'inventory.view', feature: 'inventory_management', group: 'Cardápio' },
  { to: 'promocoes', label: 'Promoções', icon: Percent, perm: 'products.view', feature: 'promotions', group: 'Vendas & Clientes' },
  { to: 'cupons', label: 'Cupons', icon: Tag, perm: 'coupons.view', feature: 'coupons', group: 'Vendas & Clientes' },
  { to: 'clientes', label: 'Clientes', icon: Users, perm: 'customers.view', feature: 'customer_management', group: 'Vendas & Clientes' },
  { to: 'crm', label: 'CONNECT CRM', icon: HeartHandshake, perm: 'crm.view', feature: 'crm', group: 'Vendas & Clientes' },
  { to: 'divulgacao', label: 'WhatsApp e divulgação', icon: MessageCircle, perm: 'settings.view', group: 'Vendas & Clientes' },
  { to: 'financeiro', label: 'Financeiro', icon: Wallet, perm: 'financial.view', feature: 'financial_management', group: 'Financeiro & Relatórios' },
  { to: 'contas-a-pagar', label: 'Contas a pagar', icon: CalendarClock, perm: 'payables.view', feature: 'financial_management', group: 'Financeiro & Relatórios' },
  { to: 'relatorios', label: 'Relatórios', icon: BarChart3, perm: 'reports.view', group: 'Financeiro & Relatórios' },
  { to: 'analises', label: 'Análises', icon: TrendingUp, perm: 'analytics.view', feature: 'advanced_analytics', group: 'Financeiro & Relatórios' },
  { to: 'configurar', label: 'Configurar loja', icon: Rocket, perm: 'settings.edit', group: 'Loja & Equipe' },
  { to: 'configuracoes', label: 'Configurações', icon: Settings, perm: 'settings.view', group: 'Loja & Equipe' },
  { to: 'equipe', label: 'Equipe', icon: ShieldCheck, perm: 'employees.view', feature: 'employee_management', group: 'Loja & Equipe' },
  { to: 'assinatura', label: 'Plano e assinatura', icon: CreditCard, perm: 'subscription.view', group: 'Loja & Equipe' },
]
// atalhos da barra inferior do celular, na ordem de prioridade (só os liberados pelo perfil e pelo plano).
// Redesign do Início: até 3 atalhos + "Menu" (que abre o menu completo). Dono/gerente: Início, Pedidos, Cozinha, Menu.
const SHORTCUTS = ['', 'pedidos', 'cozinha', 'minhas-entregas', 'mesas', 'cardapio', 'resumo']
const MAX_SHORTCUTS = 3

export function AppShell() {
  return <PayablesReminderProvider><Shell /></PayablesReminderProvider>
}

function Shell() {
  const t = useTenant()
  const { reminders } = usePayablesReminders()
  const { ctx, session, signOut } = useAuth()
  const nav = useNavigate()
  const base = `/app/${t.tenant.slug}`
  // item aparece se o perfil tem a permissão; se o plano não libera, aparece com cadeado
  const items = NAV.filter((i) => t.hasPermission(i.perm)).map((i) => ({ ...i, to: i.to ? `${base}/${i.to}` : base, end: i.to === '',
    locked: !!i.feature && !t.hasFeature(i.feature), key: i.to,
    ...(i.to === 'contas-a-pagar' && pendingTotal(reminders) > 0 ? { badge: pendingTotal(reminders), badgeLabel: reminderText(reminders) } : {}) }))
  const groups = [{ items: items.filter((i) => !i.group) }, ...NAV_GROUPS.map((g) => ({ label: g, items: items.filter((i) => i.group === g) }))]
  const shortcuts = SHORTCUTS.map((k) => items.find((i) => i.key === k && !i.locked)).filter((i) => !!i).slice(0, MAX_SHORTCUTS)
  const role = `${t.tenant.role_name}${t.tenant.is_test ? ' · ambiente de teste' : ''}`

  const brand = (
    <div className="px-4 py-4">
      <Link to="/" className="-my-2 inline-flex min-h-11 items-center"><Logo size="sm" /></Link>
      <p className="mt-1 truncate font-semibold text-ink">{t.tenant.name}</p>
      <p className="text-xs text-stone-500">{role}</p>
      {session?.user.email && <p className="truncate text-xs text-stone-400" title={session.user.email}>{session.user.email}</p>}
      {(ctx?.memberships.length ?? 0) > 1 && (
        <Link to="/app" className="mt-1 inline-block text-xs text-brand-700 hover:underline">Trocar estabelecimento</Link>
      )}
    </div>
  )

  return (
    <PanelShell navLabel="Menu do estabelecimento" groups={groups} shortcuts={shortcuts} title={t.tenant.name} subtitle={role}
      brand={brand} brandCompact={<Link to="/" aria-label="ORDENA" className="grid size-11 place-items-center"><LogoMark className="h-6" /></Link>}
      footer={[
        { label: 'Ver loja pública', icon: Store, href: `/${t.tenant.slug}` },
        ...(ctx?.platform_role ? [{ label: 'Painel MASTER', icon: FlaskConical, to: '/master' }] : []),
        { label: 'Sair', icon: LogOut, onClick: async () => { await signOut(); nav('/entrar') } },
      ]}>
      {t.tenant.tenant_status !== 'active' && (
        <div className="mb-4 rounded-control border border-danger-200 bg-danger-50 px-4 py-3 text-sm text-danger-800">
          Este estabelecimento está {t.tenant.tenant_status === 'suspended' ? 'suspenso' : 'cancelado'} pela administração da plataforma.
          Os dados estão preservados.
        </div>
      )}
      <Outlet />
    </PanelShell>
  )
}
