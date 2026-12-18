// ORDENA Insight — centro de monitoramento da operação (Radar). Só lê dados reais da própria loja (RLS);
// não grava nada, não usa IA e não cria tabela: as regras ficam em lib/radar.ts.
import { Link } from 'react-router-dom'
import { ClipboardCheck, Clock3, ImageOff, Lock, PackageX, Pencil, Radar as RadarIcon, RefreshCw, Trophy } from 'lucide-react'
import { useTenant } from '@/lib/tenant'
import { money, ORDER_STATUS } from '@/lib/format'
import { Badge, Button, ButtonLink, Card, cn, LoadError, PageHeader, PageSkeleton, StaleDataAlert } from '@/components/ui'
import { AlertList, AllClear, Indicator, LevelBadge } from '@/components/Radar'
import { useRadar } from '@/lib/useRadar'
import { MISSING_LABEL, UNAVAILABLE_LABEL, type LateOrder, type ProductIssue } from '@/lib/radar'

const hhmm = (d: Date) => d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

function lateText(o: LateOrder): string {
  if (o.reason === 'estimate') return `Atrasado ${o.lateBy} min · previsto ${o.estimate} min`
  if (o.reason === 'confirmation') return `Aguardando confirmação há ${o.minutes} min`
  return `Em andamento há ${o.minutes >= 60 ? `${Math.floor(o.minutes / 60)} h ${String(o.minutes % 60).padStart(2, '0')}` : `${o.minutes} min`} · sem tempo estimado configurado`
}

