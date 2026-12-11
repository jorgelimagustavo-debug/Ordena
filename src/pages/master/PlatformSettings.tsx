import { useState } from 'react'
import { supabase } from '@/lib/supabase'
import { useData } from '@/lib/useData'
import { dateTime } from '@/lib/format'
import { SlidersHorizontal } from 'lucide-react'
import { Button, Card, Empty, Field, Input, LoadError, PageHeader, PageSkeleton } from '@/components/ui'
import { useAction } from '@/components/gates'

interface Setting { key: string; value: unknown; description: string | null; updated_at: string }

export default function PlatformSettings() {
  const run = useAction()
  const s = useData<Setting[]>(() => supabase.from('platform_settings').select('*').order('key'), [])
  const [edit, setEdit] = useState<Record<string, string>>({})
  async function save(k: string) {
    let value: unknown
    try { value = JSON.parse(edit[k]) } catch { value = edit[k] }
    const r = await run(() => supabase.from('platform_settings').update({ value }).eq('key', k), 'Configuração salva')
    if (r !== undefined) { const n = { ...edit }; delete n[k]; setEdit(n); s.reload() }
  }
  const header = <PageHeader title="Configurações da plataforma" subtitle="Regras gerais usadas pelo motor (tolerância de inadimplência, limites anti-abuso, plano de cadastro). Credenciais de pagamento NÃO ficam aqui: elas são segredos das Edge Functions." />
  if (s.loading) return <PageSkeleton label="Carregando parâmetros…" rows={4} />
  if (s.error || !s.data) return <div className="space-y-4">{header}<LoadError title="Não foi possível carregar os parâmetros" message={s.error} onRetry={s.reload} /></div>
  if (!s.data.length) return <div className="space-y-4">{header}<Empty icon={SlidersHorizontal} title="Nenhum parâmetro cadastrado">Os parâmetros da plataforma são criados pelas migrações do banco.</Empty></div>
  return (
    <div className="space-y-4">
      {header}
      <Card>
        <div className="space-y-3">{s.data.map((x) => (
          <div key={x.key} className="flex flex-wrap items-end gap-3 border-b border-stone-100 pb-3">
            <div className="w-full sm:w-auto"><Field label={x.key} hint={`${x.description ?? ''} · alterado ${dateTime(x.updated_at)}`}>
              <Input className="w-full sm:w-64" value={edit[x.key] ?? JSON.stringify(x.value)} onChange={(e) => setEdit({ ...edit, [x.key]: e.target.value })} />
            </Field></div>
            {edit[x.key] !== undefined && <Button onClick={() => save(x.key)}>Salvar</Button>}
          </div>))}</div>
      </Card>
    </div>
  )
}
