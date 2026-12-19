// Contas a pagar: despesas recorrentes (luz, água, aluguel, fornecedores...) e pagamentos da equipe por cargo.
// O banco gera as contas dos próximos 60 dias sem duplicar (uma por regra e competência); dar baixa cria uma
// despesa confirmada no Financeiro e reabrir cancela essa despesa. Lembretes só dentro do app, com aviso antecipado
// configurável (0041); a tela se atualiza sozinha quando os lembretes mudam (outra pessoa pagou, virou o dia...).
import { useEffect, useRef, useState } from 'react'
import { BellRing, CalendarClock, Repeat, Users } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useTenant } from '@/lib/tenant'
import { useData } from '@/lib/useData'
import { money } from '@/lib/format'
import { usePayablesReminders } from '@/lib/payablesReminders'
import { brDate, bucketOf, CATEGORIES, DEFAULT_REMIND_DAYS, dueLabel, EXPENSE_CATEGORIES, FREQUENCIES, isSoon, JOB_TITLES, PAY_METHODS, previewDates,
  REMIND_DAY_OPTIONS, reminderKey, remindLabel, reminderText, reminderTone, suggestJobTitle, type Bill, type Frequency, type JobTitle, type Overview, type Rule } from '@/lib/payables'
import { Alert, Badge, Button, Card, confirmAction, Empty, Field, Input, LoadError, Modal, PageHeader, SegmentedControl, Select,
  SkeletonList, Stat, Textarea } from '@/components/ui'
import { FeatureGate, useAction } from '@/components/gates'

export default function Payables() {
  return <FeatureGate feature="financial_management" permission="payables.view"><Inner /></FeatureGate>
}

type Tab = 'bills' | 'rules' | 'team'
interface RuleForm { id?: string; kind: 'expense' | 'payroll'; category: string; description: string; supplier: string; payee_id: string
  amount: string; frequency: Frequency; day_of_month: string; start_date: string; end_date: string; payment_method: string; notes: string; is_active: boolean }
interface PayeeForm { id?: string; source: 'member' | 'courier' | 'none'; tenant_user_id: string; courier_id: string; name: string
  job_title: JobTitle; notes: string; is_active: boolean
  // primeiro pagamento (só no cadastro novo)
  amount: string; frequency: Frequency; day_of_month: string; start_date: string; payment_method: string }

const rp = (n: string) => Number(String(n).replace(',', '.'))
/** Marca a hora de uma ação feita nesta tela (para a atualização automática não recarregar de novo à toa). */
const stamp = (r: { current: number }) => { r.current = Date.now() }
const since = (r: { current: number }) => Date.now() - r.current
const validAmount = (n: string) => Number.isFinite(rp(n)) && rp(n) > 0