export default function Insight() {
  const t = useTenant()
  const base = `/app/${t.tenant.slug}`
  const r = useRadar()
  const canEditProducts = t.can('products.edit')

  if (!t.hasPermission('dashboard.view')) {
    return <div><PageHeader title="ORDENA Insight" /><p className="text-sm text-stone-600">Seu perfil não tem acesso ao Radar da loja.</p></div>
  }
  if (!r.canOrders && !r.canProducts) {
    return (
      <div>
        <PageHeader title="ORDENA Insight" />
        <p className="flex items-center gap-2 text-sm text-stone-600"><Lock className="size-4" aria-hidden />O Radar usa os pedidos e o cardápio, e seu perfil ou plano não libera nenhum dos dois.</p>
      </div>
    )
  }
  if (r.loading && !r.stamp) return <PageSkeleton label="Carregando o Radar…" stats={4} rows={3} />
  if (r.error && !r.stamp) return <LoadError message={r.error} onRetry={r.reload} />

  const late = r.late ?? []
  const issues = r.issues ?? []
  const unavailableNow = issues.filter((i) => i.unavailable === 'sold_out_today' || i.unavailable === 'out_of_stock')
  const incomplete = issues.filter((i) => i.missing.length)
  const scrollTo = (target: 'orders' | 'products') =>
    document.getElementById(target === 'orders' ? 'radar-pedidos' : 'radar-produtos')?.scrollIntoView({ behavior: 'smooth', block: 'start' })

  return (
    <div className="space-y-5">
      <PageHeader title="ORDENA Insight"
        subtitle={<span className="inline-flex items-center gap-1.5"><RadarIcon className="size-4" aria-hidden />Radar da operação{r.stamp && <> · atualizado às {hhmm(r.stamp)}</>}</span>}
        actions={<Button variant="secondary" onClick={() => void r.reload()} aria-label="Atualizar o Radar"><RefreshCw className="size-4" aria-hidden />Atualizar</Button>} />
      {r.error && r.stamp && <StaleDataAlert message={r.error} onRetry={r.reload} />}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {r.canOrders && <Indicator testId="radar-ind-late" label="Pedidos atrasados" value={r.late ? late.length : null}
          tone={late.some((o) => o.level === 'critical') ? 'critical' : late.length ? 'warning' : 'good'}
          hint={late.length ? plural(late.filter((o) => o.level === 'critical').length, 'com prioridade alta', 'com prioridade alta') : 'Fila dentro do tempo'} />}
        {r.canProducts && <Indicator testId="radar-ind-unavailable" label="Indisponíveis agora" value={r.issues ? unavailableNow.length : null}
          tone={unavailableNow.length ? 'warning' : 'good'} hint="Esgotados hoje ou sem estoque" />}
        {r.canProducts && <Indicator testId="radar-ind-incomplete" label="Cadastro incompleto" value={r.issues ? incomplete.length : null}
          tone={incomplete.some((i) => i.level === 'critical') ? 'critical' : incomplete.length ? 'warning' : 'good'}
          hint={`Sem preço, descrição ou foto · de ${r.productsTotal}`} />}
        {r.canOrders && <Indicator testId="radar-ind-revenue" label="Faturamento hoje" value={r.summary ? money(r.summary.revenue) : null}
          hint={r.summary ? `${plural(r.summary.received - r.summary.cancelled, 'pedido válido', 'pedidos válidos')}` : undefined} />}
      </div>

      <Card title={<span className="inline-flex items-center gap-2"><RadarIcon className="size-4 text-brand-600" aria-hidden />ORDENA Radar</span>}>
        <AlertList alerts={r.alerts} base={base} onSelect={scrollTo} />
      </Card>

      <div className="grid gap-5 lg:grid-cols-2">
        {r.canOrders && (
          <section id="radar-pedidos" className="scroll-mt-4">
            <Card title={<span className="inline-flex items-center gap-2"><Clock3 className="size-4" aria-hidden />Pedidos atrasados</span>}
              actions={<Link to={`${base}/pedidos`} className="text-sm underline">Abrir a fila</Link>}>
              {!late.length ? <AllClear>Nenhum pedido passou do tempo configurado.</AllClear> : (
                <ul className="divide-y divide-stone-100" aria-label="Pedidos atrasados">
                  {late.map((o) => (
                    <li key={o.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5" data-testid="radar-late-order">
                      <div className="min-w-0 flex-1">
                        <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-ink">Pedido #{o.number}
                          <Badge tone={ORDER_STATUS[o.status]?.tone}>{ORDER_STATUS[o.status]?.label ?? o.status}</Badge><LevelBadge level={o.level} /></p>
                        <p className={cn('text-xs', o.level === 'critical' ? 'font-medium text-danger-700' : 'text-warning-800')}>{lateText(o)}</p>
                      </div>
                      <ButtonLink variant="secondary" className="min-h-11" to={`${base}/pedidos?pedido=${o.id}`} aria-label={`Abrir o pedido #${o.number}`}>Abrir</ButtonLink>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </section>
        )}
        {r.canProducts && (
          <section id="radar-produtos" className="scroll-mt-4">
            <Card title={<span className="inline-flex items-center gap-2"><PackageX className="size-4" aria-hidden />Produtos com atenção</span>}
              actions={<Link to={`${base}/cardapio`} className="text-sm underline">Abrir o cardápio</Link>}>
              {!issues.length ? <AllClear>Todos os produtos ativos têm preço, descrição e foto, e estão disponíveis.</AllClear> : (
                <ProductList items={issues} base={base} canEdit={canEditProducts} />
              )}
            </Card>
          </section>
        )}
      </div>

      {r.canOrders && r.summary && (
        <Card title={<span className="inline-flex items-center gap-2"><ClipboardCheck className="size-4" aria-hidden />Resumo de hoje</span>}
          actions={<Link to={`${base}/resumo`} className="text-sm underline">Resumo do dia e fechamento</Link>}>
          <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4" data-testid="radar-day">
            <div><dt className="text-xs text-stone-500">Pedidos recebidos</dt><dd className="tabular text-xl font-semibold text-ink" data-testid="radar-day-received">{r.summary.received}</dd>
              {r.summary.cancelled > 0 && <dd className="text-xs text-stone-500">{plural(r.summary.cancelled, 'cancelado', 'cancelados')}</dd>}</div>
            <div><dt className="text-xs text-stone-500">Concluídos</dt><dd className="tabular text-xl font-semibold text-ink" data-testid="radar-day-completed">{r.summary.completed}</dd>
              {r.summary.open > 0 && <dd className="text-xs text-stone-500">{plural(r.summary.open, 'em andamento', 'em andamento')}</dd>}</div>
            <div><dt className="text-xs text-stone-500">Faturamento registrado</dt><dd className="tabular text-xl font-semibold text-ink" data-testid="radar-day-revenue">{money(r.summary.revenue)}</dd>
              <dd className="text-xs text-stone-500">Pedidos não cancelados{r.summary.avgTicket ? ` · ticket médio ${money(r.summary.avgTicket)}` : ''}</dd></div>
            <div><dt className="flex items-center gap-1 text-xs text-stone-500"><Trophy className="size-3.5" aria-hidden />Mais vendido</dt>
              {r.summary.top ? <>
                <dd className="truncate text-base font-semibold text-ink" data-testid="radar-day-top" title={r.summary.top.name}>{r.summary.top.name}</dd>
                <dd className="text-xs text-stone-500">{plural(r.summary.top.quantity, 'unidade', 'unidades')}{r.summary.top.tied.length ? ` · empatado com ${r.summary.top.tied.join(', ')}` : ''}</dd>
              </> : <dd className="text-sm text-stone-500" data-testid="radar-day-top">Ainda sem dados suficientes (mínimo de 3 pedidos no dia).</dd>}</div>
          </dl>
        </Card>
      )}
      <p className="text-xs text-stone-500">Os pedidos se atualizam sozinhos; o cardápio é conferido a cada minuto. O atraso usa o tempo estimado das Configurações
        (e das regiões de entrega), o mesmo da fila de Pedidos.</p>
    </div>
  )
}

function ProductList({ items, base, canEdit }: { items: ProductIssue[]; base: string; canEdit: boolean }) {
  return (
    <ul className="divide-y divide-stone-100" aria-label="Produtos com atenção">
      {items.map((p) => (
        <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5" data-testid="radar-product">
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold text-ink" title={p.name}>{p.name}</p>
            <p className="mt-0.5 flex flex-wrap items-center gap-1.5">
              <LevelBadge level={p.level} />
              {p.unavailable && <Badge tone={p.unavailable === 'inactive' ? 'stone' : 'amber'}>{UNAVAILABLE_LABEL[p.unavailable]}</Badge>}
              {p.missing.map((m) => <Badge key={m} tone={m === 'price' ? 'red' : 'stone'}>{m === 'image' && <ImageOff className="size-3" aria-hidden />}{MISSING_LABEL[m]}</Badge>)}
            </p>
          </div>
          {canEdit && <ButtonLink variant="secondary" className="min-h-11" to={`${base}/cardapio?produto=${p.id}`} aria-label={`Editar ${p.name}`}>
            <Pencil className="size-4" aria-hidden />Editar</ButtonLink>}
        </li>
      ))}
    </ul>
  )
}
