import { ArrowDownRight, ArrowUpRight, Wallet } from 'lucide-react'
import { useState } from 'react'
import { supabase } from '@/lib/supabase'
import { useTenant } from '@/lib/tenant'
import { useData } from '@/lib/useData'
import { date, money, PAYMENT_METHODS } from '@/lib/format'
import { monthToDate, todayIn } from '@/lib/shiftReport'
import { Badge, Button, Card, confirmAction, Empty, Field, Input, LoadError, Modal, PageHeader, Select, SkeletonList, Stat, Table } from '@/components/ui'
import { FeatureGate, useAction } from '@/components/gates'

interface Tx { id: string; type: 'income' | 'expense'; category: string; description: string; amount: number; payment_method: string | null
  status: string; order_id: string | null; due_date: string }
interface Summary { level: 'basic' | 'full'; income_confirmed: number; income_pending: number; expense_confirmed: number; expense_pending: number
  result: number; gross_sales: number; unpaid_orders: number; by_payment_method: { method: string; amount: number }[]
  by_category: { type: string; category: string; amount: number }[] | null; by_month: { month: string; income: number; expense: number }[] | null }

export default function Financial() {
  return <FeatureGate feature="financial_management" permission="financial.view"><Inner /></FeatureGate>
}

function Inner() {
  const t = useTenant()
  const run = useAction()
  const tid = t.tenant.tenant_id
  // Período padrão (do dia 1º até hoje) e data de lançamento no fuso da loja, o mesmo que o servidor usa.
  const tzq = useData<{ timezone: string | null }>(() => supabase.from('tenants').select('timezone').eq('id', tid).single(), [tid])
  const tz = tzq.data?.timezone || 'America/Sao_Paulo'
  const [picked, setPicked] = useState<{ from?: string; to?: string }>({})
  const month = monthToDate(tz)
  const from = picked.from ?? month.from
  const to = picked.to ?? month.to
  const setFrom = (v: string) => setPicked((p) => ({ ...p, from: v }))
  const setTo = (v: string) => setPicked((p) => ({ ...p, to: v }))
  const sum = useData<Summary>(() => supabase.rpc('financial_summary', { p_tenant: tid, p_from: from, p_to: to }), [tid, from, to])
  const txs = useData<Tx[]>(() => supabase.from('financial_transactions').select('*').eq('tenant_id', tid).gte('due_date', from).lte('due_date', to)
    .order('due_date', { ascending: false }).limit(500), [tid, from, to])
  const [edit, setEdit] = useState<Partial<Tx> | null>(null)

  async function save() {
    if (!edit) return
    const { data: u } = await supabase.auth.getUser()
    const payload = { tenant_id: tid, type: edit.type, category: edit.category || 'geral', description: edit.description, amount: Number(edit.amount),
      payment_method: edit.payment_method || null, status: edit.status ?? 'pending', due_date: edit.due_date || todayIn(tz),
      confirmed_at: edit.status === 'confirmed' ? new Date().toISOString() : null }
    const r = await run(() => edit.id ? supabase.from('financial_transactions').update(payload).eq('id', edit.id).select()
      : supabase.from('financial_transactions').insert({ ...payload, created_by: u.user?.id }).select(), 'Lançamento salvo')
    if (r) { setEdit(null); sum.reload(); txs.reload() }
  }
  const refresh = () => { sum.reload(); txs.reload() }
  const s = sum.data
  return (
    <div className="space-y-5">
      <PageHeader title="Financeiro" subtitle="Vendas registradas não são o mesmo que pagamentos recebidos."
        actions={<>
          <Input aria-label="De" type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-40" />
          <Input aria-label="Até" type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-40" />
          {t.can('financial.create') && <><Button variant="secondary" onClick={() => setEdit({ type: 'expense', status: 'pending' })}>Nova despesa</Button>
            <Button onClick={() => setEdit({ type: 'income', status: 'pending' })}>Nova receita</Button></>}
        </>} />
      {sum.error && !s ? <LoadError message={sum.error} onRetry={sum.reload} /> : !s ? <SkeletonList rows={2} label="Carregando resumo financeiro…" /> : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Stat label="Faturamento bruto (vendas)" value={money(s.gross_sales)} hint={`${money(s.unpaid_orders)} ainda não recebidos`} />
            <Stat label="Receitas confirmadas" value={money(s.income_confirmed)} hint={`${money(s.income_pending)} pendentes`} />
            <Stat label="Despesas pagas" value={money(s.expense_confirmed)} hint={`${money(s.expense_pending)} a pagar`} />
            <Stat label="Resultado (caixa)" value={<span className={s.result < 0 ? 'text-danger-600' : ''}>{money(s.result)}</span>} hint="Receitas − despesas confirmadas" />
          </div>
          <div className="grid gap-5 lg:grid-cols-2">
            <Card title="Recebimentos por forma de pagamento">
              {s.by_payment_method.length ? <ul className="space-y-1 text-sm">{s.by_payment_method.map((p) => <li key={p.method} className="flex justify-between"><span>{PAYMENT_METHODS[p.method] ?? p.method}</span><span className="tabular">{money(p.amount)}</span></li>)}</ul> : <p className="text-sm text-stone-500">Sem recebimentos.</p>}
            </Card>
            <Card title="Por categoria">
              {s.level === 'basic' ? <p className="text-sm text-stone-500">Relatórios por categoria e mês fazem parte da gestão financeira completa (planos superiores).</p>
                : <ul className="space-y-1 text-sm">{s.by_category?.map((c, i) => <li key={i} className="flex justify-between"><span className="flex items-center gap-1.5">{c.type === 'income' ? <ArrowUpRight className="size-4 text-success-700" aria-label="Receita" /> : <ArrowDownRight className="size-4 text-danger-600" aria-label="Despesa" />}{c.category}</span><span className="tabular">{money(c.amount)}</span></li>)}</ul>}
            </Card>
          </div>
        </>
      )}
      <Card title="Lançamentos">
        {txs.error && !txs.data ? <LoadError message={txs.error} onRetry={txs.reload} /> : txs.loading && !txs.data ? <SkeletonList rows={3} label="Carregando lançamentos…" /> : !txs.data?.length ? <Empty icon={Wallet} title="Nenhum lançamento no período">Registre despesas e receitas avulsas para acompanhar o caixa. As vendas pagas da loja entram no resumo acima.</Empty> : (
          <Table head={['Data', 'Descrição', 'Categoria', 'Forma', 'Valor', 'Status', '']}>
            {txs.data.map((x) => <tr key={x.id}><td className="px-3 py-2">{date(x.due_date + 'T12:00')}</td><td className="px-3 py-2">{x.description}{x.order_id && <Badge>pedido</Badge>}</td>
              <td className="px-3 py-2">{x.category}</td><td className="px-3 py-2">{x.payment_method ? PAYMENT_METHODS[x.payment_method] ?? x.payment_method : '—'}</td>
              <td className={`tabular px-3 py-2 ${x.type === 'expense' ? 'text-danger-600' : 'text-success-700'}`}>{x.type === 'expense' ? '−' : '+'}{money(x.amount)}</td>
              <td className="px-3 py-2">{x.status === 'confirmed' ? <Badge tone="green">confirmado</Badge> : x.status === 'pending' ? <Badge tone="amber">pendente</Badge> : <Badge>cancelado</Badge>}</td>
              <td className="whitespace-nowrap px-3 py-2 text-right">{!x.order_id && <>
                {x.status === 'pending' && t.can('financial.confirm') && <Button variant="ghost" onClick={async () => { await run(() => supabase.rpc('confirm_financial_transaction', { p_id: x.id }), 'Confirmado'); refresh() }}>Confirmar</Button>}
                {t.can('financial.edit') && <Button variant="ghost" onClick={() => setEdit(x)}>Editar</Button>}
                {t.can('financial.delete') && <Button variant="ghost" onClick={async () => { if (await confirmAction({ title: 'Excluir lançamento?', message: 'O lançamento sai do financeiro e dos totais do período.', confirmLabel: 'Excluir', tone: 'danger' })) { await run(() => supabase.from('financial_transactions').delete().eq('id', x.id), 'Excluído'); refresh() } }}>Excluir</Button>}</>}</td></tr>)}
          </Table>
        )}
      </Card>
      {edit && (
        <Modal open onClose={() => setEdit(null)} title={edit.type === 'expense' ? 'Despesa' : 'Receita'} footer={<Button onClick={save} disabled={!edit.description || !edit.amount}>Salvar</Button>}>
          <Field label="Descrição"><Input value={edit.description ?? ''} onChange={(e) => setEdit({ ...edit, description: e.target.value })} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Valor (R$)"><Input type="number" step="0.01" min="0.01" value={edit.amount ?? ''} onChange={(e) => setEdit({ ...edit, amount: Number(e.target.value) })} /></Field>
            <Field label="Data"><Input type="date" value={edit.due_date ?? todayIn(tz)} onChange={(e) => setEdit({ ...edit, due_date: e.target.value })} /></Field>
            <Field label="Categoria"><Input value={edit.category ?? ''} placeholder={edit.type === 'expense' ? 'insumos, aluguel…' : 'vendas, outros…'} onChange={(e) => setEdit({ ...edit, category: e.target.value })} /></Field>
            <Field label="Forma"><Select value={edit.payment_method ?? ''} onChange={(e) => setEdit({ ...edit, payment_method: e.target.value })}>
              <option value="">—</option>{Object.entries(PAYMENT_METHODS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}<option value="bank_transfer">Transferência</option></Select></Field>
          </div>
          <Field label="Status"><Select value={edit.status} onChange={(e) => setEdit({ ...edit, status: e.target.value })}>
            <option value="pending">Pendente</option>{t.hasPermission('financial.confirm') && <option value="confirmed">Confirmado (pago/recebido)</option>}<option value="cancelled">Cancelado</option></Select></Field>
        </Modal>
      )}
    </div>
  )
}
