import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { Bike, ClipboardList, MessageCircle, ShoppingBag, Sparkles, Store } from 'lucide-react'
import { BenefitStrip, CategoryTile, ComandaEdge, Eyebrow, NightButton, NightLink, OpenStatus, SectionHeader, StoreCard, StoreLogo, Steps } from '@/components/discovery/night'
import { SEGMENT_ORDER, segmentLabel } from '@/lib/discovery'
import { lojasExemplo } from './exemplos'

/** Peças do ambiente noturno (home pública e descoberta de lojas): src/components/discovery/night.tsx. */
const meta = { title: 'Noturno', parameters: { theme: 'noturno' } } satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

export const Botoes: Story = {
  name: 'NightButton e NightLink',
  render: () => (
    <div className="flex flex-wrap items-center gap-3">
      <NightButton>Pedir agora</NightButton>
      <NightButton variant="secondary">Ver cardápio</NightButton>
      <NightButton variant="ghost">Limpar filtros</NightButton>
      <NightLink to="/lojas" variant="secondary"><Store className="size-4 text-brand-400" aria-hidden />Ver lojas</NightLink>
      <NightButton disabled>Desativado</NightButton>
    </div>
  ),
}

export const Titulos: Story = {
  name: 'Eyebrow e SectionHeader',
  render: () => (
    <div className="grid max-w-2xl gap-4">
      <Eyebrow icon={Sparkles}>Novo no ORDENA</Eyebrow>
      <SectionHeader title="Lojas perto de você" action={{ label: 'Ver todas', to: '/lojas' }} />
    </div>
  ),
}

function Categorias() {
  const [sel, setSel] = useState<string>('todas')
  return (
    <div className="flex gap-3 overflow-x-auto pb-2">
      <CategoryTile segment="todas" label="Todas" selected={sel === 'todas'} onClick={() => setSel('todas')} />
      {SEGMENT_ORDER.map((s) => <CategoryTile key={s} segment={s} label={segmentLabel(s, true)} selected={sel === s} onClick={() => setSel(s)} />)}
    </div>
  )
}
export const Categoria: Story = { name: 'CategoryTile (filtro)', render: () => <Categorias /> }

export const Lojas: Story = {
  name: 'StoreCard, StoreLogo e OpenStatus',
  render: () => (
    <div className="grid gap-4">
      <ul className="grid gap-3 sm:grid-cols-2">{lojasExemplo.map((s) => <li key={s.slug} className="min-w-0"><StoreCard store={s} /></li>)}</ul>
      <div className="flex items-center gap-4"><StoreLogo store={lojasExemplo[0]} /><OpenStatus open /><OpenStatus open={false} /></div>
      <p className="text-sm text-night-muted">Sem logotipo cadastrado, aparece a inicial da loja (nunca uma imagem inventada).</p>
    </div>
  ),
}

export const Comanda: Story = {
  name: 'ComandaEdge (borda da comanda)',
  render: () => (
    <div className="max-w-md">
      <div className="rounded-t-sheet bg-night-800 p-5 text-night-text">Cartão fechado pela borda serrilhada.</div>
      <ComandaEdge />
    </div>
  ),
}

export const Beneficios: Story = {
  name: 'BenefitStrip e Steps',
  render: () => (
    <div className="grid gap-6">
      <BenefitStrip items={[{ icon: ClipboardList, title: 'Pedido rápido e fácil' }, { icon: Store, title: 'Lojas da sua região' }, { icon: MessageCircle, title: 'Finalização pelo WhatsApp' }]} />
      <Steps steps={[
        { icon: Store, title: 'Escolha a loja', text: 'Veja o cardápio.' },
        { icon: ShoppingBag, title: 'Monte o pedido', text: 'Revise os itens.' },
        { icon: Bike, title: 'Envie pelo WhatsApp', text: 'A loja confirma.' },
      ]} />
    </div>
  ),
}
