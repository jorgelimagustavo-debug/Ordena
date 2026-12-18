import type { Meta, StoryObj } from '@storybook/react-vite'
import { AlertList, AllClear, Indicator, LevelBadge } from '@/components/Radar'
import type { RadarAlert } from '@/lib/radar'

/** Peças do ORDENA Radar (ORDENA Insight). Os textos abaixo são só exemplos de apresentação; no app tudo vem dos dados da loja. */
const meta = { title: 'Telas/ORDENA Radar', parameters: { layout: 'padded', route: '/app/exemplo/insight' } } satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

const alerts: RadarAlert[] = [
  { key: 'products-price', level: 'critical', title: '1 produto sem preço', detail: 'Estão visíveis na loja por R$ 0,00.', count: 1, target: 'products' },
  { key: 'orders-late', level: 'warning', title: '2 pedidos atrasados', detail: 'Passaram do tempo configurado para a loja.', count: 2, target: 'orders' },
  { key: 'products-unavailable', level: 'warning', title: '1 produto indisponível agora', detail: 'Esgotados hoje ou com estoque zerado.', count: 1, target: 'products' },
  { key: 'products-image', level: 'info', title: '3 produtos sem foto', detail: 'Produtos com foto chamam mais atenção na vitrine.', count: 3, target: 'products' },
]

export const Indicadores: Story = {
  render: () => (
    <div className="grid max-w-4xl grid-cols-2 gap-3 lg:grid-cols-4">
      <Indicator label="Pedidos atrasados" value={2} tone="warning" hint="0 com prioridade alta" />
      <Indicator label="Indisponíveis agora" value={0} tone="good" hint="Esgotados hoje ou sem estoque" />
      <Indicator label="Cadastro incompleto" value={4} tone="critical" hint="Sem preço, descrição ou foto · de 32" />
      <Indicator label="Faturamento hoje" value={null} hint="Carregando" />
    </div>
  ),
}

export const Alertas: Story = { render: () => <div className="max-w-2xl"><AlertList alerts={alerts} base="/app/exemplo" /></div> }
export const AlertasCompacto: Story = { name: 'Alertas (cartão do Início)', render: () => <div className="max-w-2xl"><AlertList alerts={alerts} base="/app/exemplo" limit={3} /></div> }
export const TudoEmOrdem: Story = { name: 'Tudo em ordem', render: () => <div className="max-w-2xl"><AllClear /></div> }
export const Niveis: Story = {
  name: 'Níveis de prioridade',
  render: () => <div className="flex gap-2"><LevelBadge level="critical" /><LevelBadge level="warning" /><LevelBadge level="info" /></div>,
}
