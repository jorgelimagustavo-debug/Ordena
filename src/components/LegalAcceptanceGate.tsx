// Aceite de nova versão dos documentos legais, depois do login.
// Só aparece quando o proprietário publicar uma versão que exige aceite (pending_legal_documents não vazio).
// Se a função ainda não existir no banco ou falhar, o painel segue normalmente: o aceite nunca bloqueia por erro técnico.
import { useEffect, useState, type ReactNode } from 'react'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/lib/auth'
import { Button, Checkbox, Modal } from '@/components/ui'
import { legalByKind } from '@/lib/legal/catalog'

export interface PendingLegalDoc { id: string; kind: string; version: string; title: string; summary_of_changes: string | null; effective_at: string }

export function LegalAcceptanceGate({ children }: { children: ReactNode }) {
  const { session } = useAuth()
  const uid = session?.user?.id
  const [pending, setPending] = useState<PendingLegalDoc[]>([])
  const [agree, setAgree] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    if (!uid) return
    let alive = true
    supabase.rpc('pending_legal_documents').then(({ data, error }) => {
      if (alive && !error && Array.isArray(data)) setPending(data as PendingLegalDoc[])
    }, () => { /* sem bloqueio */ })
    return () => { alive = false }
  }, [uid])
  const accept = async () => {
    setBusy(true); setErr(null)
    const { error } = await supabase.rpc('accept_legal_documents', { p_document_ids: pending.map((d) => d.id), p_context: 'update' })
    setBusy(false)
    if (error) { setErr('Não foi possível registrar agora. Tente de novo.'); return }
    setPending([])
  }
  const later = () => setPending([]) // volta a aparecer no próximo acesso
  return (
    <>
      {children}
      <Modal open={pending.length > 0} onClose={later} title="Atualizamos nossos documentos"
        footer={<><Button variant="ghost" onClick={later}>Ler depois</Button>
          <Button onClick={accept} disabled={!agree} loading={busy}>Aceitar e continuar</Button></>}>
        <div className="space-y-3 text-sm text-stone-700">
          <p>Para continuar usando o ORDENA, leia e aceite as novas versões:</p>
          <ul className="space-y-2">
            {pending.map((d) => {
              const e = legalByKind(d.kind)
              return (
                <li key={d.id} className="rounded-md border border-line p-3">
                  <a href={e ? `/legal/${e.slug}` : '/legal'} target="_blank" rel="noopener" className="font-medium text-ink underline">{d.title}</a>
                  <span className="text-stone-500"> · versão {d.version} · vale a partir de {new Date(d.effective_at).toLocaleDateString('pt-BR')}</span>
                  {d.summary_of_changes && <p className="mt-1 text-stone-600">O que mudou: {d.summary_of_changes}</p>}
                </li>
              )
            })}
          </ul>
          <Checkbox label="Li e aceito os documentos acima." checked={agree} onChange={setAgree} />
          {err && <p role="alert" className="text-red-700">{err}</p>}
          <p className="text-xs text-stone-500">Registramos a versão aceita, a data e a sua conta. Se não concordar, você pode encerrar a conta pelo suporte, sem perder seus direitos.</p>
        </div>
      </Modal>
    </>
  )
}
