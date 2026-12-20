// Cozinha e impressão das comandas (fase 4): ticket de cozinha só com as rodadas novas (ou a rodada
// escolhida, como reimpressão), em bobina 80 mm ou 58 mm. O servidor (kitchen_print_rounds, 0046) decide
// o que é novo e registra quem imprimiu; a tela só monta o papel e abre a caixa de impressão.
import { useCallback, useState } from 'react'
import { Printer } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useTenant } from '@/lib/tenant'
import { useData } from '@/lib/useData'
import { loadAddonGroups, preparePrintFrame, printHtml, usePrintSettings } from '@/lib/printing'
import type { Paper } from '@/lib/ticket'
import { kitchenTicketHtml, pendingRounds, printedToast, type KitchenPrint, type RoundState } from '@/lib/kitchenTicket'
import { Button, Checkbox, useToast } from '@/components/ui'
import { PaperPicker } from './TableBill'

type ThermalPaper = Extract<Paper, '80mm' | '58mm'>

/** Situação de impressão e entrega de cada rodada da comanda. */
export function useRoundStates(sessionId: string, deps: unknown[]) {
  return useData<RoundState[]>(() => supabase.rpc('round_service_state', { p_session: sessionId }), [sessionId, ...deps])
}

/** Imprime para a cozinha: sem `orders`, só as rodadas novas; com `orders`, as escolhidas (reimpressão se já impressas). */
export function useKitchenPrinter() {
  const t = useTenant()
  const toast = useToast()
  const print = usePrintSettings(t.tenant.tenant_id)
  const storePaper: ThermalPaper = print.settings.paper === '58mm' ? '58mm' : '80mm'
  const [paper, setPaper] = useState<ThermalPaper | null>(null)
  const current = paper ?? storePaper
  const copies = print.settings.copies
  const send = useCallback(async (sessionId: string, orders?: string[], frame?: HTMLIFrameElement): Promise<number> => {
    const f = frame ?? preparePrintFrame() // no clique, antes de ir ao servidor
    const r = await supabase.rpc('kitchen_print_rounds', { p_session: sessionId, ...(orders ? { p_orders: orders } : {}) })
    if (r.error || !r.data) { toast(r.error?.message ?? 'Não foi possível preparar a impressão da cozinha.', 'error'); f.remove(); return -1 }
    const data = r.data as KitchenPrint
    if (!data.rounds.length) { toast('Nada novo para a cozinha: todas as rodadas já foram impressas.'); f.remove(); return 0 }
    const ids = data.rounds.flatMap((x) => x.items.flatMap((i) => (i.addons ?? []).map((a) => a.id ?? ''))).filter(Boolean)
    const groups = await loadAddonGroups(t.tenant.tenant_id, ids)
    const html = kitchenTicketHtml(data, { storeName: t.tenant.name, paper: current, copies, addonGroups: groups })
    if (printHtml(html, { kind: 'kitchen', paper: current, copies, reprint: data.rounds.some((x) => x.reprint) }, f)) toast(printedToast(data))
    else toast('A impressão não abriu. Use "Reimprimir" na rodada.', 'error')
    return data.rounds.length
  }, [t.tenant.tenant_id, t.tenant.name, current, copies, toast])
  return { paper: current, setPaper, send }
}

// Preferência DESTE aparelho: imprimir para a cozinha ao enviar a rodada. Desligada por padrão.
const autoKey = (tenantId: string) => `ordena:kitchen-auto-print:${tenantId}`
export function useAutoKitchenPrint(): [boolean, (v: boolean) => void] {
  const t = useTenant()
  const key = autoKey(t.tenant.tenant_id)
  const [on, setOn] = useState(() => { try { return localStorage.getItem(key) === '1' } catch { return false } })
  const set = (v: boolean) => { setOn(v); try { localStorage.setItem(key, v ? '1' : '0') } catch { /* armazenamento indisponível */ } }
  return [on, set]
}

export function AutoKitchenPrint({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return <Checkbox label="Imprimir para a cozinha ao enviar (neste aparelho)" checked={checked} onChange={onChange} />
}

/** Aviso com as rodadas ainda não impressas e o botão que imprime só elas. */
export function KitchenPrintBar({ sessionId, states, onPrinted }: { sessionId: string; states: RoundState[] | null; onPrinted: () => void }) {
  const printer = useKitchenPrinter()
  const [busy, setBusy] = useState(false)
  const pending = pendingRounds(states)
  if (!pending.length) return null
  const n = pending.length
  const which = n === 1 ? `Rodada ${pending[0].round}` : `Rodadas ${pending.slice(0, -1).map((p) => p.round).join(', ')} e ${pending[n - 1].round}`
  async function go() {
    const frame = preparePrintFrame()
    setBusy(true)
    await printer.send(sessionId, undefined, frame)
    setBusy(false); onPrinted()
  }
  return (
    <section aria-label="Impressão para a cozinha" className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-warning-300 bg-warning-50 p-3">
      <p className="text-sm text-warning-900"><span className="font-semibold">{n === 1 ? '1 rodada nova' : `${n} rodadas novas`} sem impressão</span>
        <span className="block">{which}: só estes itens vão para o papel.</span></p>
      <div className="flex flex-wrap items-center gap-2">
        <PaperPicker value={printer.paper} onChange={printer.setPaper} />
        <Button className="min-h-11" loading={busy} onClick={go}><Printer className="size-4" aria-hidden />Imprimir itens novos</Button>
      </div>
    </section>
  )
}
