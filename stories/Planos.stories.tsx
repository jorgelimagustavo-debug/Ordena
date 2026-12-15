import type { ReactNode } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { HeartHandshake } from 'lucide-react'
import { Button, Card, useToast } from '@/components/ui'
import { ActionProvider, FeatureGate, LimitMeter, LockedFeature, useAction } from '@/components/gates'
import { TenantProvider, type TenantScenario } from '@/lib/tenant'
import type { Theme } from '../.storybook/frames'
import { respostaBanco } from './exemplos'

/**
 * Bloqueios por plano e por permissão (src/components/gates.tsx), com plano, limites e permissões de exemplo
 * (parameters.tenant → .storybook/mocks/tenant.tsx). Nada consulta o banco: o motor real de planos continua
 * sendo o servidor (RPCs e RLS); aqui só se vê como a tela reage a cada resposta.
 */
const meta = { title: 'Planos e permissões' } satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

/** As peças de plano foram feitas para o painel (fundo "paper"). No noturno elas aparecem sobre uma superfície
 *  "paper", com a nota abaixo, em vez de serem redesenhadas: o app não mostra bloqueio de plano nas telas noturnas. */
function Moldura({ tema, children }: { tema: Theme; children: ReactNode }) {
  if (tema === 'claro') return <div className="p-4 sm:p-6">{children}</div>
  if (tema === 'escuro') return <>{children}</>
  return (
    <div className="grid gap-3">
      <div className="rounded-sheet bg-paper p-4 text-ink sm:p-6">{children}</div>
      <p className="text-sm text-night-muted">No app, bloqueios de plano só aparecem no painel (claro) e no MASTER (escuro); as telas noturnas
        (home e descoberta) são do cliente final e não exibem bloqueio. Por isso a peça é mostrada sobre "paper", sem redesenho.</p>
    </div>
  )
}
const em = (tema: Theme, tenant: TenantScenario, render: () => ReactNode, name: string): Story =>
  ({ name, parameters: { theme: tema, tenant, route: '/app/loja-exemplo/crm' }, render: () => <Moldura tema={tema}>{render()}</Moldura> })

const Crm = () => (
  <FeatureGate feature="crm" permission="crm.view">
    <Card title="CRM e segmentos"><p className="flex items-center gap-2 text-sm text-stone-600"><HeartHandshake className="size-4" aria-hidden />Conteúdo liberado (exemplo).</p></Card>
  </FeatureGate>
)

const LIBERADO: TenantScenario = { features: { crm: true }, permissions: ['crm.view', 'subscription.view'] }
const BLOQUEADO: TenantScenario = { features: { crm: false }, permissions: ['crm.view', 'subscription.view'] }
const SEM_ASSINATURA: TenantScenario = { features: { crm: false }, source: 'no_valid_subscription', permissions: ['crm.view', 'subscription.view'] }
const SEM_PERMISSAO: TenantScenario = { features: { crm: true }, permissions: [] }

export const Liberado: Story = em('claro', LIBERADO, () => <Crm />, 'Recurso liberado')
export const CarregandoPlano: Story = em('claro', { ...LIBERADO, loading: true }, () => (
  <div className="grid gap-2"><Crm /><p className="text-sm text-stone-500">Enquanto o plano carrega, o FeatureGate não mostra nada (evita piscar o bloqueio).</p></div>
), 'Carregando o plano')

export const BloqueadoClaro: Story = em('claro', BLOQUEADO, () => <Crm />, 'Bloqueado pelo plano — claro')
export const BloqueadoEscuro: Story = em('escuro', BLOQUEADO, () => <Crm />, 'Bloqueado pelo plano — escuro')
export const BloqueadoNoturno: Story = em('noturno', BLOQUEADO, () => <Crm />, 'Bloqueado pelo plano — noturno')

export const SemAssinaturaClaro: Story = em('claro', SEM_ASSINATURA, () => <Crm />, 'Assinatura inativa — claro')
export const SemAssinaturaEscuro: Story = em('escuro', SEM_ASSINATURA, () => <Crm />, 'Assinatura inativa — escuro')
export const SemAssinaturaNoturno: Story = em('noturno', SEM_ASSINATURA, () => <Crm />, 'Assinatura inativa — noturno')

