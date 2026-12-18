// Lembretes do Contas a pagar dentro do app (v1: sem e-mail nem WhatsApp).
// Uma consulta leve e só de leitura (payables_reminders, por GET) alimenta o número no menu, o aviso no Início e um aviso por dia
// ao abrir o painel. Só roda para quem tem payables.view com o recurso financeiro liberado.
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { supabase } from './supabase'
import { useTenant } from './tenant'
import { notify } from './notify'
import { pendingTotal, reminderText, type Reminders } from './payables'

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
  const refresh = useCallback(() => setTick((n) => n + 1), [])

  useEffect(() => {
    if (!enabled) return
    let off = false
    void supabase.rpc('payables_reminders', { p_tenant: tid }, { get: true }).then(({ data, error }) => {
      if (off || error || !data) return
      const r = data as Reminders
      setState({ tid, data: r })
      // aviso do dia: uma vez por loja e por dia (no fuso da loja), só quando há algo para hoje ou atrasado
      if (pendingTotal(r) > 0) {
        try {
          const k = seenKey(tid, r.today)
          if (!localStorage.getItem(k)) {
            localStorage.setItem(k, '1')
            notify.warning(`Contas a pagar: ${reminderText(r)}.`, { description: 'Veja em Financeiro & Relatórios › Contas a pagar.' })
          }
        } catch { /* navegador sem armazenamento local: o número no menu e o aviso no Início continuam */ }
      }
    })
    return () => { off = true }
  }, [enabled, tid, pathname, tick])

  const reminders = enabled && state?.tid === tid ? state.data : null
  const value = useMemo(() => ({ reminders, refresh }), [reminders, refresh])
  return <PayablesCtx.Provider value={value}>{children}</PayablesCtx.Provider>
}

export const usePayablesReminders = () => useContext(PayablesCtx)
