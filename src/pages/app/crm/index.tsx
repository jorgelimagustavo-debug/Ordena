// CONNECT CRM: módulo nativo de relacionamento (recurso de plano "crm": PRO e MASTER).
// Uma leitura de dados (CrmProvider) alimenta as 9 seções; cada ação respeita permissão + RLS no banco.
import { NavLink, Route, Routes } from 'react-router-dom'
import { useTenant } from '@/lib/tenant'
import { FeatureGate } from '@/components/gates'
import { Alert, cn, LoadError, PageHeader, PageSkeleton, StaleDataAlert } from '@/components/ui'
import { CrmProvider, useCrm } from './context'
import Overview from './Overview'
import Customers from './Customers'
import Profile from './Profile'
import Segments, { Vip } from './Segments'
import Recovery from './Recovery'
import Campaigns, { CampaignDetail, NewCampaign } from './Campaigns'
import Birthdays from './Birthdays'
import Reports from './Reports'
import Settings from './Settings'
import Loyalty from './Loyalty'

const SECTIONS = [
  { to: '', label: 'Visão geral', end: true }, { to: 'clientes', label: 'Clientes' }, { to: 'segmentos', label: 'Segmentos' },
  { to: 'recuperacao', label: 'Recuperação' }, { to: 'campanhas', label: 'Campanhas' }, { to: 'aniversariantes', label: 'Aniversariantes' },
  { to: 'vip', label: 'Clientes VIP' }, { to: 'pontos', label: 'Pontos' }, { to: 'relatorios', label: 'Relatórios' }, { to: 'configuracoes', label: 'Configurações' },
]

export default function ConnectCrm() {
  return (
    <FeatureGate feature="crm" permission="crm.view" title="CONNECT CRM">
      <FeatureGate permission="customers.view"><Shell /></FeatureGate>
    </FeatureGate>
  )
}

function Shell() {
  const t = useTenant()
  const base = `/app/${t.tenant.slug}/crm`
  return (
    <div className="space-y-4">
      <PageHeader title="CONNECT CRM" subtitle="Relacionamento com clientes a partir dos pedidos reais da loja." />
      <nav aria-label="Seções do CONNECT CRM" className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
        <ul className="flex min-w-max gap-1 border-b border-line">
          {SECTIONS.map((s) => (
            <li key={s.to}><NavLink to={s.to ? `${base}/${s.to}` : base} end={s.end} data-testid={`crm-nav-${s.to || 'overview'}`}
              className={({ isActive }) => cn('-mb-px inline-flex min-h-10 items-center border-b-2 px-3 text-sm font-medium whitespace-nowrap',
                isActive ? 'border-ink text-ink' : 'border-transparent text-stone-500 hover:text-ink')}>{s.label}</NavLink></li>))}
        </ul>
      </nav>
      <CrmProvider fallback={({ loading, error, reload }) => loading ? <PageSkeleton label="Carregando clientes" stats={4} rows={5} />
        : <LoadError message={error ?? 'Não foi possível carregar o CRM'} onRetry={reload} />}>
        <Body />
      </CrmProvider>
    </div>
  )
}

function Body() {
  const crm = useCrm()
  return (
    <>
      {crm.stale && <StaleDataAlert message={crm.stale} onRetry={crm.reload} />}
      {crm.truncated && <Alert tone="warning">A loja tem {crm.total} clientes; o CRM analisa os 10.000 com compra mais recente.</Alert>}
      <Routes>
        <Route index element={<Overview />} />
        <Route path="clientes" element={<Customers />} />
        <Route path="clientes/:id" element={<Profile />} />
        <Route path="segmentos" element={<Segments />} />
        <Route path="recuperacao" element={<Recovery />} />
        <Route path="campanhas" element={<Campaigns />} />
        <Route path="campanhas/nova" element={<NewCampaign />} />
        <Route path="campanhas/:id" element={<CampaignDetail />} />
        <Route path="aniversariantes" element={<Birthdays />} />
        <Route path="vip" element={<Vip />} />
        <Route path="pontos" element={<Loyalty />} />
        <Route path="relatorios" element={<Reports />} />
        <Route path="configuracoes" element={<Settings />} />
        <Route path="*" element={<Alert tone="warning">Seção não encontrada.</Alert>} />
      </Routes>
    </>
  )
}
