import { useState } from 'react'
import { supabase } from '@/lib/supabase'
import { useData } from '@/lib/useData'
import { dateTime } from '@/lib/format'
import { ScrollText, Search } from 'lucide-react'
import { Button, Empty, Input, LoadError, Modal, PageHeader, SkeletonList, Table } from '@/components/ui'

interface Log { id: number; tenant_id: string | null; actor_user_id: string | null; action: string; entity: string; entity_id: string | null
  before: unknown; after: unknown; reason: string | null; created_at: string }

export default function Audit() {
  const [q, setQ] = useState('')
  const [page, setPage] = useState(0)
  const [open, setOpen] = useState<Log | null>(null)
  const logs = useData<Log[]>(() => {
    let s = supabase.from('audit_logs').select('*').order('created_at', { ascending: false }).range(page * 50, page * 50 + 49)
    if (q.trim()) s = s.or(`action.ilike.%${q.trim().replace(/[,()%]/g, '')}%,entity.ilike.%${q.trim().replace(/[,()%]/g, '')}%`)
    return s
  }, [q, page])
  return (
    <div className="space-y-4">
      <PageHeader title="Auditoria" subtitle="Registro imutável de alterações em planos, assinaturas, exceções, papéis e ações administrativas." />
      <div className="relative w-full sm:max-w-sm">
        <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-stone-400" />
        <Input type="search" aria-label="Filtrar por ação ou entidade" placeholder="Filtrar por ação ou entidade…" value={q} onChange={(e) => { setQ(e.target.value); setPage(0) }} className="pl-9" />
      </div>
      {logs.loading ? <SkeletonList rows={5} label="Carregando auditoria…" />
        : logs.error ? <LoadError title="Não foi possível carregar a auditoria" message={logs.error} onRetry={logs.reload} />
        : !logs.data?.length ? (
          <Empty icon={ScrollText} title={q.trim() ? 'Nenhum registro encontrado' : page > 0 ? 'Não há mais registros' : 'Nenhum registro ainda'}>
            {q.trim() ? `Nada corresponde a “${q.trim()}”.` : 'As alterações administrativas aparecem aqui assim que acontecem.'}
          </Empty>
        ) : (<>
          <ul className="space-y-2 md:hidden" aria-label="Registros de auditoria">
            {logs.data.map((l) => (
              <li key={l.id} className="rounded-card border border-line bg-white p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0"><p className="break-words font-semibold text-ink">{l.action}</p>
                    <p className="text-xs text-stone-500">{l.entity} · {dateTime(l.created_at)}{l.tenant_id && <> · <span className="font-mono">{l.tenant_id.slice(0, 8)}</span></>}</p></div>
                  <Button variant="ghost" className="shrink-0" onClick={() => setOpen(l)}>Detalhes</Button>
                </div>
                {l.reason && <p className="mt-1 text-sm text-stone-600">{l.reason}</p>}
              </li>))}
          </ul>
          <div className="hidden md:block">
            <Table head={['Quando', 'Ação', 'Entidade', 'Estabelecimento', 'Motivo', '']}>
              {logs.data.map((l) => (
                <tr key={l.id}><td className="whitespace-nowrap px-3 py-2 text-xs">{dateTime(l.created_at)}</td><td className="px-3 py-2">{l.action}</td><td className="px-3 py-2">{l.entity}</td>
                  <td className="px-3 py-2 font-mono text-xs">{l.tenant_id?.slice(0, 8) ?? '—'}</td><td className="px-3 py-2 text-xs">{l.reason}</td>
                  <td className="px-3 py-2"><Button variant="ghost" onClick={() => setOpen(l)}>Detalhes</Button></td></tr>))}
            </Table>
          </div>
        </>)}
      <nav aria-label="Páginas da auditoria" className="flex items-center gap-2"><Button variant="secondary" disabled={page === 0} onClick={() => setPage(page - 1)}>Anterior</Button>
        <span className="px-1 text-sm text-stone-500">Página {page + 1}</span>
        <Button variant="secondary" disabled={(logs.data?.length ?? 0) < 50} onClick={() => setPage(page + 1)}>Próxima</Button></nav>
      {open && <Modal open wide onClose={() => setOpen(null)} title={`${open.action} · ${open.entity}`}>
        <p className="text-xs text-stone-500">Ator: {open.actor_user_id ?? 'sistema'} · Registro: {open.entity_id}</p>
        {open.reason && <p className="text-sm"><span className="font-semibold text-ink">Motivo:</span> {open.reason}</p>}
        <div className="grid gap-3 md:grid-cols-2">
          {([['Antes', open.before], ['Depois', open.after]] as const).map(([label, v]) => (
            <section key={label} aria-label={label}><h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-stone-500">{label}</h3>
              <pre tabIndex={0} className="max-h-96 overflow-auto rounded-control border border-line bg-paper p-2 text-xs">{v == null ? '—' : JSON.stringify(v, null, 2)}</pre></section>))}
        </div>
      </Modal>}
    </div>
  )
}
