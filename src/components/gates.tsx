import { createContext, useCallback, useContext, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Lock, Sparkles } from 'lucide-react'
import { useTenant } from '@/lib/tenant'
import { parseEngineError, type EngineError } from '@/lib/errors'
import { Button, Modal, useToast } from './ui'

/** Exibe o conteúdo apenas se plano + permissão permitirem; caso contrário mostra
 *  o bloqueio comercial (plano) ou o aviso de acesso (permissão). */
export function FeatureGate({ feature, permission, children, title }:
  { feature?: string; permission?: string; children: ReactNode; title?: string }) {
  const t = useTenant()
  if (t.loading) return null
  if (feature && !t.hasFeature(feature)) return <LockedFeature feature={feature} title={title} />
  if (permission && !t.hasPermission(permission)) {
    return (
      <div className="rounded-xl border border-stone-200 bg-white p-8 text-center">
        <Lock className="mx-auto size-6 text-stone-400" />
        <p className="mt-2 font-medium">Seu perfil não tem acesso a esta área</p>
        <p className="mt-1 text-sm text-stone-500">Peça ao proprietário ou gerente para liberar a permissão necessária.</p>
      </div>
    )
  }
  return <>{children}</>
}

export function LockedFeature({ feature, title }: { feature: string; title?: string }) {
  const t = useTenant()
  const info = t.catalog[feature]
  const source = t.entitlements[feature]?.source
  const noSub = source === 'no_valid_subscription' || source?.startsWith('tenant_')
  return (
    <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-8 text-center">
      <Sparkles className="mx-auto size-6 text-amber-600" />
      <p className="mt-2 font-semibold text-stone-900">{title ?? info?.name ?? 'Recurso'} não está disponível {noSub ? 'no momento' : 'no seu plano'}</p>
      <p className="mx-auto mt-1 max-w-md text-sm text-stone-600">
        {noSub ? 'Sua assinatura não está ativa. Regularize para voltar a usar os recursos. Seus dados estão preservados.'
               : info?.description ?? 'Este recurso pertence a outro plano.'}
      </p>
      {t.hasPermission('subscription.view') && (
        <Link to={`/app/${t.tenant.slug}/assinatura${noSub ? '' : `?recurso=${encodeURIComponent(feature)}`}`} className="mt-4 inline-flex rounded-lg bg-stone-900 px-4 py-2 text-sm font-medium text-white hover:bg-stone-800">
          {noSub ? 'Ver assinatura' : 'Ver planos e fazer upgrade'}
        </Link>
      )}
    </div>
  )
}

export function LimitMeter({ limitKey }: { limitKey: string }) {
  const t = useTenant()
  const l = t.limit(limitKey)
  const name = t.catalog[limitKey]?.name ?? limitKey
  if (!l.enabled) return null
  const pct = l.max ? Math.min(100, Math.round((l.used / l.max) * 100)) : 0
  return (
    <div className="min-w-44 text-xs text-stone-600" aria-label={`Uso de ${name}`}>
      <div className="flex justify-between"><span>{name}</span><span className="tabular">{l.used} / {l.max ?? '∞'}</span></div>
      {l.max !== null && (
        <div className="mt-1 h-1.5 rounded-full bg-stone-200">
          <div className={`h-1.5 rounded-full ${pct >= 100 ? 'bg-red-500' : pct >= 80 ? 'bg-amber-500' : 'bg-emerald-500'}`} style={{ width: `${pct}%` }} />
        </div>
      )}
    </div>
  )
}

// ---- Execução de ações com tratamento padronizado de limite/plano/permissão ----
type Runner = <T>(fn: () => PromiseLike<{ data: T | null; error: unknown }>, okMsg?: string) => Promise<T | null | undefined>
const ActionCtx = createContext<Runner>(async () => undefined)

export function ActionProvider({ upgradePath, children }: { upgradePath?: string; children: ReactNode }) {
  const toast = useToast()
  const [blocked, setBlocked] = useState<EngineError | null>(null)
  const run = useCallback<Runner>(async (fn, okMsg) => {
    const { data, error } = await fn()
    if (error) {
      const e = parseEngineError(error)
      if (e.kind === 'limit_reached' || e.kind === 'feature_locked') setBlocked(e)
      else toast(e.message, 'error')
      return undefined
    }
    if (okMsg) toast(okMsg)
    return data
  }, [toast])
  return (
    <ActionCtx.Provider value={run}>
      {children}
      <Modal open={!!blocked} onClose={() => setBlocked(null)}
        title={blocked?.kind === 'limit_reached' ? 'Limite do plano atingido' : 'Recurso de outro plano'}
        footer={<>
          <Button variant="secondary" onClick={() => setBlocked(null)}>Fechar</Button>
          {upgradePath && <Link to={`${upgradePath}?recurso=${encodeURIComponent(blocked?.kind === 'limit_reached' ? blocked.limit : blocked?.kind === 'feature_locked' ? blocked.feature : '')}`} onClick={() => setBlocked(null)}
            className="inline-flex rounded-lg bg-stone-900 px-3.5 py-2 text-sm font-medium text-white">Ver planos</Link>}
        </>}>
        <p className="text-sm text-stone-700">{blocked?.message}</p>
        {blocked && 'hint' in blocked && blocked.hint && <p className="text-sm font-medium text-stone-900">{blocked.hint}</p>}
        {blocked?.kind === 'limit_reached' && <p className="text-xs text-stone-500">Os dados já cadastrados continuam preservados.</p>}
      </Modal>
    </ActionCtx.Provider>
  )
}
export const useAction = () => useContext(ActionCtx)
