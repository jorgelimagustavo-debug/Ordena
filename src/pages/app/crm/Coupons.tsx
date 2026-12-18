// Cupons no CRM: usa a tabela de cupons que já existe (mesmas regras de validação no pedido).
// Atribuir = registrar na linha do tempo do cliente (tipo coupon), para acompanhar uso e validade.
// O cupom continua sendo um código da loja: limite de usos e validade são as travas, como hoje.
import { useState } from 'react'
import { supabase } from '@/lib/supabase'
import { useTenant } from '@/lib/tenant'
import { useData } from '@/lib/useData'
import { useAction } from '@/components/gates'
import { Alert, Button, Field, Input, Modal, SegmentedControl, Select } from '@/components/ui'
import { date, money } from '@/lib/format'
import type { CrmCustomer } from '@/lib/crm'

export interface CouponRow { id: string; code: string; description: string | null; discount_type: string; discount_value: number; min_order_value: number
  max_uses: number | null; used_count: number; expires_at: string | null; is_active: boolean }
export const couponLabel = (c: Pick<CouponRow, 'discount_type' | 'discount_value'>) =>
  c.discount_type === 'percent' ? `${c.discount_value}%` : c.discount_type === 'fixed' ? money(c.discount_value) : 'Entrega grátis'

export function useCoupons() {
  const t = useTenant()
  return useData<CouponRow[]>(() => t.can('coupons.view')
    ? supabase.from('coupons').select('id, code, description, discount_type, discount_value, min_order_value, max_uses, used_count, expires_at, is_active')
      .eq('tenant_id', t.tenant.tenant_id).order('created_at', { ascending: false }).limit(300)
    : Promise.resolve({ data: [], error: null }), [t.tenant.tenant_id])
}
export const usable = (c: CouponRow) => c.is_active && (!c.expires_at || new Date(c.expires_at) > new Date()) && (!c.max_uses || c.used_count < c.max_uses)

const PRESET = { birthday: { prefix: 'NIVER', desc: 'Cupom de aniversário', value: 10 }, recovery: { prefix: 'VOLTA', desc: 'Cupom de recuperação', value: 10 },
  vip: { prefix: 'VIP', desc: 'Benefício para cliente VIP', value: 15 }, manual: { prefix: 'CRM', desc: 'Cupom do CRM', value: 10 } }
export type CouponReason = keyof typeof PRESET
const rand = () => Array.from(crypto.getRandomValues(new Uint8Array(3))).map((b) => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 32]).join('')

/** Cria um cupom (coupons.manage) com as mesmas regras da tela de Cupons. Devolve o id. */
export function NewCouponForm({ reason = 'manual', perCustomer, onCreated }: { reason?: CouponReason; perCustomer: number; onCreated: (c: CouponRow) => void }) {
  const t = useTenant()
  const run = useAction()
  const p = PRESET[reason]
  const [f, setF] = useState({ code: `${p.prefix}${rand()}`, description: p.desc, discount_type: 'percent', discount_value: p.value, min_order_value: 0,
    max_uses: perCustomer || 1, days: reason === 'birthday' ? 7 : 15 })
  const valid = /^[A-Z0-9_-]{3,30}$/.test(f.code) && (f.discount_type === 'free_delivery' || (f.discount_value > 0 && (f.discount_type !== 'percent' || f.discount_value <= 100)))
    && f.min_order_value >= 0 && f.max_uses >= 1 && f.days >= 1 && f.days <= 365
  return (
    <div className="space-y-3 rounded-control border border-line p-3">
      <div className="grid grid-cols-2 gap-3">
        <Field label="Código"><Input value={f.code} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 30) })} /></Field>
        <Field label="Tipo"><Select value={f.discount_type} onChange={(e) => setF({ ...f, discount_type: e.target.value })}>
          <option value="percent">Percentual</option><option value="fixed">Valor fixo</option><option value="free_delivery">Entrega grátis</option></Select></Field>
        {f.discount_type !== 'free_delivery' && <Field label={f.discount_type === 'percent' ? 'Desconto (%)' : 'Desconto (R$)'}>
          <Input type="number" min={0} step="0.01" value={f.discount_value} onChange={(e) => setF({ ...f, discount_value: Number(e.target.value) })} /></Field>}
        <Field label="Pedido mínimo (R$)"><Input type="number" min={0} step="0.01" value={f.min_order_value} onChange={(e) => setF({ ...f, min_order_value: Number(e.target.value) })} /></Field>
        <Field label="Limite de usos" hint="Total do cupom"><Input type="number" min={1} value={f.max_uses} onChange={(e) => setF({ ...f, max_uses: Number(e.target.value) })} /></Field>
        <Field label="Validade (dias)"><Input type="number" min={1} max={365} value={f.days} onChange={(e) => setF({ ...f, days: Number(e.target.value) })} /></Field>
      </div>
      <Field label="Descrição"><Input value={f.description} maxLength={120} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
      <Button variant="secondary" disabled={!valid} onClick={async () => {
        const expires = new Date(Date.now() + f.days * 86_400_000); expires.setHours(23, 59, 59, 0)
        const r = await run<CouponRow[]>(() => supabase.from('coupons').insert({ tenant_id: t.tenant.tenant_id, code: f.code, description: f.description || null,
          discount_type: f.discount_type, discount_value: f.discount_type === 'free_delivery' ? 0 : f.discount_value, min_order_value: f.min_order_value,
          max_uses: f.max_uses, expires_at: expires.toISOString(), is_active: true }).select(), 'Cupom criado')
        if (r?.[0]) onCreated(r[0])
      }}>Criar cupom</Button>
    </div>
  )
}

