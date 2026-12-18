// Critérios do CONNECT CRM por loja (crm_settings). Quem não tem crm.settings vê só leitura.
import { useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useTenant } from '@/lib/tenant'
import { useAction } from '@/components/gates'
import { Alert, Button, Card, Field, IconButton, Input } from '@/components/ui'
import { DEFAULT_SETTINGS, validateSettings, type CrmSettings, type CrmTier } from '@/lib/crm'
import { useCrm } from './context'

const n = (v: string) => (v === '' ? NaN : Number(v.replace(',', '.')))
const nOrNull = (v: string) => (v.trim() === '' ? null : Number(v.replace(',', '.')))

export default function Settings() {
  const crm = useCrm()
  const t = useTenant()
  const run = useAction()
  const canEdit = t.can('crm.settings')
  const [s, setS] = useState<CrmSettings>(() => structuredClone(crm.settings))
  const [windows, setWindows] = useState(crm.settings.recovery_windows.join(', '))
  const current: CrmSettings = { ...s, recovery_windows: windows.split(/[,;\s]+/).filter(Boolean).map(Number).sort((a, b) => a - b) }
  const error = validateSettings(current)
  const setTier = (i: number, p: Partial<CrmTier>) => setS({ ...s, vip_tiers: s.vip_tiers.map((x, j) => (j === i ? { ...x, ...p } : x)) })
  const num = (label: string, key: keyof CrmSettings, hint: string, step = '1') => (
    <Field label={label} hint={hint}>
      <Input type="number" step={step} disabled={!canEdit} value={Number.isFinite(s[key] as number) ? String(s[key]) : ''} data-testid={`crm-set-${key}`}
        onChange={(e) => setS({ ...s, [key]: n(e.target.value) })} />
    </Field>
  )
  const save = async () => {
    const ok = await run(() => supabase.from('crm_settings').upsert({ tenant_id: t.tenant.tenant_id, inactive_days: current.inactive_days, new_days: current.new_days,
      recovery_windows: current.recovery_windows, frequent_min_orders: current.frequent_min_orders, frequent_max_gap_days: current.frequent_max_gap_days,
      at_risk_factor: current.at_risk_factor, high_ticket_min: current.high_ticket_min, vip_tiers: current.vip_tiers.map((x) => ({ ...x, name: x.name.trim() })) },
    { onConflict: 'tenant_id' }).select('tenant_id'), 'Critérios salvos')
    if (ok) void crm.reload()
  }
  return (
    <div className="space-y-4">
      {!canEdit && <Alert tone="info">Somente leitura: peça ao proprietário a permissão "Configurar critérios do CRM".</Alert>}
      {!crm.settingsSaved && <p className="text-sm text-stone-600">A loja usa os critérios padrão. Ajuste ao seu movimento e salve.</p>}
      <Card title="Ciclo de vida do cliente">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {num('Cliente novo até (dias)', 'new_days', 'Dias desde a 1ª compra, com 1 pedido')}
          {num('Inativo a partir de (dias)', 'inactive_days', 'Dias sem comprar')}
          {num('Frequente: pedidos mínimos', 'frequent_min_orders', 'E ainda ativo')}
          {num('Frequente: intervalo médio até (dias)', 'frequent_max_gap_days', 'Entre um pedido e outro')}
          {num('Em risco: fator do intervalo', 'at_risk_factor', 'Ex.: 2 = sumiu o dobro do intervalo habitual (3+ pedidos)', '0.1')}
          <Field label="Alto ticket a partir de (R$)" hint="Vazio = automático (20% maiores tickets, com 10+ clientes recorrentes)">
            <Input type="number" step="0.01" disabled={!canEdit} value={s.high_ticket_min ?? ''} onChange={(e) => setS({ ...s, high_ticket_min: nOrNull(e.target.value) })} />
          </Field>
          <Field label="Períodos de recuperação (dias)" hint="Até 8, separados por vírgula">
            <Input disabled={!canEdit} value={windows} onChange={(e) => setWindows(e.target.value)} data-testid="crm-set-windows" />
          </Field>
        </div>
      </Card>
      <Card title="Categorias VIP" actions={canEdit && s.vip_tiers.length < 6 && <Button variant="ghost" onClick={() => setS({ ...s, vip_tiers: [...s.vip_tiers,
        { name: '', min_orders: 1, min_spent: 0, max_avg_gap_days: null, min_days_customer: null }] })}><Plus className="size-4" aria-hidden />Categoria</Button>}>
        <p className="mb-3 text-xs text-stone-500">Da menor para a maior: o cliente fica na última categoria cujos critérios atende. Intervalo e tempo de casa são opcionais.</p>
        {!s.vip_tiers.length && <p className="text-sm text-stone-600">Sem categorias: ninguém será marcado como VIP.</p>}
        <div className="space-y-3">
          {s.vip_tiers.map((x, i) => (
            <div key={i} className="grid items-end gap-2 rounded-control border border-line p-3 sm:grid-cols-[1.2fr_repeat(4,1fr)_auto]" data-testid="crm-set-tier">
              <Field label="Nome"><Input disabled={!canEdit} value={x.name} maxLength={30} onChange={(e) => setTier(i, { name: e.target.value })} /></Field>
              <Field label="Pedidos mín."><Input type="number" disabled={!canEdit} value={Number.isFinite(x.min_orders) ? x.min_orders : ''} onChange={(e) => setTier(i, { min_orders: n(e.target.value) })} /></Field>
              <Field label="Gasto mín. (R$)"><Input type="number" step="0.01" disabled={!canEdit} value={Number.isFinite(x.min_spent) ? x.min_spent : ''} onChange={(e) => setTier(i, { min_spent: n(e.target.value) })} /></Field>
              <Field label="Intervalo até (dias)"><Input type="number" disabled={!canEdit} value={x.max_avg_gap_days ?? ''} onChange={(e) => setTier(i, { max_avg_gap_days: nOrNull(e.target.value) })} /></Field>
              <Field label="Cliente há (dias)"><Input type="number" disabled={!canEdit} value={x.min_days_customer ?? ''} onChange={(e) => setTier(i, { min_days_customer: nOrNull(e.target.value) })} /></Field>
              {canEdit && <IconButton label={`Remover ${x.name || 'categoria'}`} icon={Trash2} onClick={() => setS({ ...s, vip_tiers: s.vip_tiers.filter((_, j) => j !== i) })} />}
            </div>))}
        </div>
      </Card>
      {canEdit && <div className="flex flex-wrap items-center gap-2">
        <Button disabled={!!error} onClick={() => void save()} data-testid="crm-set-save">Salvar critérios</Button>
        <Button variant="ghost" onClick={() => { setS(structuredClone(DEFAULT_SETTINGS)); setWindows(DEFAULT_SETTINGS.recovery_windows.join(', ')) }}>Voltar ao padrão</Button>
        {error && <span className="text-sm text-danger-700" data-testid="crm-set-error">{error}</span>}
      </div>}
      <p className="text-xs text-stone-500">Os critérios só mudam a classificação exibida; nenhum dado de cliente ou pedido é alterado.</p>
    </div>
  )
}
