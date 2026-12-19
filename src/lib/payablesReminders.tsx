// Lembretes do Contas a pagar dentro do app (sem e-mail nem WhatsApp).
// Uma consulta leve e só de leitura (payables_reminders, por GET) alimenta o número no menu, o aviso no Início e um aviso por dia
// ao abrir o painel. Inclui o aviso antecipado (contas que vencem nos próximos N dias, configurável por loja).
// Atualiza sozinha: ao trocar de tela, a cada REFRESH_MS com a aba visível e ao voltar para a aba. Assim o aviso do dia
// aparece mesmo com o painel parado numa tela (por exemplo, na virada do dia). Só roda para quem tem payables.view.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { supabase } from './supabase'
import { useTenant } from './tenant'
import { notify } from './notify'
import { pendingTotal, reminderText, reminderTone, type Reminders } from './payables'

/** Intervalo da atualização automática com a aba visível. */
export const REFRESH_MS = 2 * 60_000
/** Ao voltar para a aba: só consulta de novo se a última consulta tiver mais que isso. */
const FOCUS_MIN_MS = 30_000

interface Ctx { reminders: Reminders | null; refresh: () => void }
const PayablesCtx = createContext<Ctx>({ reminders: null, refresh: () => {} })

const seenKey = (tid: string, day: string) => `ordena:contas-a-pagar:aviso:${tid}:${day}`

export function PayablesReminderProvider({ children }: { children: ReactNode }) {
  const t = useTenant()
  const tid = t.tenant.tenant_id
  const enabled = t.can('payables.view')
  const { pathname } = useLocation()
  const [state, setState] = useState<{ tid: string; data: Reminders } | null>(null)
  const [tick, setTick] = useState(0)
  const last = useRef(0)
  const refresh = useCallback(() => setTick((n) => n + 1), [])

  useEffect(() => {
    if (!enabled) return
    let off = false
    last.current = Date.now()
    void supabase.rpc('payables_reminders', { p_tenant: tid }, { get: true }).then(({ data, error }) => {
      if (off || error || !data) return
      const r = data as Reminders
      // só troca o estado quando algo mudou (a atualização automática não redesenha o painel à toa)
      setState((prev) => (prev?.tid === tid && JSON.stringify(prev.data) === JSON.stringify(r) ? prev : { tid, data: r }))
      // aviso do dia: uma vez por loja e por dia (no fuso da loja), só quando há algo atrasado, para hoje ou chegando
      if (pendingTotal(r) > 0) {
        try {
          const k = seenKey(tid, r.today)
          if (!localStorage.getItem(k)) {
            localStorage.setItem(k, '1')
            const tone = reminderTone(r)
            notify[tone === 'info' ? 'info' : 'warning'](`Contas a pagar: ${reminderText(r)}.`, { description: 'Veja em Financeiro & Relatórios › Contas a pagar.' })
          }
        } catch { /* navegador sem armazenamento local: o número no menu e o aviso no Início continuam */ }
      }
    })
    return () => { off = true }
  }, [enabled, tid, pathname, tick])

  // Atualização automática: de tempos em tempos com a aba visível e ao voltar para a aba
  useEffect(() => {
    if (!enabled) return
    const visible = () => typeof document === 'undefined' || document.visibilityState === 'visible'
    const id = window.setInterval(() => { if (visible()) refresh() }, REFRESH_MS)
    const onBack = () => { if (visible() && Date.now() - last.current > FOCUS_MIN_MS) refresh() }
    document.addEventListener('visibilitychange', onBack)
    window.addEventListener('focus', onBack)
    return () => { window.clearInterval(id); document.removeEventListener('visibilitychange', onBack); window.removeEventListener('focus', onBack) }
  }, [enabled, refresh])

  const reminders = enabled && state?.tid === tid ? state.data : null
  const value = useMemo(() => ({ reminders, refresh }), [reminders, refresh])
  return <PayablesCtx.Provider value={value}>{children}</PayablesCtx.Provider>
}

export const usePayablesReminders = () => useContext(PayablesCtx)
