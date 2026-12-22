import { useEffect, useRef, useState } from 'react'
import { Bot, FileImage, Headphones, MessageSquare, Send, UserRound } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useData } from '@/lib/useData'
import { dateTime, money } from '@/lib/format'
import {
  CONVERSATION_STATUS, handoffKindLabel, inboxFilterCounts, messageSenderLabel, nexaWindowText,
  type NexaChannelOptions, type NexaInbox as Inbox, type NexaInboxFilter, type NexaThread, type NexaThreadMessage,
} from '@/lib/nexa'
import { Alert, Badge, Button, Card, Empty, LoadError, SegmentedControl, SkeletonList, Switch, Textarea, confirmAction, useToast } from '@/components/ui'
import { useAction } from '@/components/gates'

// Central de atendimento do NEXA: só lê e age pelas funções do banco (nexa_inbox, nexa_conversation_thread,
// nexa_conversation_set_mode, nexa_send_human_message). Atualiza sozinha a cada poucos segundos com a aba visível.
function usePolling(reload: () => unknown, ms: number) {
  const ref = useRef(reload)
  useEffect(() => { ref.current = reload })
  useEffect(() => {
    const id = setInterval(() => { if (document.visibilityState === 'visible') ref.current() }, ms)
    return () => clearInterval(id)
  }, [ms])
}

const FILTERS: { value: NexaInboxFilter; label: string }[] = [
  { value: 'all', label: 'Abertas' }, { value: 'handoffs', label: 'Precisam da equipe' }, { value: 'human', label: 'Com a equipe' },
  { value: 'ai', label: 'IA ativa' }, { value: 'closed', label: 'Encerradas' },
]

