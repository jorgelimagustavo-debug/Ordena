import { lazy, Suspense, type ReactNode } from 'react'
import { BrowserRouter, Navigate, Outlet, Route, Routes, useLocation, useParams } from 'react-router-dom'
import { AuthProvider, useAuth } from '@/lib/auth'
import { TenantProvider } from '@/lib/tenant'
import { supabaseConfigured } from '@/lib/supabase'
import { hasPendingAuthRedirectError, hasPendingInvite } from '@/lib/authFlow'
import { Spinner, ToastProvider } from '@/components/ui'
import { MotionProvider } from '@/components/motion'
import { RouteAnalytics } from '@/components/RouteAnalytics'
import { ActionProvider } from '@/components/gates'
import { AppShell } from '@/components/AppShell'
import { useNexaMaster } from '@/lib/nexaMaster'
import { LegalAcceptanceGate } from '@/components/LegalAcceptanceGate'

const Home = lazy(() => import('@/pages/public/Home'))
const Stores = lazy(() => import('@/pages/public/Stores'))
const DeviceOrders = lazy(() => import('@/pages/public/DeviceOrders'))
const Login = lazy(() => import('@/pages/public/Auth').then((m) => ({ default: m.Login })))
const Signup = lazy(() => import('@/pages/public/Auth').then((m) => ({ default: m.Signup })))
const ResetPassword = lazy(() => import('@/pages/public/Auth').then((m) => ({ default: m.ResetPassword })))
const ForgotPassword = lazy(() => import('@/pages/public/Auth').then((m) => ({ default: m.ForgotPassword })))
const Privacy = lazy(() => import('@/pages/public/Legal').then((m) => ({ default: m.Privacy })))
const Terms = lazy(() => import('@/pages/public/Legal').then((m) => ({ default: m.Terms })))
const LegalIndex = lazy(() => import('@/pages/public/LegalCenter').then((m) => ({ default: m.LegalIndex })))
const LegalDocPage = lazy(() => import('@/pages/public/LegalCenter').then((m) => ({ default: m.LegalDocPage })))
const SubjectRequest = lazy(() => import('@/pages/public/LegalCenter').then((m) => ({ default: m.SubjectRequestPage })))
const Onboarding = lazy(() => import('@/pages/public/Onboarding'))
const TenantPicker = lazy(() => import('@/pages/public/TenantPicker'))
const Storefront = lazy(() => import('@/pages/public/Storefront'))
const OrderTracking = lazy(() => import('@/pages/public/OrderTracking'))

const Dashboard = lazy(() => import('@/pages/app/Dashboard'))
const Orders = lazy(() => import('@/pages/app/Orders'))
const Kitchen = lazy(() => import('@/pages/app/Kitchen'))
const Tables = lazy(() => import('@/pages/app/Tables'))
const Deliveries = lazy(() => import('@/pages/app/Deliveries'))
const Dispatch = lazy(() => import('@/pages/app/Dispatch'))
const CourierPanel = lazy(() => import('@/pages/app/CourierPanel'))
const Menu = lazy(() => import('@/pages/app/Menu'))
const MenuImport = lazy(() => import('@/pages/app/MenuImport'))
const Combos = lazy(() => import('@/pages/app/Combos'))
const Promotions = lazy(() => import('@/pages/app/Promotions'))
const Coupons = lazy(() => import('@/pages/app/Coupons'))
const Inventory = lazy(() => import('@/pages/app/Inventory'))
const Customers = lazy(() => import('@/pages/app/Customers'))
const Crm = lazy(() => import('@/pages/app/crm'))
const Financial = lazy(() => import('@/pages/app/Financial'))
const Payables = lazy(() => import('@/pages/app/Payables'))
const Reports = lazy(() => import('@/pages/app/Reports'))
const ShiftSummary = lazy(() => import('@/pages/app/ShiftSummary'))
const Insight = lazy(() => import('@/pages/app/Insight'))
const Analytics = lazy(() => import('@/pages/app/Analytics'))
const Team = lazy(() => import('@/pages/app/Team'))
const SettingsPage = lazy(() => import('@/pages/app/Settings'))
const Divulgacao = lazy(() => import('@/pages/app/Divulgacao'))
const Wizard = lazy(() => import('@/pages/app/Wizard'))
const Subscription = lazy(() => import('@/pages/app/Subscription'))
const DesignSystem = lazy(() => import('@/pages/app/DesignSystem'))
const Nexa = lazy(() => import('@/pages/app/Nexa'))