export const SemPermissaoClaro: Story = em('claro', SEM_PERMISSAO, () => <Crm />, 'Sem permissão do perfil — claro')
export const SemPermissaoEscuro: Story = em('escuro', SEM_PERMISSAO, () => <Crm />, 'Sem permissão do perfil — escuro')
export const SemPermissaoNoturno: Story = em('noturno', SEM_PERMISSAO, () => <Crm />, 'Sem permissão do perfil — noturno')

/** Sem a permissão subscription.view (ex.: funcionário), o bloqueio não oferece o botão de upgrade. */
export const BloqueadoSemUpgrade: Story = em('claro', { features: { crm: false }, permissions: [] }, () => <LockedFeature feature="crm" />, 'Bloqueado, perfil sem acesso à assinatura')

const LIMITES: TenantScenario = { limits: { products_max: { max: 50, used: 12 }, staff_max: { max: 5, used: 4 } } }
/** Cada medidor recebe o seu próprio cenário (TenantProvider aninhado) para mostrar as 4 faixas lado a lado. */
const Medidor = ({ max, used, chave = 'products_max' }: { max: number | null; used: number; chave?: string }) => (
  <TenantProvider scenario={{ limits: { [chave]: { max, used } } }}><LimitMeter limitKey={chave} /></TenantProvider>
)
const Medidores = () => (
  <Card title="Uso do plano">
    <div className="grid gap-4 sm:grid-cols-2">
      <Medidor max={50} used={12} />
      <Medidor max={5} used={4} chave="staff_max" />
      <Medidor max={50} used={50} />
      <Medidor max={null} used={230} />
    </div>
    <p className="mt-4 text-xs text-stone-500">Verde abaixo de 80%, âmbar a partir de 80% e vermelho em 100%; "∞" quando o plano não tem limite. Limite desativado no plano não aparece.</p>
  </Card>
)

export const LimitesClaro: Story = em('claro', LIMITES, () => <Medidores />, 'Limites do plano — claro')
export const LimitesEscuro: Story = em('escuro', LIMITES, () => <Medidores />, 'Limites do plano — escuro')
export const LimitesNoturno: Story = em('noturno', LIMITES, () => <Medidores />, 'Limites do plano — noturno')

function Acoes() {
  const run = useAction()
  const toast = useToast()
  return (
    <Card title="Ações que passam pelo motor de planos">
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => run(respostaBanco({ error: { code: 'P0402', message: 'Seu plano permite até 50 produtos.',
          details: JSON.stringify({ code: 'limit_reached', limit: 'products_max', current: 50, max: 50, suggested_plan: 'pro' }), hint: 'Faça upgrade para cadastrar mais produtos.' } }))}>
          Cadastrar produto (limite atingido)
        </Button>
        <Button variant="secondary" onClick={() => run(respostaBanco({ error: { code: 'P0403', message: 'O CRM pertence a outro plano.',
          details: JSON.stringify({ code: 'feature_locked', feature: 'crm', suggested_plan: 'pro' }) } }))}>
          Abrir CRM (recurso de outro plano)
        </Button>
        <Button variant="secondary" onClick={() => run(respostaBanco({ data: { ok: true } }), 'Produto salvo (exemplo, nada foi gravado)')}>Ação permitida</Button>
        <Button variant="ghost" onClick={() => run(respostaBanco({ error: { message: 'Não foi possível salvar.' } })).then(() => toast('Erro comum vira toast', 'info'))}>Erro comum</Button>
      </div>
    </Card>
  )
}
const acao = (tema: Theme): Story => ({
  ...em(tema, LIMITES, () => <ActionProvider upgradePath="/app/loja-exemplo/assinatura"><Acoes /></ActionProvider>, ''),
  name: `Ação bloqueada (P0402/P0403) — ${tema}`,
  play: async ({ canvas, userEvent }) => { await userEvent.click(await canvas.findByRole('button', { name: 'Cadastrar produto (limite atingido)' })) },
})
export const AcaoClaro: Story = acao('claro')
export const AcaoEscuro: Story = acao('escuro')
export const AcaoNoturno: Story = acao('noturno')
