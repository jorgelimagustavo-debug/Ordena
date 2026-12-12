// "Pausar a loja agora": aviso e controle rápido no painel (migração 0033).
// Pausar só bloqueia pedidos online da vitrine; balcão, impressão e WhatsApp seguem como estão.
import { useEffect, useState } from 'react'
import { PauseCircle, PlayCircle } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useTenant } from '@/lib/tenant'
import { useData } from '@/lib/useData'
import { Button, Modal } from '@/components/ui'
import { useAction } from '@/components/gates'
import { isPaused, PAUSE_OPTIONS, pauseUntilLabel } from '@/lib/availability'

export function useStorePause() {
  const t = useTenant()
  const tid = t.tenant.tenant_id
  const { data, reload } = useData<{ paused_until: string | null } | null>(() => supabase.from('tenant_settings')
    .select('paused_until').eq('tenant_id', tid).maybeSingle(), [tid])
  const [now, setNow] = useState(() => Date.now())
  // a pausa por tempo termina sozinha: o aviso acompanha sem recarregar
  useEffect(() => { const i = setInterval(() => setNow(Date.now()), 15000); return () => clearInterval(i) }, [])
  const until = data?.paused_until ?? null
  return { until, paused: isPaused(until, now), label: pauseUntilLabel(until, now), reload,
    canPause: t.hasPermission('settings.edit') || t.hasPermission('orders.confirm') }
}

/** Botão "Pausar pedidos" (quando aberta) — vai no cabeçalho da tela. */
export function PauseButton({ state }: { state: ReturnType<typeof useStorePause> }) {
  const t = useTenant()
  const run = useAction()
  const [choosing, setChoosing] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  if (!state.canPause || state.paused) return null
  async function pause(minutes: number | null) {
    setBusy(String(minutes))
    const r = await run(() => supabase.rpc('set_store_pause', { p_tenant: t.tenant.tenant_id, p_minutes: minutes }), 'Loja pausada: a vitrine não aceita novos pedidos')
    setBusy(null)
    if (r !== undefined) { setChoosing(false); state.reload() }
  }
  return (
    <>
      <Button variant="secondary" onClick={() => setChoosing(true)}><PauseCircle className="size-4" aria-hidden />Pausar pedidos</Button>
      {choosing && (
        <Modal open onClose={() => setChoosing(false)} title="Pausar pedidos da loja">
          <p className="text-sm text-stone-600">A vitrine continua visível, mas não aceita novos pedidos durante a pausa. Pedidos já recebidos,
            pedidos do balcão, impressão e WhatsApp continuam normais. A pausa nunca abre a loja fora do horário.</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {PAUSE_OPTIONS.map((o) => (
              <Button key={o.label} variant="secondary" loading={busy === String(o.minutes)} disabled={!!busy} onClick={() => pause(o.minutes)}>{o.label}</Button>
            ))}
          </div>
        </Modal>
      )}
    </>
  )
}

/** Aviso fixo enquanto a loja está pausada, com "Retomar agora" para quem pode. */
export function PauseBanner({ state }: { state: ReturnType<typeof useStorePause> }) {
  const t = useTenant()
  const run = useAction()
  const [busy, setBusy] = useState(false)
  if (!state.paused) return null
  async function resume() {
    setBusy(true)
    const r = await run(() => supabase.rpc('set_store_pause', { p_tenant: t.tenant.tenant_id, p_minutes: 0 }), 'Loja retomada: a vitrine voltou a aceitar pedidos')
    setBusy(false)
    if (r !== undefined) state.reload()
  }
  return (
    <div role="status" className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-card border border-danger-200 bg-danger-50 px-3 py-2.5 text-sm text-danger-700">
      <PauseCircle className="size-5 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1 basis-48"><span className="font-semibold">Loja pausada {state.label}.</span>
        <span className="block text-xs">A vitrine não aceita novos pedidos agora. Balcão, impressão e WhatsApp seguem normais.</span></span>
      {state.canPause && <Button variant="secondary" className="px-3 py-1.5" loading={busy} onClick={resume}>
        {!busy && <PlayCircle className="size-4" aria-hidden />}Retomar agora</Button>}
    </div>
  )
}