const MasterShell = lazy(() => import('@/pages/master/MasterShell'))
const MasterDashboard = lazy(() => import('@/pages/master/MasterDashboard'))
const MasterTenants = lazy(() => import('@/pages/master/Tenants'))
const MasterTenantDetail = lazy(() => import('@/pages/master/TenantDetail'))
const MasterPlans = lazy(() => import('@/pages/master/Plans'))
const MasterSimulator = lazy(() => import('@/pages/master/Simulator'))
const MasterAudit = lazy(() => import('@/pages/master/Audit'))
const MasterSettings = lazy(() => import('@/pages/master/PlatformSettings'))
const MasterNexa = lazy(() => import('@/pages/master/NexaAdmin'))

// Link de e-mail inválido/expirado que caiu fora das telas de autenticação (ex.: /onboarding ou a página inicial):
// leva ao login, que explica o problema e oferece reenviar a confirmação.
function AuthLinkErrorGate({ children }: { children: ReactNode }) {
  const { pathname } = useLocation()
  if (hasPendingAuthRedirectError() && !['/entrar', '/redefinir-senha', '/recuperar-senha'].includes(pathname)) {
    const plan = new URLSearchParams(location.search).get('plano')
    return <Navigate to={`/entrar${plan ? `?plano=${encodeURIComponent(plan)}` : ''}`} replace />
  }
  return <InviteGate>{children}</InviteGate>
}

// Link de convite da equipe: a pessoa chega com sessão e sem senha. Depois que a sessão do link é lida,
// leva para criar a senha (sem isso ela cairia no login pedindo uma senha que nunca criou).
function InviteGate({ children }: { children: ReactNode }) {
  const { pathname } = useLocation()
  const { session, loading } = useAuth()
  if (!hasPendingInvite() || pathname === '/redefinir-senha') return <>{children}</>
  if (loading) return <Spinner />
  if (session) return <Navigate to="/redefinir-senha?convite=1" replace />
  return <>{children}</>
}

function RequireAuth({ children }: { children: ReactNode }) {
  const { session, loading } = useAuth()
  if (loading) return <Spinner />
  // leva junto a busca (ex.: ?conferir= do QR do talão) para voltar ao mesmo ponto depois do login
  if (!session) return <Navigate to={`/entrar?next=${encodeURIComponent(location.pathname + location.search)}`} replace />
  return <LegalAcceptanceGate>{children}</LegalAcceptanceGate>
}

function RequireMaster({ children }: { children: ReactNode }) {
  const { ctx, loading } = useAuth()
  const loc = useLocation()
  const nexa = useNexaMaster(!loading && !!ctx && !ctx.platform_role)
  if (loading || !ctx) return <Spinner />
  // A interface apenas esconde; o banco recusa qualquer RPC administrativa de não-admins.
  if (ctx.platform_role) return <>{children}</>
  // Equipe do NEXA MASTER (permissão independente) sem papel na plataforma: só a GESTÃO NEXA
  if (nexa === null) return <Spinner />
  if (!nexa) return <Navigate to="/app" replace />
  if (loc.pathname.replace(/\/+$/, '') !== '/master/nexa') return <Navigate to="/master/nexa" replace />
  return <>{children}</>
}

function TenantRoute() {
  const { slug } = useParams()
  const { ctx } = useAuth()
  if (!ctx) return <Spinner />
  const m = ctx.memberships.find((x) => x.slug === slug)
  if (!m) return <Navigate to="/app" replace />
  return (
    <TenantProvider key={m.tenant_id} tenant={m}>
      <ActionProvider upgradePath={`/app/${m.slug}/assinatura`}><Outlet /></ActionProvider>
    </TenantProvider>
  )
}

function NotConfigured() {
  return (
    <div className="mx-auto max-w-lg p-8">
      <h1 className="text-lg font-semibold">Configuração pendente</h1>
      <p className="mt-2 text-sm text-stone-600">Defina VITE_SUPABASE_URL e VITE_SUPABASE_PUBLISHABLE_KEY (veja DEPLOYMENT.md).</p>
    </div>
  )
}

