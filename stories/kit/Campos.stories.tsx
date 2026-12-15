import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { Search } from 'lucide-react'
import { Checkbox, Field, Input, Select, Textarea } from '@/components/ui'

/** Campos de formulário: Field dá rótulo, dica e erro (ligados por aria-describedby) a Input, Textarea e Select. */
const meta = { title: 'Kit de UI/Campos', parameters: { layout: 'padded' } } satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

export const Texto: Story = {
  name: 'Input',
  render: () => (
    <div className="grid max-w-md gap-4">
      <Field label="Nome do produto" hint="Aparece no cardápio."><Input placeholder="Ex.: Pizza de exemplo" /></Field>
      <Field label="Preço" error="Informe um preço maior que zero."><Input inputMode="decimal" defaultValue="0,00" aria-invalid /></Field>
      <Field label="Código (desativado)"><Input defaultValue="EX-001" disabled /></Field>
    </div>
  ),
}

export const AreaDeTexto: Story = {
  name: 'Textarea',
  render: () => (
    <div className="grid max-w-md gap-4">
      <Field label="Descrição" hint="Até 300 caracteres."><Textarea placeholder="Ingredientes, tamanho, observações…" /></Field>
      <Field label="Observação (desativada)"><Textarea defaultValue="Campo somente leitura." disabled /></Field>
    </div>
  ),
}

export const Selecao: Story = {
  name: 'Select',
  render: () => (
    <div className="grid max-w-md gap-4">
      <Field label="Categoria">
        <Select defaultValue="pizzas"><option value="pizzas">Pizzas</option><option value="bebidas">Bebidas</option><option value="sobremesas">Sobremesas</option></Select>
      </Field>
      <Field label="Forma de pagamento (desativada)"><Select disabled><option>Pix</option></Select></Field>
    </div>
  ),
}

function CheckboxDemo() {
  const [a, setA] = useState(true)
  const [b, setB] = useState(false)
  return (
    <div className="grid max-w-md gap-2">
      <Checkbox label="Aceita entrega" checked={a} onChange={setA} />
      <Checkbox label="Aceita retirada no balcão" checked={b} onChange={setB} />
      <Checkbox label="Opção bloqueada pelo plano" checked={false} onChange={() => {}} disabled />
    </div>
  )
}
export const Caixas: Story = { name: 'Checkbox', render: () => <CheckboxDemo /> }

/** Não há um componente próprio de "barra de pesquisa": as telas usam Input type="search" com ícone,
 *  exatamente como abaixo (mesma marcação de src/pages/master/Tenants.tsx). */
export const BarraDePesquisa: Story = {
  name: 'Barra de pesquisa (padrão com Input)',
  render: () => (
    <div className="relative w-full sm:w-72">
      <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-stone-400" />
      <Input type="search" aria-label="Buscar" placeholder="Buscar nome ou slug" className="pl-9" />
    </div>
  ),
}