export function NexaInbox({ tenantId }: { tenantId: string }) {
  const [filter, setFilter] = useState<NexaInboxFilter>('all')
  const [selected, setSelected] = useState<string | null>(null)
  const inbox = useData<Inbox>(() => supabase.rpc('nexa_inbox', { p_tenant: tenantId, p_filter: filter }), [tenantId, filter])
  usePolling(inbox.reload, 10_000)

  if (inbox.error && !inbox.data) return <Card title="Central de atendimento"><LoadError message={inbox.error} onRetry={inbox.reload} /></Card>
  const d = inbox.data
  const counts = d ? inboxFilterCounts(d.counts) : null

  return (
    <Card title="Central de atendimento" actions={d && d.counts.handoffs > 0 ? <Badge tone="amber">{d.counts.handoffs} aguardando a equipe</Badge> : undefined}>
      {d && d.handoffs.length > 0 && (
        <section aria-label="Fila de atendimento humano" className="mb-4">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-stone-500">Fila de atendimento humano</h3>
          <ul className="mt-2 grid gap-2 sm:grid-cols-2">
            {d.handoffs.map((h) => (
              <li key={h.id}>
                <button type="button" onClick={() => setSelected(h.conversation_id)}
                  className="w-full rounded-control border border-line bg-white p-3 text-left text-sm hover:bg-stone-50">
                  <span className="flex items-center justify-between gap-2">
                    <span className="font-medium">{h.customer_name || h.customer_wa_id}</span>
                    <Badge tone={h.kind === 'payment_proof' ? 'red' : 'amber'}>{handoffKindLabel(h.kind)}</Badge>
                  </span>
                  <span className="mt-1 block text-stone-600">{h.reason}</span>
                  <span className="mt-1 block text-xs text-stone-500">{dateTime(h.created_at)}{h.status === 'assigned' ? (h.assigned_to_me ? ' · com você' : ' · em atendimento') : ''}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <SegmentedControl label="Filtrar conversas" value={filter} onChange={(v) => setFilter(v)} className="flex-wrap"
        options={FILTERS.map((f) => ({ value: f.value, label: <>{f.label}{counts ? <span className="ml-1 tabular opacity-70">{counts[f.value]}</span> : null}</> }))} />

      <div className="mt-3 grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <div className="min-w-0">
          {!d ? <SkeletonList rows={4} label="Carregando conversas…" /> : d.conversations.length === 0 ? (
            <Empty title="Nenhuma conversa aqui" icon={MessageSquare}>As conversas aparecem quando os clientes escrevem para o WhatsApp da loja.</Empty>
          ) : (
            <ul className="divide-y divide-line rounded-control border border-line bg-white" aria-label="Conversas">
              {d.conversations.map((c) => {
                const st = CONVERSATION_STATUS[c.status]
                return (
                  <li key={c.id}>
                    <button type="button" aria-current={selected === c.id ? 'true' : undefined} onClick={() => setSelected(c.id)}
                      className={`w-full p-3 text-left text-sm ${selected === c.id ? 'bg-stone-100' : 'hover:bg-stone-50'}`}>
                      <span className="flex items-center justify-between gap-2">
                        <span className="truncate font-medium">{c.customer_name || c.customer_wa_id}</span>
                        <Badge tone={st.tone}>{st.label}</Badge>
                      </span>
                      {c.last_message && <span className="mt-1 block truncate text-stone-600">{c.last_message.direction === 'out' ? '↪ ' : ''}{c.last_message.preview}</span>}
                      <span className="mt-1 flex flex-wrap gap-2 text-xs text-stone-500">
                        <span>{dateTime(c.last_message_at)}</span>
                        {c.handoff && <span className="text-warning-800">{handoffKindLabel(c.handoff.kind)}</span>}
                        {c.draft && <span>Resumo aguardando SIM: {money(c.draft.total)}</span>}
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
        <div className="min-w-0">
          {selected ? <Thread key={selected} id={selected} onChanged={inbox.reload} /> : (
            <Empty title="Selecione uma conversa" icon={MessageSquare}>Veja o histórico, assuma o atendimento ou devolva para a IA.</Empty>
          )}
        </div>
      </div>
    </Card>
  )
}

function Thread({ id, onChanged }: { id: string; onChanged: () => void }) {
  const run = useAction()
  const toast = useToast()
  const th = useData<NexaThread>(() => supabase.rpc('nexa_conversation_thread', { p_conversation: id }), [id])
  usePolling(th.reload, 8_000)
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const endRef = useRef<HTMLDivElement>(null)
  const count = th.data?.messages.length ?? 0
  useEffect(() => { endRef.current?.scrollIntoView({ block: 'nearest' }) }, [count])

  if (th.error && !th.data) return <LoadError message={th.error} onRetry={th.reload} />
  if (!th.data) return <SkeletonList rows={5} label="Carregando conversa…" />
  const { conversation: c, messages, handoff, drafts } = th.data
  const refresh = () => { th.reload(); onChanged() }

  async function setMode(mode: 'human' | 'ai' | 'close') {
    if (mode === 'close' && !(await confirmAction({ title: 'Encerrar conversa?', message: 'Se o cliente escrever de novo, a conversa reabre com a IA.', confirmLabel: 'Encerrar' }))) return
    const ok = await run(() => supabase.rpc('nexa_conversation_set_mode', { p_conversation: id, p_mode: mode }),
      mode === 'human' ? 'Você assumiu a conversa. A IA fica pausada.' : mode === 'ai' ? 'Conversa devolvida para a IA.' : 'Conversa encerrada.')
    if (ok) refresh()
  }
  async function send() {
    const body = text.trim()
    if (!body || sending) return
    setSending(true)
    try {
      const r = await run<{ message_id: string }>(() => supabase.rpc('nexa_send_human_message', { p_conversation: id, p_text: body }))
      if (!r) return
      setText('')
      // Envio imediato; se a função estiver indisponível, a mensagem continua na fila e sai pela rotina
      const { error } = await supabase.functions.invoke('nexa-whatsapp-send', { body: { message_id: r.message_id } })
      if (error) toast('Mensagem na fila: será enviada assim que o WhatsApp responder.', 'warning')
      refresh()
    } finally { setSending(false) }
  }

  const st = CONVERSATION_STATUS[c.status]
  const openDraft = drafts.find((d) => d.status === 'awaiting_confirmation')
  return (
    <div className="flex flex-col rounded-control border border-line bg-white">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line p-3">
        <div className="min-w-0">
          <p className="truncate font-medium">{c.customer_name || 'Cliente'}</p>
          <p className="tabular text-xs text-stone-500">{c.customer_wa_id}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={st.tone}>{c.ai_paused && c.status === 'human_active' ? (c.locked_by_me ? 'Com você' : 'Com a equipe') : st.label}</Badge>
          {c.status !== 'human_active' && <Button variant="secondary" onClick={() => setMode('human')}>Assumir</Button>}
          {c.status !== 'ai_active' && <Button variant="secondary" onClick={() => setMode('ai')}>Devolver para a IA</Button>}
          {c.status !== 'closed' && <Button variant="ghost" onClick={() => setMode('close')}>Encerrar</Button>}
        </div>
      </div>

      {handoff && (
        <Alert className="m-3" tone={handoff.kind === 'payment_proof' ? 'warning' : 'info'} title={handoffKindLabel(handoff.kind)}>
          {handoff.reason}. {handoff.kind === 'payment_proof' ? 'Confira o comprovante no app do banco antes de confirmar qualquer coisa ao cliente: a IA nunca aprova pagamento.' : 'A IA fica pausada até alguém da equipe atender ou devolver a conversa.'}
        </Alert>
      )}
      {openDraft && (
        <div className="mx-3 mt-3 rounded-control border border-line bg-stone-50 p-3 text-xs">
          <p className="font-medium text-stone-700">Resumo aguardando o SIM do cliente (válido até {dateTime(openDraft.expires_at)})</p>
          <pre className="mt-1 whitespace-pre-wrap font-sans text-stone-600">{openDraft.summary}</pre>
        </div>
      )}

      <ol className="max-h-[28rem] space-y-2 overflow-y-auto p-3" aria-label="Mensagens">
        {messages.map((m) => <Bubble key={m.id} m={m} customerName={c.customer_name} />)}
        <div ref={endRef} />
      </ol>

      <div className="border-t border-line p-3">
        <p className="mb-2 text-xs text-stone-500">{nexaWindowText(c.window_open)}{c.window_open && c.status !== 'human_active' ? ' Ao responder, você assume a conversa e a IA pausa.' : ''}</p>
        <div className="flex items-end gap-2">
          <div className="min-w-0 flex-1">
            <Textarea aria-label="Mensagem para o cliente" value={text} maxLength={4096} disabled={!c.window_open} rows={2}
              onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) send() }} />
          </div>
          <Button onClick={send} loading={sending} disabled={!c.window_open || !text.trim()}><Send className="size-4" aria-hidden /> Enviar</Button>
        </div>
      </div>
    </div>
  )
}

const STATUS_LABEL: Record<string, string> = { queued: 'na fila', sent: 'enviada', delivered: 'entregue', read: 'lida', failed: 'falhou' }

function Bubble({ m, customerName }: { m: NexaThreadMessage; customerName: string | null }) {
  const mine = m.direction === 'out'
  const Icon = m.direction === 'in' ? UserRound : m.sender_type === 'ai' ? Bot : m.sender_type === 'human' ? UserRound : MessageSquare
  return (
    <li className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
      <div className={`max-w-[85%] rounded-card px-3 py-2 text-sm ${mine ? (m.sender_type === 'human' ? 'bg-amber-50' : 'bg-stone-100') : 'border border-line bg-white'}`}>
        <p className="mb-0.5 flex items-center gap-1 text-xs font-medium text-stone-500"><Icon className="size-3" aria-hidden />{messageSenderLabel(m, customerName)}</p>
        {m.type === 'text' && <p className="whitespace-pre-wrap break-words">{m.body}</p>}
        {(m.type === 'image' || m.type === 'audio') && (
          <>
            {m.body && <p className="whitespace-pre-wrap break-words">{m.body}</p>}
            {m.has_media && m.direction === 'in' ? <MediaView id={m.id} type={m.type} /> : m.type === 'image' && mine ? <p className="text-xs text-stone-500">📷 Foto do cardápio</p> : null}
          </>
        )}
        {m.type === 'unsupported' && <p className="text-stone-500">Mensagem não suportada</p>}
        <p className="mt-1 text-right text-[11px] text-stone-400">{dateTime(m.created_at)}{mine && STATUS_LABEL[m.status] ? ` · ${STATUS_LABEL[m.status]}` : ''}</p>
        {m.status === 'failed' && m.error && <p className="text-xs text-danger-700">{m.error}</p>}
      </div>
    </li>
  )
}

/** Mídia recebida, buscada sob demanda pela Edge Function (o token do WhatsApp nunca vem para o navegador). */
function MediaView({ id, type }: { id: string; type: 'image' | 'audio' }) {
  const [url, setUrl] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => () => { if (url) URL.revokeObjectURL(url) }, [url])
  async function load() {
    setBusy(true); setErr(null)
    try {
      const { data, error } = await supabase.functions.invoke('nexa-media', { body: { message_id: id } })
      if (error || !(data instanceof Blob)) { setErr('Não foi possível abrir a mídia agora.'); return }
      setUrl(URL.createObjectURL(data))
    } finally { setBusy(false) }
  }
  if (url) return type === 'image'
    ? <img src={url} alt="Foto enviada pelo cliente" className="mt-1 max-h-72 rounded-control" />
    // eslint-disable-next-line jsx-a11y/media-has-caption -- áudio gravado pelo cliente no WhatsApp: não existe legenda para anexar
    : <audio controls src={url} aria-label="Áudio enviado pelo cliente" className="mt-1 w-full" />
  return (
    <div className="mt-1">
      <Button variant="secondary" onClick={load} loading={busy}>{type === 'image' ? <FileImage className="size-4" aria-hidden /> : <Headphones className="size-4" aria-hidden />} {type === 'image' ? 'Ver foto' : 'Ouvir áudio'}</Button>
      {err && <p className="mt-1 text-xs text-danger-700">{err}</p>}
    </div>
  )
}

/** Opções do canal: pedidos pelo WhatsApp (com confirmação do cliente), fotos do catálogo e flag de resposta em áudio. */
export function ChannelOptionsCard({ tenantId }: { tenantId: string }) {
  const run = useAction()
  const opt = useData<NexaChannelOptions>(() => supabase.rpc('nexa_channel_options', { p_tenant: tenantId }), [tenantId])
  if (opt.error && !opt.data) return <Card title="Opções do atendimento"><LoadError message={opt.error} onRetry={opt.reload} /></Card>
  if (!opt.data) return null
  const o = opt.data
  async function save(key: keyof Omit<NexaChannelOptions, 'can_manage'>, value: boolean) {
    if (key === 'order_taking_enabled' && value && !(await confirmAction({ title: 'Receber pedidos pelo WhatsApp?',
      message: 'O atendente monta o pedido e envia um resumo com os valores do seu cardápio. O pedido só entra na fila quando o cliente responde SIM.', confirmLabel: 'Ativar' }))) return
    if (await run(() => supabase.rpc('nexa_save_channel_options', { p_tenant: tenantId, p_options: { [key]: value } }), 'Opção salva')) opt.reload()
  }
  return (
    <Card title="Opções do atendimento">
      <div className="space-y-3">
        <Switch label="Receber pedidos pelo WhatsApp" checked={o.order_taking_enabled} disabled={!o.can_manage} onChange={(v) => save('order_taking_enabled', v)}
          description="Resumo com valores do cardápio; o pedido só é criado quando o cliente responde SIM." />
        <Switch label="Enviar fotos do cardápio" checked={o.catalog_images_enabled} disabled={!o.can_manage} onChange={(v) => save('catalog_images_enabled', v)}
          description="Só fotos de produtos cadastrados, no máximo 3 por resposta." />
        <Switch label="Marcar respostas para áudio" checked={o.audio_reply_enabled} disabled={!o.can_manage} onChange={(v) => save('audio_reply_enabled', v)}
          description="Por enquanto as respostas continuam em texto; a voz chega numa próxima etapa." />
      </div>
      {!o.can_manage && <p className="mt-3 text-xs text-stone-500">Somente quem configura o NEXA altera estas opções.</p>}
    </Card>
  )
}
