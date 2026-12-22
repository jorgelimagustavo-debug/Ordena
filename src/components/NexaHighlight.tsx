import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Bot, X } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useData } from '@/lib/useData'
import { highlightDismissKey, highlightView, type NexaHighlight } from '@/lib/nexa'

// Destaque Estratégico do ORDENA NEXA: só comunicação, controlada pela GESTÃO NEXA (nexa_highlight). Não abre
// contratação, não cobra e some para quem já tem o NEXA ou não pode vê-lo (Garçom, Cozinha, Entregador).
export function useNexaHighlight(tenantId: string, enabled = true) {
  const r = useData<NexaHighlight>(() => enabled ? supabase.rpc('nexa_highlight', { p_tenant: tenantId }) : Promise.resolve({ data: null, error: null }),
    [tenantId, enabled])
  return highlightView(r.data)
}

/** Card discreto no menu lateral (some no trilho do tablet, onde não há espaço para texto). */
export function NexaSidebarCard({ tenantId, base }: { tenantId: string; base: string }) {
  const v = useNexaHighlight(tenantId)
  if (!v?.sidebar) return null
  return (
    <Link to={`${base}/nexa`} aria-label={`ORDENA NEXA, atendente no WhatsApp: ${v.badge.toLowerCase()}`}
      className="mx-2 mb-2 block rounded-control border border-line bg-stone-50 p-2.5 text-xs text-stone-600 hover:border-stone-300 hover:bg-stone-100 md:max-lg:hidden">
      <span className="flex items-center gap-1.5 font-semibold text-ink"><Bot className="size-3.5" aria-hidden />ORDENA NEXA</span>
      <span className="mt-1 inline-block rounded-full bg-amber-100 px-1.5 py-px text-[10px] font-semibold tracking-wide text-amber-800">{v.badge}</span>
      <span className="mt-1 block">Atendente da sua loja no WhatsApp.</span>
    </Link>
  )
}

/** Banner no Início; pode ser dispensado (por loja e por selo). */
export function NexaDashboardBanner({ tenantId, base }: { tenantId: string; base: string }) {
  const v = useNexaHighlight(tenantId)
  const key = v ? highlightDismissKey(tenantId, v.stage) : ''
  const [hidden, setHidden] = useState<string | null>(null)
  if (!v?.dashboard || hidden === key || readDismissed(key)) return null
  return (
    <section aria-label="Novidade: ORDENA NEXA" className="relative flex flex-wrap items-center gap-3 rounded-card border border-line bg-white px-4 py-3 pr-12">
      <span aria-hidden className="hidden size-9 shrink-0 place-items-center rounded-full bg-stone-100 text-stone-600 sm:grid"><Bot className="size-5" /></span>
      <div className="min-w-0 flex-1 basis-64">
        <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-ink">
          ORDENA NEXA <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold tracking-wide text-amber-800">{v.badge}</span>
        </p>
        <p className="text-sm text-stone-600">Um atendente para o WhatsApp da sua loja: responde com o seu cardápio e horários e chama a equipe quando precisa. {v.note}</p>
      </div>
      <Link to={`${base}/nexa`} className="inline-flex min-h-10 items-center rounded-control border border-line-strong px-3 text-sm font-medium text-ink hover:bg-stone-50">{v.cta}</Link>
      <button type="button" aria-label="Dispensar aviso do NEXA" onClick={() => { writeDismissed(key); setHidden(key) }}
        className="absolute right-2 top-2 grid size-9 place-items-center rounded-control text-stone-500 hover:bg-stone-100"><X className="size-4" aria-hidden /></button>
    </section>
  )
}

function readDismissed(key: string) { try { return !!key && localStorage.getItem(key) === '1' } catch { return false } }
function writeDismissed(key: string) { try { localStorage.setItem(key, '1') } catch { /* modo privado: some só nesta visita */ } }
