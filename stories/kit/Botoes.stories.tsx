import type { Meta, StoryObj } from '@storybook/react-vite'
import { Pencil, Plus, Printer, Trash2 } from 'lucide-react'
import { Button, ButtonLink, IconButton } from '@/components/ui'

/** Botões do kit (src/components/ui.tsx). Alvo de toque: 40 px no mouse e 44 px em tela de toque. */
const meta = {
  title: 'Kit de UI/Botões',
  component: Button,
  parameters: { layout: 'padded' },
  args: { children: 'Salvar', variant: 'primary', loading: false, disabled: false },
  argTypes: { variant: { control: 'inline-radio', options: ['primary', 'secondary', 'ghost', 'danger'] } },
} satisfies Meta<typeof Button>
export default meta
type Story = StoryObj<typeof meta>

export const Interativo: Story = {}

export const Variantes: Story = {
  render: () => (
    <div className="flex flex-wrap gap-3">
      <Button><Plus className="size-4" aria-hidden />Novo produto</Button>
      <Button variant="secondary">Cancelar</Button>
      <Button variant="ghost">Ver detalhes</Button>
      <Button variant="danger"><Trash2 className="size-4" aria-hidden />Excluir</Button>
    </div>
  ),
}

export const CarregandoEDesativado: Story = {
  name: 'Carregando e desativado',
  render: () => (
    <div className="flex flex-wrap gap-3">
      <Button loading>Salvando…</Button>
      <Button variant="secondary" loading>Enviando…</Button>
      <Button disabled>Desativado</Button>
      <Button variant="danger" disabled>Excluir</Button>
    </div>
  ),
}

/** Botão só com ícone: o nome acessível (label) é obrigatório e vira também o title. */
export const SoIcone: Story = {
  name: 'Só ícone (IconButton)',
  render: () => (
    <div className="flex flex-wrap gap-2">
      <IconButton label="Editar" icon={Pencil} />
      <IconButton label="Imprimir" icon={Printer} variant="secondary" />
      <IconButton label="Excluir" icon={Trash2} variant="danger" />
      <IconButton label="Desativado" icon={Pencil} disabled />
    </div>
  ),
}

/** Link interno com aparência de botão. */
export const Link: Story = {
  name: 'Link com aparência de botão (ButtonLink)',
  render: () => (
    <div className="flex flex-wrap gap-3">
      <ButtonLink to="/app/loja-exemplo/cardapio">Abrir cardápio</ButtonLink>
      <ButtonLink to="/app/loja-exemplo/assinatura" variant="secondary">Ver assinatura</ButtonLink>
    </div>
  ),
}
