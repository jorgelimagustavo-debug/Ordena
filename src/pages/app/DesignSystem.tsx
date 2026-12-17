import { useEffect, useState } from 'react'
import { AlertTriangle, Check, Copy, Info, Pencil, Plus, Printer, Search, Trash2, XCircle } from 'lucide-react'
import { Alert, Badge, Button, ButtonLink, Card, Checkbox, confirmAction, Empty, Field, IconButton, Input, Menu, Modal, PageHeader,
  SegmentedControl, Select, Skeleton, SkeletonList, Spinner, Stat, Table, Textarea, cn, useToast } from '@/components/ui'
import { Logo, LogoMark } from '@/components/Logo'
import { Bike, ClipboardList, MessageCircle, ShoppingBag, Store, Zap } from 'lucide-react'
import { CategoryTile, ComandaEdge, Eyebrow, NightButton, OpenStatus, SectionHeader, Steps, BenefitStrip } from '@/components/discovery/night'
import { SEGMENT_ORDER, segmentLabel } from '@/lib/discovery'

/*
 * Referência interna do ORDENA Design System.
 * Rota: /app/<loja>/design-system — fora do menu, sem consultas ao banco e sem dados reais:
 * todo conteúdo aqui é rótulo de exemplo estático.
 */

const BRAND = [
  { name: 'Grafite', token: 'ink', hex: '#1C1917', cls: 'bg-ink', use: 'Texto principal, botão primário do painel' },
  { name: 'Laranja', token: 'brand-600', hex: '#EA580C', cls: 'bg-brand-600', use: 'Destaques e CTAs públicos, foco' },
  { name: 'Papel', token: 'paper', hex: '#FAFAF9', cls: 'bg-paper', use: 'Fundo das páginas' },
]
const SURFACE = [
  { token: 'surface', cls: 'bg-surface', use: 'Cartões e campos' },
  { token: 'line', cls: 'bg-line', use: 'Divisórias e borda de cartões' },
  { token: 'line-strong', cls: 'bg-line-strong', use: 'Borda de campos (3,3:1)' },
  { token: 'muted', cls: 'bg-muted', use: 'Texto secundário' },
]
const STATES = [
  { token: 'success', label: 'Sucesso', icon: Check, soft: 'bg-success-50 border-success-200 text-success-700', solid: 'bg-success-600' },
  { token: 'warning', label: 'Aviso', icon: AlertTriangle, soft: 'bg-warning-50 border-warning-200 text-warning-800', solid: 'bg-warning-600' },
  { token: 'danger', label: 'Erro', icon: XCircle, soft: 'bg-danger-50 border-danger-200 text-danger-700', solid: 'bg-danger-600' },
  { token: 'info', label: 'Informação', icon: Info, soft: 'bg-info-50 border-info-200 text-info-700', solid: 'bg-info-600' },
]
const TYPE = [
  { cls: 'text-display font-extrabold', name: 'display', spec: '36/40 · 800' },
  { cls: 'text-h1 font-bold', name: 'h1', spec: '24/30 · 700' },
  { cls: 'text-h2 font-semibold', name: 'h2', spec: '18/25 · 600' },
  { cls: 'text-h3 font-semibold', name: 'h3', spec: '15/21 · 600' },
  { cls: 'text-body', name: 'body', spec: '14/21 · 400' },
  { cls: 'text-caption text-muted', name: 'caption', spec: '12/16 · 400' },
]
const WEIGHTS = [
  { w: 400, cls: 'font-normal' }, { w: 500, cls: 'font-medium' }, { w: 600, cls: 'font-semibold' },
  { w: 700, cls: 'font-bold' }, { w: 800, cls: 'font-extrabold' },
]
const RADII = [
  { token: 'rounded-control', px: '8 px', use: 'Botões e campos' },
  { token: 'rounded-card', px: '12 px', use: 'Cartões' },
  { token: 'rounded-sheet', px: '16 px', use: 'Modais e folhas' },
  { token: 'rounded-full', px: 'pill', use: 'Selos e chips' },
]
const SHADOWS = [
  { token: 'shadow-e1', use: 'Apoio' }, { token: 'shadow-e2', use: 'Flutuante (menu, toast)' }, { token: 'shadow-e3', use: 'Modal' },
]
const NIGHT = [
  { token: 'night-950', hex: '#0C0A09', use: 'Fundo da página' },
  { token: 'night-900', hex: '#141110', use: 'Faixas e seções' },
  { token: 'night-800', hex: '#1C1816', use: 'Cartões' },
  { token: 'night-700', hex: '#272220', use: 'Chips e ícones' },
  { token: 'night-line', hex: '#3A332E', use: 'Bordas decorativas' },
  { token: 'night-line-strong', hex: '#6F6660', use: 'Borda de campo (≥ 3:1)' },
  { token: 'night-text', hex: '#FAFAF9', use: 'Texto principal' },
  { token: 'night-muted', hex: '#A8A29E', use: 'Texto secundário (≥ 7:1)' },
]
const BADGES = ['stone', 'green', 'amber', 'red', 'sky', 'violet', 'orange'] as const

