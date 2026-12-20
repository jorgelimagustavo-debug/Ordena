// Impressão da comanda pelo navegador, num iframe oculto (sem janela pop-up: nada a ser bloqueado).
// O iframe é criado no próprio clique (gesto do usuário) e a caixa de impressão abre assim que o pedido é confirmado.
import { useCallback } from 'react'
import { supabase } from './supabase'
import { useData } from './useData'
import { addPrinted, DEFAULT_PRINT, type Paper, type PrintSettings } from './ticket'

const FRAME_ID = 'ordena-print-frame'

/** Cria (ou recria) o iframe oculto da impressão. Chamar dentro do clique. */
export function preparePrintFrame(): HTMLIFrameElement {
  document.getElementById(FRAME_ID)?.remove()
  const f = document.createElement('iframe')
  f.id = FRAME_ID
  f.title = 'Comanda para impressão'
  f.setAttribute('aria-hidden', 'true')
  f.tabIndex = -1
  f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;opacity:0;pointer-events:none'
  document.body.appendChild(f)
  return f
}

export interface PrintInfo { kind: 'order' | 'test' | 'shift' | 'run' | 'bill' | 'kitchen'; number?: number; paper: Paper; copies: number; reprint?: boolean }

/** Escreve o HTML no iframe e abre a caixa de impressão do navegador. */
export function printHtml(html: string, info: PrintInfo, frame: HTMLIFrameElement = preparePrintFrame()): boolean {
  const w = frame.contentWindow
  const doc = frame.contentDocument
  if (!w || !doc) return false
  doc.open(); doc.write(html); doc.close()
  // aviso para quem acompanha (testes automatizados, extensões): qual comanda foi enviada à impressão
  window.dispatchEvent(new CustomEvent('ordena:print', { detail: info }))
  try { w.focus(); w.print() } catch { return false }
  return true
}

/** Preferências de impressão da loja (RLS: membros leem; quem tem settings.edit grava). Sem registro = padrão. */
export function usePrintSettings(tenantId: string) {
  const q = useData<Partial<PrintSettings> | null>(() =>
    supabase.from('tenant_print_settings').select('auto_print_on_confirm, paper, copies').eq('tenant_id', tenantId).maybeSingle(), [tenantId])
  const settings: PrintSettings = { ...DEFAULT_PRINT, ...(q.data ?? {}) }
  const save = useCallback(async (s: PrintSettings) => {
    const r = await supabase.from('tenant_print_settings')
      .upsert({ tenant_id: tenantId, auto_print_on_confirm: s.auto_print_on_confirm, paper: s.paper, copies: s.copies }, { onConflict: 'tenant_id' })
      .select('auto_print_on_confirm, paper, copies').single()
    if (!r.error) q.setData(r.data as PrintSettings)
    return r
  }, [tenantId, q])
  return { settings, loading: q.loading, error: q.error, save, saved: !!q.data }
}

/** Nome do grupo de cada adicional (ex.: "Tamanho"), para a comanda. Falha silenciosa: sai a lista simples. */
export async function loadAddonGroups(tenantId: string, addonIds: string[]): Promise<Record<string, string>> {
  const ids = [...new Set(addonIds.filter(Boolean))]
  if (!ids.length) return {}
  const a = await supabase.from('product_addons').select('id, group_id').eq('tenant_id', tenantId).in('id', ids)
  if (a.error || !a.data?.length) return {}
  const g = await supabase.from('product_addon_groups').select('id, name').eq('tenant_id', tenantId).in('id', [...new Set(a.data.map((x) => x.group_id))])
  if (g.error) return {}
  const names = Object.fromEntries((g.data ?? []).map((x) => [x.id, x.name as string]))
  return Object.fromEntries(a.data.filter((x) => names[x.group_id]).map((x) => [x.id, names[x.group_id]]))
}

// Pedidos já impressos NESTE aparelho (só ids), para rotular "Reimprimir" e marcar a via como reimpressão.
const printedKey = (tenantId: string) => `ordena:printed:${tenantId}`
export function printedIds(tenantId: string): string[] {
  try { const v = JSON.parse(localStorage.getItem(printedKey(tenantId)) ?? '[]'); return Array.isArray(v) ? v : [] } catch { return [] }
}
export function markPrinted(tenantId: string, orderId: string): void {
  try { localStorage.setItem(printedKey(tenantId), JSON.stringify(addPrinted(printedIds(tenantId), orderId))) } catch { /* armazenamento indisponível */ }
}