export default function App() {
  if (!supabaseConfigured) return <NotConfigured />
  return (
    <BrowserRouter>
      <RouteAnalytics />
      <MotionProvider>
      <ToastProvider>
        <AuthProvider>
          <Suspense fallback={<Spinner />}>
            <AuthLinkErrorGate>
            <Routes>
              <Route path="/" element={<Home />} />
              {/* A página do lojista agora é uma seção da inicial; o endereço antigo continua funcionando. */}
              <Route path="/para-lojistas" element={<Navigate to="/#para-lojistas" replace />} />
              <Route path="/lojas" element={<Stores />} />
              <Route path="/pedidos" element={<DeviceOrders />} />
              <Route path="/entrar" element={<Login />} />
              <Route path="/cadastro" element={<Signup />} />
              <Route path="/recuperar-senha" element={<ForgotPassword />} />
              <Route path="/redefinir-senha" element={<ResetPassword />} />
              <Route path="/pedido/:token" element={<OrderTracking />} />
              <Route path="/privacidade" element={<Privacy />} />
              <Route path="/termos" element={<Terms />} />
              <Route path="/legal" element={<LegalIndex />} />
              <Route path="/legal/:slug" element={<LegalDocPage />} />
              <Route path="/privacidade/solicitar" element={<SubjectRequest />} />
              <Route path="/onboarding" element={<RequireAuth><Onboarding /></RequireAuth>} />
              <Route path="/app" element={<RequireAuth><TenantPicker /></RequireAuth>} />
              <Route path="/app/:slug" element={<RequireAuth><TenantRoute /></RequireAuth>}>
                <Route element={<AppShell />}>
                  <Route index element={<Dashboard />} />
                  <Route path="pedidos" element={<Orders />} />
                  <Route path="resumo" element={<ShiftSummary />} />
                  <Route path="insight" element={<Insight />} />
                  <Route path="cozinha" element={<Kitchen />} />
                  <Route path="mesas" element={<Tables />} />
                  <Route path="entregas" element={<Deliveries />} />
                  <Route path="despacho" element={<Dispatch />} />
                  <Route path="minhas-entregas" element={<CourierPanel />} />
                  <Route path="cardapio" element={<Menu />} />
                  <Route path="cardapio/importar" element={<MenuImport />} />
                  <Route path="combos" element={<Combos />} />
                  <Route path="promocoes" element={<Promotions />} />
                  <Route path="cupons" element={<Coupons />} />
                  <Route path="estoque" element={<Inventory />} />
                  <Route path="clientes" element={<Customers />} />
                  <Route path="crm/*" element={<Crm />} />
                  <Route path="financeiro" element={<Financial />} />
                  <Route path="contas-a-pagar" element={<Payables />} />
                  <Route path="relatorios" element={<Reports />} />
                  <Route path="analises" element={<Analytics />} />
                  <Route path="equipe" element={<Team />} />
                  <Route path="divulgacao" element={<Divulgacao />} />
                  <Route path="configurar" element={<Wizard />} />
                  <Route path="configuracoes" element={<SettingsPage />} />
                  <Route path="assinatura" element={<Subscription />} />
                  <Route path="nexa" element={<Nexa />} />
                  {/* referência interna do design system: fora do menu, sem dados */}
                  <Route path="design-system" element={<DesignSystem />} />
                </Route>
              </Route>
              <Route path="/master" element={<RequireAuth><RequireMaster><MasterShell /></RequireMaster></RequireAuth>}>
                <Route index element={<MasterDashboard />} />
                <Route path="estabelecimentos" element={<MasterTenants />} />
                <Route path="estabelecimentos/:id" element={<MasterTenantDetail />} />
                <Route path="planos" element={<MasterPlans />} />
                <Route path="simulador" element={<MasterSimulator />} />
                <Route path="auditoria" element={<MasterAudit />} />
                <Route path="configuracoes" element={<MasterSettings />} />
                <Route path="nexa" element={<MasterNexa />} />
              </Route>
              <Route path="/:slug" element={<Storefront />} />
            </Routes>
            </AuthLinkErrorGate>
          </Suspense>
        </AuthProvider>
      </ToastProvider>
      </MotionProvider>
    </BrowserRouter>
  )
}
