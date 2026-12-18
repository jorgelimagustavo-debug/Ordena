import type { Meta, StoryObj } from '@storybook/react-vite'
import { BarChart3, Bike, ChefHat, ClipboardList, CreditCard, HeartHandshake, LayoutDashboard, LogOut, Package, Route, Settings, Store, Users } from 'lucide-react'
import { Link } from 'react-router-dom'
import { PanelShell } from '@/components/PanelShell'
import { Logo, LogoMark } from '@/components/Logo'
import { PageHeader, Stat } from '@/components/ui'
import { MasterFrame } from '../.storybook/frames'

/**
 * Navegação lateral e cabeçalho: o PanelShell real. No celular vira barra inferior (até 4 atalhos + "Menu");
 * no desktop, barra lateral. Use o seletor de viewport (iPhone 13, iPhone SE, iPad Mini, Desktop).
 * Os itens abaixo são um recorte do AppShell (src/components/AppShell.tsx); o AppShell em si lê sessão e
 * permissões do banco, por isso não é renderizado aqui.
 */
const base = '/app/loja-exemplo'
const ITENS = {
  inicio: { to: base, label: 'Início', icon: LayoutDashboard, end: true },
  pedidos: { to: `${base}/pedidos`, label: 'Pedidos', icon: ClipboardList },
  cozinha: { to: `${base}/cozinha`, label: 'Cozinha', icon: ChefHat },
  despacho: { to: `${base}/despacho`, label: 'Central de Despacho', icon: Route },
  entregas: { to: `${base}/entregas`, label: 'Entregas', icon: Bike },
  cardapio: { to: `${base}/cardapio`, label: 'Cardápio', icon: Package },
  clientes: { to: `${base}/clientes`, label: 'Clientes', icon: Users },
  crm: { to: `${base}/crm`, label: 'CONNECT CRM', icon: HeartHandshake, locked: true },
  relatorios: { to: `${base}/relatorios`, label: 'Relatórios', icon: BarChart3 },
  configuracoes: { to: `${base}/configuracoes`, label: 'Configurações', icon: Settings },
  assinatura: { to: `${base}/assinatura`, label: 'Plano e assinatura', icon: CreditCard },
}
const I = ITENS

function Conteudo() {
  return (
    <div className="grid gap-4">
      <PageHeader title="Pedidos" subtitle="Conteúdo de exemplo dentro do painel." />
      <div className="grid gap-3 sm:grid-cols-3"><Stat label="Pedidos hoje" value="24" /><Stat label="Em preparo" value="5" /><Stat label="Em entrega" value="3" /></div>
    </div>
  )
}

function PainelEstabelecimento() {
  return (
    <PanelShell navLabel="Menu do estabelecimento" title="Loja Exemplo" subtitle="Proprietário"
      groups={[
        { items: [I.inicio] },
        { label: 'Operação', items: [I.pedidos, I.cozinha, I.despacho, I.entregas] },
        { label: 'Cardápio', items: [I.cardapio] },
        { label: 'Vendas & Clientes', items: [I.clientes, I.crm] },
        { label: 'Financeiro & Relatórios', items: [I.relatorios] },
        { label: 'Loja & Equipe', items: [I.configuracoes, I.assinatura] },
      ]}
      shortcuts={[I.pedidos, I.cozinha, I.entregas, I.cardapio]}
      brand={<div className="px-4 py-4"><Link to="/" aria-label="ORDENA" className="inline-flex min-h-11 items-center"><Logo size="sm" /></Link><p className="mt-1 truncate text-sm font-semibold text-ink">Loja Exemplo</p></div>}
      brandCompact={<Link to="/" aria-label="ORDENA" className="grid size-11 place-items-center"><LogoMark className="h-6" /></Link>}
      footer={[{ label: 'Ver loja pública', icon: Store, href: '/loja-exemplo' }, { label: 'Sair', icon: LogOut, onClick: () => {} }]}>
      <Conteudo />
    </PanelShell>
  )
}

const meta = { title: 'Navegação', parameters: { theme: 'claro', layout: 'fullscreen' } } satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

/** Claro: painel do estabelecimento. "CONNECT CRM" aparece com cadeado (locked) por não estar no plano de exemplo. */
export const PainelClaro: Story = { name: 'Painel do estabelecimento (claro)', parameters: { route: `${base}/pedidos` }, render: () => <PainelEstabelecimento /> }
export const PainelClaroIphone13: Story = { ...PainelClaro, name: 'Painel (claro) — iPhone 13', globals: { viewport: { value: 'iphone13' } } }
export const PainelClaroIphoneSE: Story = { ...PainelClaro, name: 'Painel (claro) — iPhone SE', globals: { viewport: { value: 'iphonese' } } }

/** Escuro: o mesmo PanelShell com tone="dark", como no MasterShell. */
export const PainelMaster: Story = { name: 'Painel MASTER (escuro)', parameters: { theme: 'claro' }, render: () => <MasterFrame><Conteudo /></MasterFrame> }
export const PainelMasterIphone13: Story = { ...PainelMaster, name: 'Painel MASTER (escuro) — iPhone 13', globals: { viewport: { value: 'iphone13' } } }