function Section({ title, children, note }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3">
      <div>
        <h2 className="text-h2 font-semibold text-ink">{title}</h2>
        {note && <p className="text-caption text-muted">{note}</p>}
      </div>
      {children}
    </section>
  )
}

export default function DesignSystem() {
  const toast = useToast()
  const [modal, setModal] = useState(false)
  const [check, setCheck] = useState(true)
  const [seg, setSeg] = useState<'dia' | 'turno'>('dia')
  const [alertOpen, setAlertOpen] = useState(true)
  const [answer, setAnswer] = useState('—')
  useEffect(() => { document.title = 'Design System · ORDENA' }, [])

  return (
    <div className="space-y-10">
      <PageHeader title="ORDENA Design System" subtitle="Referência interna de tokens e componentes. Conteúdo apenas ilustrativo, sem dados da loja." />

      <Section title="Marca" note="Cores oficiais — não alterar. O logotipo usa Plus Jakarta Sans 800 (tracking −4%).">
        <div className="grid gap-3 sm:grid-cols-3">
          {BRAND.map((c) => (
            <div key={c.token} className="overflow-hidden rounded-card border border-line bg-surface">
              <div className={cn('h-16 border-b border-line', c.cls)} />
              <div className="p-3 text-sm">
                <p className="font-semibold">{c.name} <span className="font-mono text-xs text-muted">{c.hex}</span></p>
                <p className="text-caption text-muted"><code>{c.token}</code> · {c.use}</p>
              </div>
            </div>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-6 rounded-card border border-line bg-surface p-4">
          <Logo />
          <LogoMark />
          <span className="rounded-control bg-ink p-3"><Logo tone="dark" /></span>
        </div>
      </Section>

      <Section title="Tema noturno (home pública e descoberta)" note="Só na home e na descoberta de lojas; cardápio das lojas e painéis continuam claros. Contraste testado em contrast.test.ts. CTA laranja com texto branco apenas em texto grande (≥ 19 px, negrito).">
        <div className="overflow-hidden rounded-sheet bg-night-950 text-night-text">
          <div className="space-y-6 p-5 sm:p-6">
            <div className="grid gap-2 sm:grid-cols-4">
              {NIGHT.map((c) => (
                <div key={c.token} className="flex items-center gap-2.5 rounded-card border border-night-line bg-night-900 p-2.5">
                  <span className={cn('size-8 shrink-0 rounded-control ring-1 ring-night-line')} style={{ background: `var(--color-${c.token})` }} />
                  <span className="text-xs"><code className="font-semibold">{c.token}</code> <span className="font-mono text-night-muted">{c.hex}</span><br /><span className="text-night-muted">{c.use}</span></span>
                </div>
              ))}
            </div>
            <div className="space-y-3">
              <Eyebrow icon={Zap}>Cardápio digital</Eyebrow>
              <p className="max-w-xl text-3xl font-extrabold leading-tight tracking-tight sm:text-4xl">Título em Manrope 800 com a palavra-chave em <span className="text-brand-500">laranja</span></p>
              <p className="max-w-lg text-night-soft">Texto de apoio em night-soft. Secundário em <span className="text-night-muted">night-muted</span>.</p>
              <div className="flex flex-wrap items-center gap-3"><NightButton>Ação principal</NightButton><NightButton variant="secondary">Secundária</NightButton><NightButton variant="ghost">Discreta</NightButton></div>
            </div>
            <SectionHeader title="Categorias" action={{ label: 'Ver todas', to: '#' }} />
            <div className="-mx-5 flex snap-x gap-3 overflow-x-auto px-5 pb-1 sm:mx-0 sm:px-0">
              {SEGMENT_ORDER.map((sg) => <CategoryTile key={sg} segment={sg} label={segmentLabel(sg, true)} />)}
              <CategoryTile segment="todas" label="Todas" selected />
            </div>
            <div className="flex flex-wrap gap-6"><OpenStatus open /><OpenStatus open={false} /></div>
            <BenefitStrip items={[{ icon: ClipboardList, title: 'Pedido rápido e fácil' }, { icon: Store, title: 'Lojas da sua região' }, { icon: MessageCircle, title: 'Finalização pelo WhatsApp' }]} />
            <div className="rounded-sheet border border-night-line bg-night-800">
              <div className="p-5"><Steps steps={[{ icon: Store, title: 'Escolha a loja', text: 'Veja o cardápio.' }, { icon: ShoppingBag, title: 'Monte o pedido', text: 'Revise os itens.' }, { icon: Bike, title: 'Envie pelo WhatsApp', text: 'A loja confirma.' }]} /></div>
            </div>
            <div><div className="rounded-t-card bg-night-800 p-4 text-sm text-night-soft">Borda da comanda (motivo gráfico da marca)</div><ComandaEdge /></div>
          </div>
        </div>
      </Section>

      <Section title="Superfícies e linhas">
        <div className="grid gap-3 sm:grid-cols-4">
          {SURFACE.map((c) => (
            <div key={c.token} className="flex items-center gap-3 rounded-card border border-line bg-surface p-3">
              <span className={cn('size-8 shrink-0 rounded-control border border-line', c.cls)} />
              <span className="text-sm"><code className="font-semibold">{c.token}</code><br /><span className="text-caption text-muted">{c.use}</span></span>
            </div>
          ))}
        </div>
      </Section>

      <Section title="Estados" note="Use estes nomes no lugar de emerald/amber/red/sky avulsos.">
        <div className="grid gap-3 sm:grid-cols-2">
          {STATES.map((s) => (
            <div key={s.token} className={cn('flex items-start gap-3 rounded-card border p-3 text-sm', s.soft)}>
              <s.icon className="mt-0.5 size-4 shrink-0" aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="font-semibold">{s.label} <code className="text-xs font-normal">{s.token}-50 / 200 / 600 / 700</code></p>
                <p className="text-caption">Mensagem de exemplo para este estado.</p>
              </div>
              <span className={cn('size-6 shrink-0 rounded-full', s.solid)} aria-hidden />
            </div>
          ))}
        </div>
      </Section>

      <Section title="Tipografia" note="Manrope, hospedada no próprio site. Pesos 400, 500, 600, 700 e 800.">
        <div className="divide-y divide-line rounded-card border border-line bg-surface">
          {TYPE.map((t) => (
            <div key={t.name} className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-3">
              <span className={cn('text-ink', t.cls)}>Pedido pronto para entrega</span>
              <code className="text-xs text-muted">text-{t.name} · {t.spec}</code>
            </div>
          ))}
        </div>
        <div className="flex flex-wrap gap-x-6 gap-y-2 rounded-card border border-line bg-surface p-4 text-lg">
          {WEIGHTS.map((w) => <span key={w.w} className={w.cls}>Manrope {w.w}</span>)}
        </div>
      </Section>

      <Section title="Raios e elevação">
        <div className="grid gap-3 sm:grid-cols-4">
          {RADII.map((r) => (
            <div key={r.token} className="space-y-2 text-sm">
              <div className={cn('h-14 border-2 border-ink bg-surface', r.token)} />
              <p><code className="font-semibold">{r.token}</code> · {r.px}<br /><span className="text-caption text-muted">{r.use}</span></p>
            </div>
          ))}
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          {SHADOWS.map((s) => (
            <div key={s.token} className={cn('rounded-card bg-surface p-4 text-sm', s.token)}>
              <code className="font-semibold">{s.token}</code><p className="text-caption text-muted">{s.use}</p>
            </div>
          ))}
        </div>
      </Section>

      <Section title="Foco e campos" note="Navegue com Tab: todo controle mostra contorno laranja de 2 px. Bordas de campos com contraste ≥ 3:1.">
        <div className="grid gap-4 rounded-card border border-line bg-surface p-4 sm:grid-cols-2">
          <Field label="Campo de texto" hint="Texto de ajuda"><Input placeholder="Digite algo" /></Field>
          <Field label="Seleção"><Select defaultValue="a"><option value="a">Opção A</option><option value="b">Opção B</option></Select></Field>
          <Field label="Campo com erro" error="Mensagem de erro de exemplo"><Input defaultValue="valor inválido" aria-invalid /></Field>
          <Field label="Desabilitado"><Input disabled value="Somente leitura" readOnly /></Field>
          <div className="sm:col-span-2"><Field label="Texto longo"><Textarea placeholder="Observações" /></Field></div>
          <Checkbox label="Caixa de seleção" checked={check} onChange={setCheck} />
        </div>
      </Section>

      <Section title="Botões" note="Painel: primário grafite. Páginas públicas: CTA laranja (bg-brand-600).">
        <div className="flex flex-wrap items-center gap-2 rounded-card border border-line bg-surface p-4">
          <Button>Primário</Button>
          <Button variant="secondary">Secundário</Button>
          <Button variant="ghost">Discreto</Button>
          <Button variant="danger">Perigo</Button>
          <Button loading>Salvando</Button>
          <Button disabled>Desabilitado</Button>
          <button type="button" className="rounded-control bg-brand-600 px-3.5 py-2 text-sm font-semibold text-white hover:bg-brand-700">CTA público</button>
        </div>
        <div className="flex flex-wrap items-center gap-2 rounded-card border border-line bg-surface p-4">
          <IconButton label="Imprimir (exemplo)" icon={Printer} variant="secondary" />
          <IconButton label="Editar (exemplo)" icon={Pencil} />
          <ButtonLink to="." variant="secondary">Link com cara de botão</ButtonLink>
          <SegmentedControl label="Período (exemplo)" value={seg} onChange={setSeg} options={[{ value: 'dia', label: 'Dia inteiro' }, { value: 'turno', label: 'Turno' }]} />
          <Menu label="Mais ações (exemplo)" items={[
            { label: 'Duplicar', icon: Copy, onSelect: () => toast('Duplicar (exemplo)', 'info') },
            { label: 'Editar', icon: Pencil, onSelect: () => toast('Editar (exemplo)', 'info') },
            { label: 'Excluir', icon: Trash2, danger: true, onSelect: () => toast('Excluir (exemplo)', 'warning') },
          ]} />
          <Menu label="Ações (exemplo)" trigger={<>Ações</>} align="start" items={[{ label: 'Opção A', onSelect: () => {} }, { label: 'Opção indisponível', disabled: true, onSelect: () => {} }]} />
        </div>
      </Section>

      <Section title="Selos, cartões e números">
        <div className="flex flex-wrap gap-2">{BADGES.map((b) => <Badge key={b} tone={b}>{b}</Badge>)}</div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Stat label="Indicador" value="—" hint="Valor ilustrativo" />
          <Card title="Cartão com título" actions={<Button variant="ghost" className="px-2 py-1">Ação</Button>}>
            <p className="text-sm text-muted">Conteúdo do cartão.</p>
          </Card>
          <Empty title="Nada por aqui ainda" icon={Search} action={<Button variant="secondary"><Plus className="size-4" />Criar o primeiro</Button>}>Explique o que aparece aqui e como começar.</Empty>
        </div>
        <Table head={['Coluna', 'Coluna', 'Valor']}>
          <tr><td className="px-3 py-2">Linha de exemplo</td><td className="px-3 py-2">—</td><td className="tabular px-3 py-2">—</td></tr>
        </Table>
      </Section>

      <Section title="Avisos" note="Dentro da página. Com fechamento, o botão “Fechar aviso” fica sempre visível.">
        <div className="space-y-2">
          {alertOpen
            ? <Alert tone="warning" title="Aviso de exemplo" onClose={() => setAlertOpen(false)}>Este aviso pode ser fechado.</Alert>
            : <Button variant="ghost" onClick={() => setAlertOpen(true)}>Mostrar o aviso de novo</Button>}
          <Alert tone="success">Tudo certo (exemplo).</Alert>
          <Alert tone="info" title="Informação">Texto de apoio (exemplo).</Alert>
          <Alert tone="danger" title="Algo deu errado">Mensagem de erro de exemplo.</Alert>
        </div>
      </Section>

      <Section title="Retorno ao usuário" note="Toasts com botão de fechar; diálogos prendem o foco (Tab), fecham com Esc e devolvem o foco a quem abriu.">
        <div className="flex flex-wrap items-center gap-2 rounded-card border border-line bg-surface p-4">
          <Button variant="secondary" onClick={() => toast('Aviso de sucesso de exemplo')}>Toast de sucesso</Button>
          <Button variant="secondary" onClick={() => toast('Aviso de atenção de exemplo', 'warning')}>Toast de atenção</Button>
          <Button variant="secondary" onClick={() => toast('Aviso de erro de exemplo', 'error')}>Toast de erro</Button>
          <Button variant="secondary" onClick={() => setModal(true)}>Abrir modal</Button>
          <Button variant="secondary" onClick={async () => setAnswer(await confirmAction({ title: 'Confirmar exemplo?', message: 'Nada é salvo.', confirmLabel: 'Confirmar' }) ? 'confirmado' : 'cancelado')}>Confirmar</Button>
          <Button variant="danger" onClick={async () => setAnswer(await confirmAction({ title: 'Excluir exemplo?', message: 'Ação destrutiva de exemplo: o foco começa em “Cancelar”.', confirmLabel: 'Excluir', tone: 'danger' }) ? 'confirmado' : 'cancelado')}>Excluir</Button>
          <span className="text-sm text-muted" aria-live="polite">Resposta: <strong data-testid="ds-answer">{answer}</strong></span>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-2 rounded-card border border-line bg-surface p-4">
            <p className="text-caption text-muted">Esqueleto (lista carregando)</p>
            <SkeletonList rows={3} label="Carregando exemplo" />
          </div>
          <div className="space-y-3 rounded-card border border-line bg-surface p-4">
            <p className="text-caption text-muted">Esqueleto (números) e spinner</p>
            <div className="grid grid-cols-2 gap-2"><Skeleton className="h-16" /><Skeleton className="h-16" /></div>
            <Spinner label="Carregando (exemplo)" />
            <Button loading>Salvando</Button>
          </div>
        </div>
      </Section>

      <Modal open={modal} onClose={() => setModal(false)} title="Modal de exemplo"
        footer={<><Button variant="secondary" onClick={() => setModal(false)}>Cancelar</Button><Button onClick={() => setModal(false)}>Confirmar</Button></>}>
        <p className="text-sm text-muted">Conteúdo ilustrativo. Nada é salvo.</p>
        <Field label="Campo dentro do modal"><Input placeholder="Tab circula dentro do diálogo" /></Field>
        {/* Camada 2 (Radix): aviso continua clicável sem fechar o modal; confirmação empilhada por cima. */}
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => toast('Aviso sobre o modal (exemplo)', 'info')}>Mostrar aviso</Button>
          <Button variant="secondary" onClick={async () => setAnswer(await confirmAction({ title: 'Confirmar dentro do modal?', message: 'Nada é salvo.', confirmLabel: 'Confirmar' }) ? 'confirmado' : 'cancelado')}>Confirmação por cima</Button>
        </div>
      </Modal>
    </div>
  )
}
