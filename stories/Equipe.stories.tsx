import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { Users } from 'lucide-react'
import { Alert, Button, Empty, LoadError, PageSkeleton, StaleDataAlert } from '@/components/ui'
import { AccessCard, RolePermissions, RolePicker, TeamHowItWorks } from '@/components/team'
import { pickerRoles } from '@/lib/team'
import { funcoesExemplo } from './exemplos'

/**
 * Tela Equipe (src/pages/app/Team.tsx): as peças do cadastro e convite de funcionários, sem banco.
 * A tela real usa estas mesmas peças; permissões, plano e limite são decididos no servidor (add_member, staff-invite).
 */
const meta = { title: 'Telas/Equipe', parameters: { layout: 'padded' } } satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

const ORIGEM = 'https://ordenaapp.com.br'
const copiar = async () => true
const recarga = () => new Promise<void>((r) => setTimeout(r, 1200))

export const ComoFunciona: Story = { name: 'Como funciona em 3 passos', render: () => <TeamHowItWorks origin={ORIGEM} /> }

function Escolha({ inicial = 'f-attendant', desativado = false }: { inicial?: string; desativado?: boolean }) {
  const [v, setV] = useState(inicial)
  return (
    <div className="grid max-w-3xl gap-4">
      <RolePicker roles={pickerRoles(funcoesExemplo)} value={v} onChange={setV} disabled={desativado} />
      <RolePermissions items={['Ver pedidos', 'Criar pedidos', 'Confirmar pedidos', 'Ver clientes']} manageHint='Para mudar o que esta função pode fazer, use a aba "Papéis e permissões".' />
    </div>
  )
}
export const Funcoes: Story = { name: 'Escolha da função (cartões)', render: () => <Escolha /> }
export const FuncaoEntregador: Story = { name: 'Escolha da função — Entregador', render: () => <Escolha inicial="f-courier" /> }
export const FuncoesEnviando: Story = { name: 'Escolha da função — enviando (desativado)', render: () => <Escolha desativado /> }

const base = { name: 'Funcionário Exemplo', email: 'funcionario@exemplo.com', storeName: 'Pizzaria Exemplo', origin: ORIGEM }
const rodape = <><Button variant="secondary">Adicionar outro</Button><Button>Concluir</Button></>
export const Adicionado: Story = {
  name: 'Confirmação — conta existente',
  render: () => <div className="max-w-2xl"><AccessCard info={{ ...base, kind: 'added', roleName: 'Cozinha' }} onCopy={copiar} footer={rodape} /></div>,
}
export const Convidado: Story = {
  name: 'Confirmação — convite por e-mail (entregador)',
  render: () => (
    <div className="max-w-2xl">
      <AccessCard info={{ ...base, kind: 'invited', roleName: 'Entregador' }} phone="(11) 98888-7777" onCopy={copiar} footer={rodape}
        note={<Alert tone="info" title="Último passo para entregadores">Para receber entregas, o acesso precisa estar ligado a um cadastro de entregador.{' '}
          <Button variant="secondary" className="mt-2">Criar cadastro de entregador</Button></Alert>} />
    </div>
  ),
}
export const CopiaFalhou: Story = {
  name: 'Confirmação — cópia não permitida pelo navegador',
  render: () => <div className="max-w-2xl"><AccessCard info={{ ...base, kind: 'added', roleName: 'Atendente' }} onCopy={() => false} /></div>,
}
export const ErroConvite: Story = {
  name: 'Erro ao convidar (nada foi alterado)',
  render: () => <div className="max-w-2xl"><Alert tone="danger" title="Não foi possível adicionar">O plano atingiu o limite de funcionários. Revogue um acesso ou mude de plano para adicionar mais. Nada foi alterado.</Alert></div>,
}

export const Carregando: Story = { name: 'Carregando', render: () => <PageSkeleton label="Carregando equipe…" rows={4} /> }
export const Vazio: Story = {
  name: 'Vazio — sem funcionários',
  render: () => (
    <div className="grid gap-4">
      <TeamHowItWorks origin={ORIGEM} />
      <Empty icon={Users} title="Nenhum funcionário ainda" action={<Button>Adicionar o primeiro funcionário</Button>}>
        Adicione atendentes, cozinheiros e entregadores. Cada um entra com o próprio e-mail e vê só o que a função permite.
      </Empty>
    </div>
  ),
}
export const Erro: Story = { name: 'Erro ao carregar', render: () => <LoadError title="Não foi possível carregar a equipe" message="Sem conexão com o servidor." onRetry={recarga} /> }
export const Desatualizado: Story = { name: 'Dados desatualizados', render: () => <StaleDataAlert title="Não foi possível atualizar a equipe" message="Sem conexão com o servidor." onRetry={recarga} /> }
