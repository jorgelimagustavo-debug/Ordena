// Pontos no perfil do cliente (CONNECT CRM): saldo, extrato, resgate (cupom PTS- ou brinde), desfazer resgate e ajuste.
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Copy, Gift, SlidersHorizontal, Undo2 } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useTenant } from '@/lib/tenant'
import { useData } from '@/lib/useData'
import { useAction } from '@/components/gates'
import { Badge, Button, Card, confirmAction, Field, Input, LoadError, Modal, Spinner, useToast } from '@/components/ui'
import { dateTime } from '@/lib/format'
import type { CrmCustomer } from '@/lib/crm'
import { couponMessage, ENTRY_LABEL, fmtPoints, redemptionState, rewardBenefit, type CustomerLoyalty, type RedeemResult, type Reward } from '@/lib/loyalty'
import { ContactButton } from './parts'
import { useCrm } from './context'

const STATE: Record<ReturnType<typeof redemptionState>, { label: string; tone: string }> = {
  available: { label: 'cupom disponível', tone: 'blue' }, used: { label: 'cupom usado', tone: 'green' }, expired: { label: 'cupom expirado', tone: 'red' },
  inactive: { label: 'cupom desativado', tone: 'stone' }, refunded: { label: 'desfeito', tone: 'stone' }, gift: { label: 'brinde', tone: 'orange' },
  removed: { label: 'cupom removido', tone: 'stone' },
}