function Inner() {
  const t = useTenant()
  const run = useAction()
  const tid = t.tenant.tenant_id
  const { reminders, refresh: refreshReminders } = usePayablesReminders()
  const ov = useData<Overview>(() => supabase.rpc('payables_overview', { p_tenant: tid }), [tid])
  const [tab, setTab] = useState<Tab>('bills')
  const [rule, setRule] = useState<RuleForm | null>(null)
  const [payee, setPayee] = useState<PayeeForm | null>(null)
  const [pay, setPay] = useState<{ bill: Bill; amount: string; method: string } | null>(null)
  const [adjust, setAdjust] = useState<{ bill: Bill; amount: string; due: string } | null>(null)
  const canManage = t.can('payables.manage')
  const canConfirm = t.can('payables.confirm')
  const d = ov.data
  const today = d?.today ?? ''
  const remindDays = d?.settings?.remind_days ?? DEFAULT_REMIND_DAYS
  const selfAt = useRef(0)
  const reload = () => { stamp(selfAt); void ov.reload(); refreshReminders() }

  // Atualização automática da tela aberta: quando os lembretes (que se atualizam sozinhos) mudam por algo que não foi
  // feito aqui (outra pessoa pagou, virou o dia, chegou a antecedência), recarrega a lista. Não recarrega com uma janela aberta.
  const rKey = reminderKey(reminders)
  const seenKey = useRef('')
  const editing = !!(rule || payee || pay || adjust)
  useEffect(() => {
    if (!rKey) return
    const changed = seenKey.current !== '' && seenKey.current !== rKey
    seenKey.current = rKey
    if (changed && !editing && since(selfAt) > 15_000) void ov.reload()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rKey])

  async function saveRemindDays(n: number) {
    if (n === remindDays) return
    const r = await run(() => supabase.rpc('payables_save_settings', { p_tenant: tid, p_remind_days: n }),
      n === 0 ? 'Aviso só no dia do vencimento' : `Aviso ${remindLabel(n).replace(' antes', '')} antes do vencimento`)
    if (r) reload()
  }

  const newRule = (kind: 'expense' | 'payroll', payeeId = ''): RuleForm => ({ kind, category: kind === 'payroll' ? 'salario' : 'energia', description: kind === 'payroll' ? 'Salário' : '',
    supplier: '', payee_id: payeeId, amount: '', frequency: 'monthly', day_of_month: String(Number(today.slice(8, 10)) || 5), start_date: today, end_date: '',
    payment_method: kind === 'payroll' ? 'pix' : '', notes: '', is_active: true })
  const editRule = (r: Rule): RuleForm => ({ id: r.id, kind: r.kind, category: r.category, description: r.description, supplier: r.supplier ?? '', payee_id: r.payee_id ?? '',
    amount: String(r.amount), frequency: r.frequency, day_of_month: String(r.day_of_month ?? ''), start_date: r.start_date, end_date: r.end_date ?? '',
    payment_method: r.payment_method ?? '', notes: r.notes ?? '', is_active: r.is_active })

  const ruleArgs = (f: RuleForm) => ({ p_tenant: tid, p_id: f.id ?? null, p_kind: f.kind, p_category: f.kind === 'payroll' ? 'salario' : f.category,
    p_description: f.description, p_supplier: f.kind === 'expense' ? f.supplier || null : null, p_payee: f.kind === 'payroll' ? f.payee_id || null : null,
    p_amount: Math.round(rp(f.amount) * 100) / 100, p_frequency: f.frequency, p_day_of_month: f.frequency === 'monthly' ? Number(f.day_of_month) || null : null,
    p_start_date: f.start_date, p_end_date: f.end_date || null, p_payment_method: f.payment_method || null, p_notes: f.notes || null, p_is_active: f.is_active })

  async function saveRule() {
    if (!rule) return
    const r = await run(() => supabase.rpc('payables_save_rule', ruleArgs(rule)), rule.id ? 'Regra salva. Os próximos vencimentos foram atualizados.' : 'Conta cadastrada')
    if (r) { setRule(null); reload() }
  }
  async function toggleRule(r: Rule) {
    const f = { ...editRule(r), is_active: !r.is_active }
    if (r.is_active && !(await confirmAction({ title: 'Pausar esta conta?', message: 'Os próximos vencimentos pendentes saem da lista. Contas já pagas e atrasadas continuam.', confirmLabel: 'Pausar' }))) return
    const ok = await run(() => supabase.rpc('payables_save_rule', ruleArgs(f)), r.is_active ? 'Conta pausada' : 'Conta reativada')
    if (ok) reload()
  }

  async function savePayee() {
    if (!payee) return
    const p = await run(() => supabase.rpc('payables_save_payee', { p_tenant: tid, p_id: payee.id ?? null,
      p_tenant_user: payee.source === 'member' ? payee.tenant_user_id || null : null, p_courier: payee.source === 'courier' ? payee.courier_id || null : null,
      p_name: payee.name, p_job_title: payee.job_title, p_notes: payee.notes || null, p_is_active: payee.is_active }), payee.id ? 'Cadastro salvo' : undefined)
    if (!p) return
    if (!payee.id) {
      const pid = (p as { id: string }).id
      const f: RuleForm = { ...newRule('payroll', pid), amount: payee.amount, frequency: payee.frequency, day_of_month: payee.day_of_month,
        start_date: payee.start_date, payment_method: payee.payment_method, description: 'Salário' }
      const r = await run(() => supabase.rpc('payables_save_rule', ruleArgs(f)), 'Pagamento da equipe cadastrado')
      if (!r) { setPayee(null); setTab('team'); reload(); return }
    }
    setPayee(null); reload()
  }

  async function confirmPay() {
    if (!pay) return
    const r = await run(() => supabase.rpc('payables_pay', { p_id: pay.bill.id, p_amount: Math.round(rp(pay.amount) * 100) / 100, p_payment_method: pay.method || null }),
      'Conta paga. A despesa entrou no Financeiro.')
    if (r) { setPay(null); reload() }
  }
  async function saveAdjust() {
    if (!adjust) return
    const r = await run(() => supabase.rpc('payables_update_bill', { p_id: adjust.bill.id, p_amount: Math.round(rp(adjust.amount) * 100) / 100, p_due_date: adjust.due }), 'Conta ajustada')
    if (r) { setAdjust(null); reload() }
  }
  async function cancelBill(b: Bill) {
    if (!(await confirmAction({ title: 'Cancelar esta conta?', message: `${b.description} de ${brDate(b.due_date)} sai das pendências. A regra continua para os próximos meses.`, confirmLabel: 'Cancelar conta', cancelLabel: 'Voltar', tone: 'danger' }))) return
    if (await run(() => supabase.rpc('payables_cancel', { p_id: b.id }), 'Conta cancelada')) reload()
  }
  async function reopen(b: Bill) {
    const paid = b.status === 'paid'
    if (!(await confirmAction({ title: 'Reabrir esta conta?', message: paid ? 'A conta volta para pendente e a despesa ligada a ela é cancelada no Financeiro.' : 'A conta volta para pendente.', confirmLabel: 'Reabrir' }))) return
    if (await run(() => supabase.rpc('payables_reopen', { p_id: b.id }), 'Conta reaberta')) reload()
  }

  if (ov.error && !d) return <LoadError message={ov.error} onRetry={ov.reload} />
  if (!d) return <div className="space-y-5"><PageHeader title="Contas a pagar" /><SkeletonList rows={4} label="Carregando contas a pagar…" /></div>

  const s = d.summary
  const groups = { overdue: [] as Bill[], today: [] as Bill[], upcoming: [] as Bill[], done: [] as Bill[] }
  for (const b of d.bills) {
    const k = bucketOf(b, today)
    if (k === 'paid' || k === 'cancelled') groups.done.push(b); else groups[k].push(b)
  }
  groups.done.sort((a, b) => (b.paid_at ?? b.due_date).localeCompare(a.paid_at ?? a.due_date))
  const expenseRules = d.rules.filter((r) => r.kind === 'expense')
  const nextDue = (ruleId: string) => d.bills.find((b) => b.rule_id === ruleId && b.status === 'pending' && b.due_date >= today)?.due_date
  const soonCount = s.soon_count ?? groups.upcoming.filter((b) => isSoon(b, today, remindDays)).length
  const soonAmount = s.soon_amount ?? 0
  const counts = { today_count: s.today_count, overdue_count: s.overdue_count, soon_count: soonCount, remind_days: remindDays }
  const banner = reminderText(counts)

  const billRow = (b: Bill) => {
    const k = bucketOf(b, today)
    return (
      <li key={b.id} className="flex flex-wrap items-center gap-3 py-3">
        <div className="min-w-0 flex-1">
          <p className="font-medium text-ink">{b.description}{b.payee_name && <span className="font-normal text-stone-600"> · {b.payee_name}</span>}</p>
          <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-stone-500">
            {b.job_title ? <Badge tone="blue">{JOB_TITLES[b.job_title]}</Badge> : <Badge>{CATEGORIES[b.category] ?? b.category}</Badge>}
            {b.supplier && <span>{b.supplier}</span>}
            <span>{brDate(b.due_date)} · {k === 'paid' ? `paga em ${brDate(b.paid_at)}` : k === 'cancelled' ? 'cancelada' : dueLabel(b.due_date, today)}</span>
            {b.is_adjusted && k !== 'paid' && <span>· valor ajustado</span>}
          </p>
        </div>
        <span className={`tabular font-semibold ${k === 'overdue' ? 'text-danger-700' : 'text-ink'}`}>{money(b.amount)}</span>
        <span>{k === 'overdue' ? <Badge tone="red">atrasada</Badge> : k === 'today' ? <Badge tone="amber">vence hoje</Badge> : k === 'paid' ? <Badge tone="green">paga</Badge> : k === 'cancelled' ? <Badge>cancelada</Badge> : isSoon(b, today, remindDays) ? <Badge tone="blue">vence em breve</Badge> : <Badge tone="stone">a vencer</Badge>}</span>
        <div className="flex flex-wrap gap-1">
          {b.status === 'pending' && canConfirm && <Button onClick={() => setPay({ bill: b, amount: String(b.amount), method: b.payment_method ?? '' })}>Pagar</Button>}
          {b.status === 'pending' && canManage && <Button variant="ghost" onClick={() => setAdjust({ bill: b, amount: String(b.amount), due: b.due_date })}>Ajustar</Button>}
          {b.status === 'pending' && canManage && <Button variant="ghost" onClick={() => cancelBill(b)}>Cancelar</Button>}
          {b.status !== 'pending' && canConfirm && <Button variant="ghost" onClick={() => reopen(b)}>Reabrir</Button>}
        </div>
      </li>
    )
  }
  const section = (title: string, items: Bill[], empty?: string) => (
    <Card title={`${title} (${items.length})`}>
      {items.length ? <ul className="divide-y divide-line">{items.map(billRow)}</ul> : <p className="text-sm text-stone-500">{empty ?? 'Nada por aqui.'}</p>}
    </Card>
  )

  const preview = rule ? previewDates(rule.frequency, rule.start_date, Number(rule.day_of_month) || null, rule.end_date || null, today) : []
  const payeePreview = payee && !payee.id ? previewDates(payee.frequency, payee.start_date, Number(payee.day_of_month) || null, null, today) : []
  const cands = d.candidates

  return (
    <div className="space-y-5">
      <PageHeader title="Contas a pagar" subtitle="Despesas fixas e pagamentos da equipe. Ao pagar, a despesa entra no Financeiro."
        actions={canManage && <>
          <Button variant="secondary" onClick={() => setPayee({ source: cands?.members.length ? 'member' : cands?.couriers.length ? 'courier' : 'none', tenant_user_id: cands?.members[0]?.id ?? '',
            courier_id: cands?.couriers[0]?.id ?? '', name: '', job_title: suggestJobTitle(cands?.members[0]?.base_role ?? (cands?.members.length ? null : 'courier')), notes: '', is_active: true,
            amount: '', frequency: 'monthly', day_of_month: '5', start_date: today, payment_method: 'pix' })}>Novo pagamento da equipe</Button>
          <Button onClick={() => setRule(newRule('expense'))}>Nova conta</Button>
        </>} />

      {banner && <Alert tone={reminderTone(counts)} title="Lembrete">{banner}, somando {money(Number(s.overdue_amount) + Number(s.today_amount) + Number(soonAmount))}.</Alert>}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Atrasadas" value={<span className={s.overdue_count ? 'text-danger-700' : ''}>{money(s.overdue_amount)}</span>} hint={`${s.overdue_count} ${s.overdue_count === 1 ? 'conta' : 'contas'}`} />
        <Stat label="Vencem hoje" value={money(s.today_amount)} hint={`${s.today_count} ${s.today_count === 1 ? 'conta' : 'contas'}`} />
        <Stat label="Próximos 30 dias" value={money(s.next30_amount)} hint={`${s.next30_count} ${s.next30_count === 1 ? 'conta' : 'contas'}`} />
        <Stat label="Pago no mês" value={money(s.paid_month_amount)} hint="Lançado no Financeiro" />
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-card border border-line bg-white px-4 py-3 text-sm text-stone-600">
        <BellRing className="size-4 shrink-0 text-stone-500" aria-hidden />
        <span className="font-medium text-ink" id="remind-days-label">Aviso antecipado</span>
        {canManage
          ? <div className="w-56 max-w-full"><Select aria-labelledby="remind-days-label" value={String(remindDays)} onChange={(e) => void saveRemindDays(Number(e.target.value))}>
              {REMIND_DAY_OPTIONS.map((n) => <option key={n} value={n}>{remindLabel(n)}</option>)}
            </Select></div>
          : <strong className="text-ink">{remindLabel(remindDays)}</strong>}
        <span className="min-w-0 flex-1 basis-64">
          {remindDays === 0 ? 'O menu e o Início avisam no dia do vencimento e das atrasadas.'
            : `O menu e o Início avisam das contas que vencem ${remindDays === 1 ? 'amanhã' : `nos próximos ${remindDays} dias`}, além das de hoje e das atrasadas.`}
        </span>
      </div>

      <SegmentedControl label="Seções do Contas a pagar" value={tab} onChange={setTab} className="max-w-full overflow-x-auto"
        options={[{ value: 'bills', label: 'Contas' }, { value: 'rules', label: `Recorrentes (${expenseRules.length})` }, { value: 'team', label: `Equipe (${d.payees.filter((p) => p.is_active).length})` }]} />

      {tab === 'bills' && (d.bills.length === 0 ? (
        <Empty icon={CalendarClock} title="Nenhuma conta cadastrada"
          action={canManage ? <Button onClick={() => setRule(newRule('expense'))}>Cadastrar a primeira conta</Button> : undefined}>
          Cadastre luz, água, aluguel, internet, fornecedores e os pagamentos da equipe. O ORDENA cria os vencimentos e avisa no dia e quando atrasar.
        </Empty>
      ) : (
        <div className="space-y-4">
          {groups.overdue.length > 0 && section('Atrasadas', groups.overdue)}
          {section('Vencem hoje', groups.today, 'Nenhuma conta vence hoje.')}
          {section('Próximos vencimentos (60 dias)', groups.upcoming, 'Nenhuma conta nos próximos 60 dias.')}
          {groups.done.length > 0 && section('Pagas e canceladas no mês', groups.done)}
        </div>
      ))}

      {tab === 'rules' && (expenseRules.length === 0 ? (
        <Empty icon={Repeat} title="Nenhuma despesa recorrente" action={canManage ? <Button onClick={() => setRule(newRule('expense'))}>Nova conta</Button> : undefined}>
          Exemplo: luz todo dia 10, aluguel todo dia 5, internet mensal, boleto semanal do fornecedor.
        </Empty>
      ) : (
        <Card title="Despesas recorrentes">
          <ul className="divide-y divide-line">
            {expenseRules.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-ink">{r.description}{r.supplier && <span className="font-normal text-stone-600"> · {r.supplier}</span>}</p>
                  <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-stone-500">
                    <Badge>{CATEGORIES[r.category] ?? r.category}</Badge>
                    <span>{FREQUENCIES[r.frequency]}{r.frequency === 'monthly' && r.day_of_month ? `, todo dia ${r.day_of_month}` : ''}</span>
                    {r.is_active ? (nextDue(r.id) && <span>· próximo: {brDate(nextDue(r.id))}</span>) : <Badge tone="stone">pausada</Badge>}
                    {r.end_date && <span>· até {brDate(r.end_date)}</span>}
                  </p>
                </div>
                <span className="tabular font-semibold">{money(r.amount)}</span>
                {canManage && <div className="flex gap-1">
                  <Button variant="ghost" onClick={() => setRule(editRule(r))}>Editar</Button>
                  <Button variant="ghost" onClick={() => toggleRule(r)}>{r.is_active ? 'Pausar' : 'Reativar'}</Button>
                </div>}
              </li>
            ))}
          </ul>
        </Card>
      ))}

      {tab === 'team' && (d.payees.length === 0 ? (
        <Empty icon={Users} title="Nenhum pagamento da equipe">
          Escolha alguém da equipe ou um entregador já cadastrado (sem cadastro duplicado) e defina o cargo: Entregador, Cozinheiro(a), Atendente, Gerente ou Garçom.
        </Empty>
      ) : (
        <Card title="Pagamentos da equipe">
          <ul className="divide-y divide-line">
            {d.payees.map((p) => {
              const rules = d.rules.filter((r) => r.payee_id === p.id)
              return (
                <li key={p.id} className="py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="min-w-0 flex-1 font-medium text-ink">{p.name} <Badge tone="blue">{JOB_TITLES[p.job_title]}</Badge>
                      {!p.linked && <span className="ml-1 text-xs font-normal text-stone-500">sem login</span>}
                      {!p.is_active && <span className="ml-1"><Badge>inativo</Badge></span>}</p>
                    {canManage && p.is_active && <Button variant="ghost" onClick={() => setRule(newRule('payroll', p.id))}>Adicionar pagamento</Button>}
                    {canManage && <Button variant="ghost" onClick={() => setPayee({ id: p.id, source: p.tenant_user_id ? 'member' : p.courier_id ? 'courier' : 'none', tenant_user_id: p.tenant_user_id ?? '',
                      courier_id: p.courier_id ?? '', name: p.name, job_title: p.job_title, notes: p.notes ?? '', is_active: p.is_active, amount: '', frequency: 'monthly', day_of_month: '', start_date: today, payment_method: '' })}>Editar</Button>}
                  </div>
                  {rules.length ? <ul className="mt-1 space-y-1 text-sm text-stone-600">{rules.map((r) => (
                    <li key={r.id} className="flex flex-wrap items-center gap-2">
                      <span className="flex-1">{r.description} · {FREQUENCIES[r.frequency]}{r.frequency === 'monthly' && r.day_of_month ? `, dia ${r.day_of_month}` : ''}
                        {r.is_active ? (nextDue(r.id) ? ` · próximo: ${brDate(nextDue(r.id))}` : '') : ' · pausado'}</span>
                      <span className="tabular font-medium text-ink">{money(r.amount)}</span>
                      {canManage && p.is_active && <Button variant="ghost" onClick={() => setRule(editRule(r))}>Editar</Button>}
                    </li>))}</ul>
                    : <p className="mt-1 text-sm text-stone-500">Sem pagamento programado.</p>}
                </li>
              )
            })}
          </ul>
        </Card>
      ))}

      {rule && (
        <Modal open onClose={() => setRule(null)} title={rule.kind === 'payroll' ? (rule.id ? 'Editar pagamento da equipe' : 'Novo pagamento da equipe') : (rule.id ? 'Editar conta' : 'Nova conta a pagar')}
          footer={<Button onClick={saveRule} disabled={rule.description.trim().length < 2 || !validAmount(rule.amount) || !rule.start_date || (rule.kind === 'payroll' && !rule.payee_id)}>Salvar</Button>}>
          {rule.kind === 'payroll' && <p className="text-sm text-stone-600">Para: <strong>{d.payees.find((p) => p.id === rule.payee_id)?.name}</strong></p>}
          <Field label="Descrição"><Input value={rule.description} maxLength={80} placeholder={rule.kind === 'payroll' ? 'Salário, diária, comissão…' : 'Conta de luz, aluguel…'} onChange={(e) => setRule({ ...rule, description: e.target.value })} /></Field>
          {rule.kind === 'expense' && <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Categoria"><Select value={rule.category} onChange={(e) => setRule({ ...rule, category: e.target.value })}>
              {EXPENSE_CATEGORIES.map((k) => <option key={k} value={k}>{CATEGORIES[k]}</option>)}</Select></Field>
            <Field label="Fornecedor (opcional)"><Input value={rule.supplier} maxLength={80} onChange={(e) => setRule({ ...rule, supplier: e.target.value })} /></Field>
          </div>}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Valor (R$)" hint={rule.kind === 'expense' ? 'Valor variável (luz, água)? Use uma estimativa e ajuste a conta do mês.' : undefined}>
              <Input inputMode="decimal" value={rule.amount} onChange={(e) => setRule({ ...rule, amount: e.target.value })} /></Field>
            <Field label="Repetição"><Select value={rule.frequency} onChange={(e) => setRule({ ...rule, frequency: e.target.value as Frequency })}>
              {(Object.keys(FREQUENCIES) as Frequency[]).map((k) => <option key={k} value={k}>{FREQUENCIES[k]}</option>)}</Select></Field>
            <Field label={rule.frequency === 'once' ? 'Vencimento' : 'Primeiro vencimento'}><Input type="date" value={rule.start_date} onChange={(e) => setRule({ ...rule, start_date: e.target.value })} /></Field>
            {rule.frequency === 'monthly' && <Field label="Dia do vencimento" hint="31 vira o último dia nos meses mais curtos."><Input type="number" min={1} max={31} value={rule.day_of_month} onChange={(e) => setRule({ ...rule, day_of_month: e.target.value })} /></Field>}
            {rule.frequency !== 'once' && <Field label="Termina em (opcional)"><Input type="date" value={rule.end_date} onChange={(e) => setRule({ ...rule, end_date: e.target.value })} /></Field>}
            <Field label="Forma de pagamento"><Select value={rule.payment_method} onChange={(e) => setRule({ ...rule, payment_method: e.target.value })}>
              <option value="">—</option>{Object.entries(PAY_METHODS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
          </div>
          <Field label="Observação (opcional)"><Textarea value={rule.notes} maxLength={200} onChange={(e) => setRule({ ...rule, notes: e.target.value })} /></Field>
          {preview.length > 0 && <p className="text-sm text-stone-600" aria-live="polite">Próximos vencimentos: {preview.map(brDate).join(', ')}{rule.id ? '. Vencimentos futuros ainda não pagos serão refeitos (os ajustados à mão ficam como estão).' : '.'}</p>}
        </Modal>
      )}

      {payee && (
        <Modal open onClose={() => setPayee(null)} title={payee.id ? 'Editar cadastro de pagamento' : 'Novo pagamento da equipe'}
          footer={<Button onClick={savePayee} disabled={(payee.source === 'none' && payee.name.trim().length < 2) || (payee.source === 'member' && !payee.tenant_user_id)
            || (payee.source === 'courier' && !payee.courier_id) || (!payee.id && (!validAmount(payee.amount) || !payee.start_date))}>Salvar</Button>}>
          {payee.id ? <p className="text-sm text-stone-600">{payee.name}{payee.source !== 'none' && ' (nome vem do cadastro da equipe)'}</p> : <>
            <Field label="Quem recebe"><Select value={payee.source} onChange={(e) => {
              const source = e.target.value as PayeeForm['source']
              setPayee({ ...payee, source, job_title: source === 'courier' ? 'courier' : source === 'member' ? suggestJobTitle(cands?.members.find((m) => m.id === payee.tenant_user_id)?.base_role) : payee.job_title })
            }}>
              <option value="member" disabled={!cands?.members.length}>Alguém da equipe (com login)</option>
              <option value="courier" disabled={!cands?.couriers.length}>Entregador cadastrado</option>
              <option value="none">Pessoa sem cadastro no sistema</option>
            </Select></Field>
            {payee.source === 'member' && <Field label="Membro da equipe" hint="Quem já tem cadastro de pagamento não aparece aqui."><Select value={payee.tenant_user_id} onChange={(e) => {
              const m = cands?.members.find((x) => x.id === e.target.value); setPayee({ ...payee, tenant_user_id: e.target.value, job_title: suggestJobTitle(m?.base_role) })
            }}>{cands?.members.map((m) => <option key={m.id} value={m.id}>{m.name} ({m.role_name})</option>)}</Select></Field>}
            {payee.source === 'courier' && <Field label="Entregador"><Select value={payee.courier_id} onChange={(e) => setPayee({ ...payee, courier_id: e.target.value })}>
              {cands?.couriers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>}
            {payee.source === 'none' && <Field label="Nome" hint="Só para quem não tem login nem cadastro de entregador. Não guardamos documentos nem dados bancários.">
              <Input value={payee.name} maxLength={80} onChange={(e) => setPayee({ ...payee, name: e.target.value })} /></Field>}
          </>}
          <Field label="Cargo de pagamento" hint="Só organiza os pagamentos. Não muda o acesso ao sistema."><Select value={payee.job_title} onChange={(e) => setPayee({ ...payee, job_title: e.target.value as JobTitle })}>
            {(Object.keys(JOB_TITLES) as JobTitle[]).map((k) => <option key={k} value={k}>{JOB_TITLES[k]}</option>)}</Select></Field>
          {!payee.id && <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Valor (R$)"><Input inputMode="decimal" value={payee.amount} onChange={(e) => setPayee({ ...payee, amount: e.target.value })} /></Field>
            <Field label="Repetição"><Select value={payee.frequency} onChange={(e) => setPayee({ ...payee, frequency: e.target.value as Frequency })}>
              {(Object.keys(FREQUENCIES) as Frequency[]).map((k) => <option key={k} value={k}>{FREQUENCIES[k]}</option>)}</Select></Field>
            <Field label={payee.frequency === 'once' ? 'Data do pagamento' : 'Primeiro pagamento'}><Input type="date" value={payee.start_date} onChange={(e) => setPayee({ ...payee, start_date: e.target.value })} /></Field>
            {payee.frequency === 'monthly' && <Field label="Dia do pagamento"><Input type="number" min={1} max={31} value={payee.day_of_month} onChange={(e) => setPayee({ ...payee, day_of_month: e.target.value })} /></Field>}
            <Field label="Forma de pagamento"><Select value={payee.payment_method} onChange={(e) => setPayee({ ...payee, payment_method: e.target.value })}>
              <option value="">—</option>{Object.entries(PAY_METHODS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
          </div>}
          <Field label="Observação (opcional)"><Input value={payee.notes} maxLength={200} onChange={(e) => setPayee({ ...payee, notes: e.target.value })} /></Field>
          {payee.id && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={payee.is_active} onChange={(e) => setPayee({ ...payee, is_active: e.target.checked })} /> Cadastro ativo (desativar pausa os pagamentos futuros)</label>}
          {payeePreview.length > 0 && <p className="text-sm text-stone-600" aria-live="polite">Próximos pagamentos: {payeePreview.map(brDate).join(', ')}.</p>}
        </Modal>
      )}

      {pay && (
        <Modal open onClose={() => setPay(null)} title="Dar baixa na conta" footer={<Button onClick={confirmPay} disabled={!validAmount(pay.amount)}>Confirmar pagamento</Button>}>
          <p className="text-sm text-stone-700"><strong>{pay.bill.description}</strong>{pay.bill.payee_name && ` · ${pay.bill.payee_name}`} — vencimento {brDate(pay.bill.due_date)}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Valor pago (R$)"><Input inputMode="decimal" value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} /></Field>
            <Field label="Forma de pagamento"><Select value={pay.method} onChange={(e) => setPay({ ...pay, method: e.target.value })}>
              <option value="">—</option>{Object.entries(PAY_METHODS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
          </div>
          <p className="text-xs text-stone-500">A despesa entra como paga no Financeiro, com a data de hoje. Se precisar desfazer, use “Reabrir”.</p>
        </Modal>
      )}

      {adjust && (
        <Modal open onClose={() => setAdjust(null)} title="Ajustar conta" footer={<Button onClick={saveAdjust} disabled={!validAmount(adjust.amount) || !adjust.due}>Salvar ajuste</Button>}>
          <p className="text-sm text-stone-700"><strong>{adjust.bill.description}</strong> — competência {brDate(adjust.bill.competence)}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Valor desta conta (R$)"><Input inputMode="decimal" value={adjust.amount} onChange={(e) => setAdjust({ ...adjust, amount: e.target.value })} /></Field>
            <Field label="Vencimento"><Input type="date" value={adjust.due} onChange={(e) => setAdjust({ ...adjust, due: e.target.value })} /></Field>
          </div>
          <p className="text-xs text-stone-500">Só esta conta muda. Os próximos meses seguem a regra.</p>
        </Modal>
      )}
    </div>
  )
}
