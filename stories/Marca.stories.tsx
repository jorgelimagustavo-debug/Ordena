import type { Meta, StoryObj } from '@storybook/react-vite'
import { Logo, LogoMark, PoweredBy } from '@/components/Logo'

/** Marca ORDENA® (arquivos oficiais em docs/marca): tone="light" em fundos claros e "dark" em fundos escuros. */
const meta = { title: 'Marca', parameters: { layout: 'padded' } } satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

const SIZES = ['xs', 'sm', 'md', 'lg'] as const

export const LogoClaro: Story = {
  name: 'Logo em fundo claro',
  parameters: { theme: 'claro' },
  render: () => <div className="flex flex-wrap items-end gap-8">{SIZES.map((s) => <Logo key={s} size={s} />)}</div>,
}
export const LogoNoturno: Story = {
  name: 'Logo em fundo escuro',
  parameters: { theme: 'noturno' },
  render: () => <div className="flex flex-wrap items-end gap-8">{SIZES.map((s) => <Logo key={s} tone="dark" size={s} />)}</div>,
}
export const Simbolo: Story = {
  name: 'Símbolo (LogoMark)',
  render: () => (
    <div className="flex items-center gap-6">
      <LogoMark className="h-10" />
      <span className="rounded-card bg-night-950 p-3"><LogoMark tone="dark" className="h-10" /></span>
    </div>
  ),
}
export const Assinatura: Story = { name: 'PoweredBy (rodapé da vitrine)', render: () => <PoweredBy /> }
