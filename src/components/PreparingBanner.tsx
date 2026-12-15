// Loja em preparação (criada pelo assistente e ainda não publicada): avisos reutilizados no painel.
import { Link } from 'react-router-dom'
import { Store } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useTenant } from '@/lib/tenant'
import { useData } from '@/lib/useData'
import { currentStep, TOTAL_STEPS, type Onboarding } from '@/lib/wizard'

type Readiness = { published: boolean; missing: string[]; onboarding: Onboarding }

/** Situação de publicação da loja (null enquanto carrega ou sem permissão de ver as configurações). */
export function useReadiness() {
  const t = useTenant()
  const canView = t.hasPermission('settings.view')
  return useData<Readiness>(
    () => canView ? supabase.rpc('storefront_readiness', { p_tenant: t.tenant.tenant_id }) : Promise.resolve({ data: null, error: null }),
    [t.tenant.tenant_id, canView]).data
}

/** Cartão do início do painel: convite para continuar o assistente. */
export function PreparingBanner() {
  const t = useTenant()
  const data = useReadiness()
  if (!data || data.published) return null
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-sheet border border-warning-200 bg-warning-50 p-4">
      <div>
        <p className="font-semibold text-warning-950">Sua loja está em preparação</p>
        <p className="text-sm text-warning-900">Os clientes ainda não veem o cardápio. Você parou na etapa {currentStep(data.onboarding)} de {TOTAL_STEPS}.</p>
      </div>
      {t.hasPermission('settings.edit')
        ? <Link to={`/app/${t.tenant.slug}/configurar`} className="rounded-control bg-ink px-4 py-2 text-sm font-medium text-white">Continuar configuração</Link>
        : <p className="text-sm text-warning-900">Peça ao proprietário para concluir e publicar.</p>}
    </div>
  )
}

/** Faixa curta para as telas do cardápio: lembra que as mudanças ainda não aparecem para os clientes. */
export function PreparingNote({ published }: { published: boolean | null }) {
  const t = useTenant()
  if (published !== false) return null
  return (
    <p className="flex items-start gap-2 rounded-card border border-warning-200 bg-warning-50 px-3 py-2 text-sm text-warning-950">
      <Store className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span><b>Loja em preparação:</b> os clientes ainda não veem este cardápio.{' '}
        {t.hasPermission('settings.edit') && <Link to={`/app/${t.tenant.slug}/configurar`} className="font-medium whitespace-nowrap underline">Publicar a loja</Link>}</span>
    </p>
  )
}
