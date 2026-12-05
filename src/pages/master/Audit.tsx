import { useState } from 'react'
import { supabase } from '@/lib/supabase'
import { useData } from '@/lib/useData'
import { dateTime } from '@/lib/format'
import { Button, Input, Modal, PageHeader, Spinner, Table } from '@/components/ui'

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
      <Input placeholder="Filtrar por ação ou entidade…" value={q} onChange={(e) => { setQ(e.target.value); setPage(0) }} className="max-w-sm" />
      {logs.loading ? <Spinner /> : (
        <Table head={['Quando', 'Ação', 'Entidade', 'Estabelecimento', 'Motivo', '']}>
          {logs.data?.map((l) => (
            <tr key={l.id}><td className="px-3 py-2 text-xs">{dateTime(l.created_at)}</td><td className="px-3 py-2">{l.action}</td><td className="px-3 py-2">{l.entity}</td>
              <td className="px-3 py-2 font-mono text-xs">{l.tenant_id?.slice(0, 8) ?? '—'}</td><td className="px-3 py-2 text-xs">{l.reason}</td>
              <td className="px-3 py-2"><Button variant="ghost" onClick={() => setOpen(l)}>Detalhes</Button></td></tr>))}
        </Table>
      )}
      <div className="flex gap-2"><Button variant="secondary" disabled={page === 0} onClick={() => setPage(page - 1)}>Anterior</Button>
        <Button variant="secondary" disabled={(logs.data?.length ?? 0) < 50} onClick={() => setPage(page + 1)}>Próxima</Button></div>
      {open && <Modal open wide onClose={() => setOpen(null)} title={`${open.action} · ${open.entity}`}>
        <p className="text-xs text-stone-500">Ator: {open.actor_user_id ?? 'sistema'} · Registro: {open.entity_id}</p>
        <div className="grid gap-3 md:grid-cols-2">
          <pre className="max-h-96 overflow-auto rounded bg-stone-100 p-2 text-xs">{JSON.stringify(open.before, null, 2)}</pre>
          <pre className="max-h-96 overflow-auto rounded bg-stone-100 p-2 text-xs">{JSON.stringify(open.after, null, 2)}</pre>
        </div>
      </Modal>}
    </div>
  )
}
