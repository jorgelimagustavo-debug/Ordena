import { useState } from 'react'
import { supabase } from '@/lib/supabase'
import { useTenant } from '@/lib/tenant'
import { useData } from '@/lib/useData'
import { FULFILLMENT, money, paymentLabel } from '@/lib/format'
import { lastDays } from '@/lib/shiftReport'
import { Card, Input, LoadError, PageHeader, SkeletonList, Stat } from '@/components/ui'
import { FeatureGate, LockedFeature } from '@/components/gates'

interface Rep { orders: number; cancelled: number; sales: number; avg_ticket: number; received: number; by_day: { day: string; orders: number; sales: number }[]
  advanced_available: boolean; by_product: { name: string; qty: number; sales: number }[] | null; by_category: { name: string; sales: number }[] | null
  by_payment: { method: string; orders: number; sales: number }[] | null; by_fulfillment: { type: string; orders: number; sales: number }[] | null
  by_hour: { hour: number; orders: number }[] | null }

function Bars({ rows }: { rows: { label: string; value: number; display: string }[] }) {
  const max = Math.max(1, ...rows.map((r) => r.value))
  return <ul className="space-y-1.5 text-sm">{rows.map((r) => (
    <li key={r.label} className="grid grid-cols-[minmax(0,10rem)_1fr_auto] items-center gap-2"><span className="truncate">{r.label}</span>
      <span className="h-2 rounded bg-brand-500" style={{ width: `${(r.value / max) * 100}%` }} /><span className="tabular text-xs">{r.display}</span></li>))}</ul>
}

export default function Reports() {
  return <FeatureGate permission="reports.view"><Inner /></FeatureGate>
}

function Inner() {
  const t = useTenant()
  const tid = t.tenant.tenant_id
  // Período padrão: últimos 30 dias no fuso da loja (o servidor compara as datas no mesmo fuso).
  const tzq = useData<{ timezone: string | null }>(() => supabase.from('tenants').select('timezone').eq('id', tid).single(), [tid])
  const tz = tzq.data?.timezone || 'America/Sao_Paulo'
  const [picked, setPicked] = useState<{ from?: string; to?: string }>({})
  const range = lastDays(30, tz)
  const from = picked.from ?? range.from
  const to = picked.to ?? range.to
  const setFrom = (v: string) => setPicked((p) => ({ ...p, from: v }))
  const setTo = (v: string) => setPicked((p) => ({ ...p, to: v }))
  const { data, loading, error, reload } = useData<Rep>(() => supabase.rpc('report_sales', { p_tenant: t.tenant.tenant_id, p_from: from, p_to: to }), [t.tenant.tenant_id, from, to])
  function csv() {
    if (!data) return
    const lines = ['dia;pedidos;vendas', ...data.by_day.map((d) => `${d.day};${d.orders};${String(d.sales).replace('.', ',')}`)]
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['﻿' + lines.join('\n')], { type: 'text/csv' }))
    a.download = `vendas_${from}_${to}.csv`; a.click()
  }
  return (
    <div className="space-y-5">
      <PageHeader title="Relatórios" actions={<>
        <Input aria-label="De" type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-40" />
        <Input aria-label="Até" type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-40" />
        <button onClick={csv} className="rounded-control border border-stone-300 bg-white px-3 py-2 text-sm">Exportar CSV</button></>} />
      {error && !data ? <LoadError message={error} onRetry={reload} /> : loading || !data ? <SkeletonList rows={4} label="Carregando relatório…" /> : <>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Stat label="Pedidos" value={data.orders} hint={`${data.cancelled} cancelados`} />
          <Stat label="Vendas" value={money(data.sales)} />
          <Stat label="Ticket médio" value={money(data.avg_ticket)} />
          <Stat label="Recebido de pedidos" value={money(data.received)} hint="Pagamentos confirmados" />
        </div>
        <Card title="Vendas por dia"><Bars rows={data.by_day.map((d) => ({ label: new Date(d.day + 'T12:00').toLocaleDateString('pt-BR'), value: Number(d.sales), display: `${money(d.sales)} · ${d.orders}` }))} /></Card>
        {!data.advanced_available ? (t.hasFeature('advanced_reports') ? null : <LockedFeature feature="advanced_reports" />) : (
          <div className="grid gap-5 lg:grid-cols-2">
            <Card title="Produtos mais vendidos"><Bars rows={(data.by_product ?? []).map((p) => ({ label: p.name, value: Number(p.sales), display: `${p.qty} un · ${money(p.sales)}` }))} /></Card>
            <Card title="Por categoria"><Bars rows={(data.by_category ?? []).map((p) => ({ label: p.name, value: Number(p.sales), display: money(p.sales) }))} /></Card>
            <Card title="Por forma de pagamento"><Bars rows={(data.by_payment ?? []).map((p) => ({ label: paymentLabel(p.method), value: Number(p.sales), display: `${p.orders} · ${money(p.sales)}` }))} /></Card>
            <Card title="Entrega x retirada"><Bars rows={(data.by_fulfillment ?? []).map((p) => ({ label: FULFILLMENT[p.type] ?? p.type, value: Number(p.sales), display: `${p.orders} · ${money(p.sales)}` }))} /></Card>
            <Card title="Pedidos por horário" className="lg:col-span-2"><Bars rows={(data.by_hour ?? []).map((h) => ({ label: `${h.hour}h`, value: h.orders, display: String(h.orders) }))} /></Card>
          </div>
        )}
      </>}
    </div>
  )
}