export function LoyaltyProfileCard({ c, onChanged }: { c: CrmCustomer; onChanged?: () => void }) {
  const t = useTenant()
  const run = useAction()
  const q = useData<CustomerLoyalty>(() => supabase.rpc('loyalty_customer', { p_customer: c.id }), [c.id])
  const [redeeming, setRedeeming] = useState(false)
  const [adjusting, setAdjusting] = useState(false)
  const [result, setResult] = useState<RedeemResult | null>(null)
  if (!t.can('loyalty.view')) return null
  const base = `/app/${t.tenant.slug}/crm/pontos`
  const refresh = () => { void q.reload(); onChanged?.() }
  const d = q.data
  const now = d ? new Date(d.now) : null
  const undo = async (id: string, label: string) => {
    if (!await confirmAction({ title: 'Desfazer este resgate?', message: `${label}\n\nOs pontos voltam para o cliente. Se houver cupom ainda não usado, ele é desativado.`, confirmLabel: 'Desfazer resgate' })) return
    if (await run(() => supabase.rpc('loyalty_cancel_redemption', { p_entry: id }), 'Resgate desfeito; pontos devolvidos') !== undefined) refresh()
  }
  return (
    <Card title={<span className="inline-flex items-center gap-2"><Gift className="size-4 text-brand-600" aria-hidden />Programa de pontos</span>}
      actions={d && <div className="flex flex-wrap gap-2">
        {t.can('loyalty.redeem') && d.enabled && <Button variant="secondary" onClick={() => setRedeeming(true)} data-testid="loyalty-redeem-open">Resgatar prêmio</Button>}
        {t.can('loyalty.adjust') && d.enabled && <Button variant="ghost" onClick={() => setAdjusting(true)}><SlidersHorizontal className="size-4" aria-hidden />Ajustar</Button>}
      </div>}>
      {q.error && !d ? <LoadError message={q.error} onRetry={q.reload} /> : !d ? <Spinner label="Carregando pontos…" /> : (
        <div className="space-y-3" data-testid="loyalty-profile">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="tabular text-3xl font-semibold text-ink" data-testid="loyalty-balance">{fmtPoints(d.balance)}</span>
            {!d.enabled && <Badge>programa desligado</Badge>}
          </div>
          {!d.enabled && <p className="text-sm text-stone-600">O programa está desligado: pedidos entregues não rendem pontos e não há resgate.
            {t.can('loyalty.manage') && <> <Link className="underline" to={base}>Ligar programa</Link></>}</p>}
          {!d.entries.length ? <p className="text-sm text-stone-500">Nenhum lançamento ainda. Os pontos entram quando um pedido do cliente é entregue.</p> : (
            <ul className="divide-y divide-stone-100 text-sm" data-testid="loyalty-entries">
              {d.entries.map((e) => {
                const st = e.kind === 'redeem' ? redemptionState(e, now!) : null
                const canUndo = e.kind === 'redeem' && t.can('loyalty.redeem') && (st === 'available' || st === 'gift' || st === 'expired' || st === 'inactive')
                return (
                  <li key={e.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2">
                    <div className="min-w-0">
                      <p className="flex flex-wrap items-center gap-2"><Badge tone={ENTRY_LABEL[e.kind].tone}>{ENTRY_LABEL[e.kind].label}</Badge>
                        <span className="text-stone-700">{e.kind === 'earn' || e.kind === 'reverse' ? (e.order_number ? `Pedido #${e.order_number}` : 'Pedido removido')
                          : e.kind === 'adjust' ? e.note : e.reward_name ?? 'Prêmio'}</span>
                        {e.coupon_code && <span className="font-mono text-xs font-semibold">{e.coupon_code}</span>}
                        {st && <Badge tone={STATE[st].tone}>{STATE[st].label}</Badge>}</p>
                      <p className="text-xs text-stone-500">{dateTime(e.created_at)}</p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className={`tabular font-semibold ${e.points > 0 ? 'text-success-700' : 'text-stone-700'}`}>{fmtPoints(e.points, true)}</span>
                      {canUndo && <Button variant="ghost" className="px-2" aria-label={`Desfazer resgate ${e.reward_name ?? ''}`} title="Desfazer resgate"
                        onClick={() => void undo(e.id, `${e.reward_name ?? 'Prêmio'} · ${fmtPoints(-e.points)}`)}><Undo2 className="size-4" aria-hidden /></Button>}
                    </div>
                  </li>)
              })}
            </ul>
          )}
        </div>
      )}
      {redeeming && d && <RedeemModal c={c} balance={d.balance} rewards={d.rewards} onClose={() => setRedeeming(false)}
        onDone={(r) => { setRedeeming(false); setResult(r); refresh() }} />}
      {adjusting && d && <AdjustModal c={c} balance={d.balance} onClose={() => setAdjusting(false)} onDone={() => { setAdjusting(false); refresh() }} />}
      {result && <ResultModal c={c} r={result} onClose={() => setResult(null)} onLogged={refresh} />}
    </Card>
  )
}

function RedeemModal({ c, balance, rewards, onClose, onDone }: { c: CrmCustomer; balance: number; rewards: Reward[]; onClose: () => void; onDone: (r: RedeemResult) => void }) {
  const run = useAction()
  const [busy, setBusy] = useState<string | null>(null)
  const redeem = async (r: Reward) => {
    if (!await confirmAction({ title: `Trocar ${fmtPoints(r.cost_points)} por "${r.name}"?`,
      message: `${c.name} fica com ${fmtPoints(balance - r.cost_points)}.\n${r.kind === 'gift' ? 'Entregue o brinde no balcão.' : 'Será gerado um cupom de uso único para o próximo pedido.'}`, confirmLabel: 'Confirmar resgate' })) return
    setBusy(r.id)
    const res = await run(() => supabase.rpc('loyalty_redeem', { p_customer: c.id, p_reward: r.id }))
    setBusy(null)
    if (res) onDone(res as RedeemResult)
  }
  return (
    <Modal open onClose={onClose} title="Resgatar prêmio">
      <p className="mb-3 text-sm text-stone-600">Saldo de {c.name}: <span className="font-semibold text-ink">{fmtPoints(balance)}</span></p>
      {!rewards.length ? <p className="text-sm text-stone-500">Nenhum prêmio ativo. Cadastre prêmios no programa de pontos.</p> : (
        <ul className="divide-y divide-stone-100" data-testid="loyalty-redeem-list">
          {rewards.map((r) => {
            const short = balance < r.cost_points
            return (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 py-2.5">
                <div className="min-w-0"><p className="font-medium text-ink">{r.name}</p><p className="text-sm text-stone-600">{rewardBenefit(r)}</p></div>
                <div className="flex shrink-0 items-center gap-2">
                  <span className="tabular text-sm font-semibold">{fmtPoints(r.cost_points)}</span>
                  <Button variant={short ? 'secondary' : 'primary'} disabled={short || !!busy} loading={busy === r.id} onClick={() => void redeem(r)}
                    title={short ? `Faltam ${fmtPoints(r.cost_points - balance)}` : undefined}>{short ? 'Saldo insuficiente' : 'Resgatar'}</Button>
                </div>
              </li>)
          })}
        </ul>
      )}
    </Modal>
  )
}

function ResultModal({ c, r, onClose, onLogged }: { c: CrmCustomer; r: RedeemResult; onClose: () => void; onLogged: () => void }) {
  const crm = useCrm()
  const toast = useToast()
  const copy = async () => {
    try { await navigator.clipboard.writeText(r.coupon_code ?? ''); toast('Código copiado') } catch { toast('Não foi possível copiar; selecione o código', 'error') }
  }
  return (
    <Modal open onClose={onClose} title="Resgate concluído" footer={<Button onClick={onClose}>Fechar</Button>}>
      <div className="space-y-3" data-testid="loyalty-redeem-result">
        <p className="text-sm text-stone-700">{r.reward_name} · {fmtPoints(r.cost_points)} descontados. Saldo atual: <span className="font-semibold">{fmtPoints(r.balance)}</span>.</p>
        {r.coupon_code ? <>
          <div className="flex flex-wrap items-center gap-3 rounded-card border border-dashed border-brand-300 bg-brand-50 px-4 py-3">
            <span className="font-mono text-xl font-semibold tracking-wide text-ink" data-testid="loyalty-coupon-code">{r.coupon_code}</span>
            <Button variant="secondary" className="px-3 py-1.5" onClick={() => void copy()}><Copy className="size-4" aria-hidden />Copiar</Button>
          </div>
          <p className="text-sm text-stone-600">Cupom de uso único{r.expires_at ? `, válido até ${new Date(r.expires_at).toLocaleDateString('pt-BR')}` : ''}. O cliente digita o código no checkout do próximo pedido.</p>
          <ContactButton c={c} message={couponMessage(crm.storeName, c.name, r, crm.storeLink)} marketing={false} label="Enviar cupom pelo WhatsApp"
            note={`Cupom ${r.coupon_code} do resgate de pontos enviado`} onLogged={onLogged} />
        </> : <p className="text-sm text-stone-700">Entregue o brinde ao cliente no balcão.</p>}
      </div>
    </Modal>
  )
}

function AdjustModal({ c, balance, onClose, onDone }: { c: CrmCustomer; balance: number; onClose: () => void; onDone: () => void }) {
  const run = useAction()
  const [points, setPoints] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const n = Number(points.replace(/\s/g, ''))
  const error = !points.trim() ? null : !Number.isInteger(n) || n === 0 || Math.abs(n) > 100000 ? 'Informe um número inteiro diferente de zero (até 100.000)'
    : balance + n < 0 ? `O saldo não pode ficar negativo (saldo atual: ${fmtPoints(balance)})` : null
  const ok = !!points.trim() && !error && note.trim().length >= 3
  const save = async () => {
    setBusy(true)
    const r = await run(() => supabase.rpc('loyalty_adjust', { p_customer: c.id, p_points: n, p_note: note.trim() }), 'Ajuste registrado')
    setBusy(false)
    if (r !== undefined) onDone()
  }
  return (
    <Modal open onClose={onClose} title="Ajustar pontos"
      footer={<><Button variant="ghost" onClick={onClose}>Cancelar</Button><Button loading={busy} disabled={!ok} onClick={() => void save()}>Registrar ajuste</Button></>}>
      <div className="space-y-3">
        <p className="text-sm text-stone-600">Saldo atual: <span className="font-semibold text-ink">{fmtPoints(balance)}</span>. Use número negativo para retirar pontos.</p>
        <Field label="Pontos" error={error ?? undefined}><Input inputMode="numeric" value={points} onChange={(e) => setPoints(e.target.value)} placeholder="Ex.: 50 ou -20" /></Field>
        <Field label="Motivo" hint="Fica registrado no extrato, com quem fez"><Input value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} placeholder="Ex.: cortesia por atraso na entrega" /></Field>
      </div>
    </Modal>
  )
}