/** Atribui um cupom (existente ou novo) a um ou mais clientes e registra na linha do tempo. */
export function GrantCoupon({ customers, reason = 'manual', campaignId, onClose, onDone }: { customers: CrmCustomer[]; reason?: CouponReason
  campaignId?: string | null; onClose: () => void; onDone: () => void }) {
  const t = useTenant()
  const run = useAction()
  const coupons = useCoupons()
  const [mode, setMode] = useState<'existing' | 'new'>('existing')
  const [selected, setSelected] = useState('')
  const options = (coupons.data ?? []).filter(usable)
  const grant = async (couponId: string, code: string) => {
    const { data: u } = await supabase.auth.getUser()
    const ok = await run(() => supabase.from('customer_interactions').insert(customers.map((c) => ({ tenant_id: t.tenant.tenant_id, customer_id: c.id,
      type: 'coupon', content: `Cupom ${code} atribuído`, coupon_id: couponId, campaign_id: campaignId ?? null, created_by: u.user?.id }))).select(),
      customers.length === 1 ? 'Cupom atribuído' : `Cupom atribuído a ${customers.length} clientes`)
    if (ok) onDone()
  }
  return (
    <Modal open onClose={onClose} title={customers.length === 1 ? `Cupom para ${customers[0].name}` : `Cupom para ${customers.length} clientes`}>
      <SegmentedControl label="Origem do cupom" value={mode} onChange={setMode} options={[{ value: 'existing', label: 'Cupom existente' }, { value: 'new', label: 'Criar novo' }]} />
      {mode === 'existing' ? (
        !options.length ? <p className="text-sm text-stone-600">Nenhum cupom ativo e dentro da validade. Crie um novo.</p> : (
          <div className="space-y-3">
            <Field label="Cupom"><Select value={selected} onChange={(e) => setSelected(e.target.value)}>
              <option value="">Escolha…</option>
              {options.map((c) => <option key={c.id} value={c.id}>{c.code} · {couponLabel(c)}{c.min_order_value > 0 ? ` · mín. ${money(c.min_order_value)}` : ''}{c.expires_at ? ` · até ${date(c.expires_at)}` : ''}{c.max_uses ? ` · ${c.used_count}/${c.max_uses} usos` : ''}</option>)}
            </Select></Field>
            <Button disabled={!selected} onClick={() => { const c = options.find((x) => x.id === selected); if (c) void grant(c.id, c.code) }}>Atribuir</Button>
          </div>)
      ) : <NewCouponForm reason={reason} perCustomer={customers.length} onCreated={(c) => void grant(c.id, c.code)} />}
      <Alert tone="info">O cliente usa o código no carrinho. As regras são as mesmas da tela de Cupons (validade, pedido mínimo e limite de usos).</Alert>
    </Modal>
  )
}
