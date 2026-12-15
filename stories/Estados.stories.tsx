import type { Meta, StoryObj } from '@storybook/react-vite'
import { ClipboardList, Pencil, RefreshCw, Store } from 'lucide-react'
import { Alert, Badge, Button, Checkbox, Empty, Field, IconButton, Input, LoadError, PageSkeleton, Select, StaleDataAlert, Table } from '@/components/ui'
import { NightButton, NightLink, StoreCard } from '@/components/discovery/night'
import { Notice, StoresSkeleton } from '@/components/discovery/shell'
import type { Theme } from '../.storybook/frames'
import { lojasExemplo, pedidosExemplo } from './exemplos'

/**
 * Os 5 estados obrigatórios de toda tela (carregando, vazio, erro, sucesso e desativado) nos 3 ambientes.
 * Claro e escuro usam as peças do kit (no escuro o conteúdo continua sobre "paper", dentro do chrome MASTER).
 * O noturno usa as peças próprias da descoberta (StoresSkeleton, Notice, NightButton, StoreCard), as mesmas de
 * src/pages/public/Stores.tsx: o kit claro não foi desenhado para o fundo night-950.
 */
type Estado = 'carregando' | 'vazio' | 'erro' | 'sucesso' | 'desativado'
const ESTADOS: Estado[] = ['carregando', 'vazio', 'erro', 'sucesso', 'desativado']
const TITULO: Record<Estado, string> = { carregando: 'Carregando', vazio: 'Vazio', erro: 'Erro', sucesso: 'Sucesso', desativado: 'Desativado' }

function Claro({ estado }: { estado: Estado }) {
  switch (estado) {
    case 'carregando': return <PageSkeleton label="Carregando pedidos" stats={3} rows={3} />
    case 'vazio': return <Empty icon={ClipboardList} title="Nenhum pedido ainda" action={<Button variant="secondary">Compartilhar o link da loja</Button>}>Os pedidos aparecem aqui assim que chegarem.</Empty>
    case 'erro': return (
      <div className="grid gap-3">
        <LoadError message="Sem conexão com o servidor." onRetry={() => {}} />
        <StaleDataAlert title="Não foi possível atualizar os pedidos" message="Sem conexão com o servidor." onRetry={() => {}} />
      </div>
    )
    case 'sucesso': return (
      <div className="grid gap-3">
        <Alert tone="success" title="Pedido #102 marcado como pronto">O cliente foi avisado.</Alert>
        <Table head={['Pedido', 'Cliente', 'Total', 'Situação']}>
          {pedidosExemplo.map((p) => <tr key={p.codigo}><td className="px-3 py-2 font-semibold">{p.codigo}</td><td className="px-3 py-2">{p.cliente}</td><td className="px-3 py-2 tabular">{p.total}</td><td className="px-3 py-2"><Badge tone={p.tom}>{p.status}</Badge></td></tr>)}
        </Table>
      </div>
    )
    case 'desativado': return (
      <div className="grid max-w-md gap-3">
        <Field label="Nome da loja"><Input defaultValue="Loja Exemplo" disabled /></Field>
        <Field label="Segmento"><Select disabled><option>Pizzaria</option></Select></Field>
        <Checkbox label="Aceita entrega" checked onChange={() => {}} disabled />
        <div className="flex gap-2"><Button disabled>Salvar</Button><Button variant="secondary" disabled>Cancelar</Button><IconButton label="Editar" icon={Pencil} disabled /></div>
      </div>
    )
  }
}

function Noturno({ estado }: { estado: Estado }) {
  switch (estado) {
    case 'carregando': return <StoresSkeleton />
    case 'vazio': return (
      <Notice title="As primeiras lojas estão chegando" action={<NightLink to="/#para-lojistas" variant="secondary"><Store className="size-4 text-brand-400" aria-hidden />Quero minha loja aqui</NightLink>}>
        Assim que uma loja publicar o cardápio no ORDENA, ela aparece nesta lista.
      </Notice>
    )
    case 'erro': return (
      <Notice title="Não foi possível carregar as lojas" action={<NightButton variant="secondary"><RefreshCw className="size-4" aria-hidden />Tentar de novo</NightButton>}>
        Verifique sua conexão e tente de novo.
      </Notice>
    )
    case 'sucesso': return <ul className="grid gap-3 sm:grid-cols-2">{lojasExemplo.map((s) => <li key={s.slug} className="min-w-0"><StoreCard store={s} /></li>)}</ul>
    case 'desativado': return (
      <div className="flex flex-wrap gap-3">
        <NightButton disabled>Fazer pedido</NightButton>
        <NightButton variant="secondary" disabled>Ver cardápio</NightButton>
        <NightButton variant="ghost" disabled>Limpar filtros</NightButton>
      </div>
    )
  }
}

function Estados({ tema, estados }: { tema: Theme; estados: Estado[] }) {
  const Peca = tema === 'noturno' ? Noturno : Claro
  return (
    <div className={tema === 'claro' ? 'grid gap-8 p-4 sm:p-6' : 'grid gap-8'}>
      {estados.map((e) => (
        <section key={e} aria-labelledby={`estado-${e}`} className="grid gap-3">
          <h2 id={`estado-${e}`} className={tema === 'noturno' ? 'text-sm font-bold uppercase tracking-wide text-night-muted' : 'text-sm font-bold uppercase tracking-wide text-stone-500'}>{TITULO[e]}</h2>
          <Peca estado={e} />
        </section>
      ))}
    </div>
  )
}

const meta = {
  title: 'Estados obrigatórios',
  component: Estados,
  args: { tema: 'claro', estados: ESTADOS },
  argTypes: { tema: { table: { disable: true } }, estados: { control: 'check', options: ESTADOS } },
} satisfies Meta<typeof Estados>
export default meta
type Story = StoryObj<typeof meta>

const em = (tema: Theme, estados: Estado[] = ESTADOS): Story => ({ args: { tema, estados }, parameters: { theme: tema } })

export const ClaroTodos: Story = { ...em('claro'), name: 'Claro — todos os estados' }
export const EscuroTodos: Story = { ...em('escuro'), name: 'Escuro (MASTER) — todos os estados' }
export const NoturnoTodos: Story = { ...em('noturno'), name: 'Noturno — todos os estados' }

export const ClaroCarregando: Story = { ...em('claro', ['carregando']), name: 'Claro — carregando' }
export const ClaroVazio: Story = { ...em('claro', ['vazio']), name: 'Claro — vazio' }
export const ClaroErro: Story = { ...em('claro', ['erro']), name: 'Claro — erro' }
export const ClaroSucesso: Story = { ...em('claro', ['sucesso']), name: 'Claro — sucesso' }
export const ClaroDesativado: Story = { ...em('claro', ['desativado']), name: 'Claro — desativado' }

export const EscuroCarregando: Story = { ...em('escuro', ['carregando']), name: 'Escuro — carregando' }
export const EscuroVazio: Story = { ...em('escuro', ['vazio']), name: 'Escuro — vazio' }
export const EscuroErro: Story = { ...em('escuro', ['erro']), name: 'Escuro — erro' }
export const EscuroSucesso: Story = { ...em('escuro', ['sucesso']), name: 'Escuro — sucesso' }
export const EscuroDesativado: Story = { ...em('escuro', ['desativado']), name: 'Escuro — desativado' }

export const NoturnoCarregando: Story = { ...em('noturno', ['carregando']), name: 'Noturno — carregando' }
export const NoturnoVazio: Story = { ...em('noturno', ['vazio']), name: 'Noturno — vazio' }
export const NoturnoErro: Story = { ...em('noturno', ['erro']), name: 'Noturno — erro' }
export const NoturnoSucesso: Story = { ...em('noturno', ['sucesso']), name: 'Noturno — sucesso' }
export const NoturnoDesativado: Story = { ...em('noturno', ['desativado']), name: 'Noturno — desativado' }
