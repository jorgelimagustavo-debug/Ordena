import { useState, type ReactNode } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { MotionConfig } from 'motion/react'
import { Bell, Copy, Pencil, Trash2 } from 'lucide-react'
import { Badge, Button, confirmAction, Drawer, LoadError, Menu, Modal } from '@/components/ui'
import { notify } from '@/lib/notify'
import { m, Presence, Reveal } from '@/components/motion'
import { dialogIn, drawerIn, fade, pop, rise, sheetUp, stagger } from '@/lib/motion'

/**
 * Padrões de movimento do ORDENA (Motion), em src/lib/motion.ts e src/components/motion.tsx.
 *
 * - Curtos (120–200 ms) e com a curva --ease-ordena, os mesmos tokens do CSS.
 * - `<MotionProvider>` na raiz com reducedMotion="user": com "reduzir movimento" ligado no sistema,
 *   nada desliza nem cresce.
 * - Diálogos, gavetas e menus animam só a entrada; fechar é imediato (o foco volta na hora e nada
 *   fica por cima capturando cliques).
 */
const meta = { title: 'Kit de UI/Movimento (Motion)', parameters: { layout: 'padded' } } satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

const PRESETS = [
  { nome: 'fade', uso: 'fundo de modal e gaveta', p: fade },
  { nome: 'sheetUp', uso: 'modal/confirmação no celular', p: sheetUp },
  { nome: 'dialogIn', uso: 'modal/confirmação no computador', p: dialogIn },
  { nome: 'drawerIn', uso: 'gaveta lateral', p: drawerIn },
  { nome: 'pop', uso: 'menus suspensos', p: pop },
  { nome: 'rise', uso: 'cartões, confirmações, pedido novo', p: rise },
] as const

function Presets() {
  const [rodada, setRodada] = useState(0)
  return (
    <div className="grid max-w-3xl gap-4">
      <div className="flex items-center gap-3">
        <Button onClick={() => setRodada((r) => r + 1)}>Repetir as animações</Button>
        <p className="text-sm text-stone-500">Cada caixa usa um preset de <code>src/lib/motion.ts</code>.</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        {PRESETS.map(({ nome, uso, p }) => (
          <div key={nome} className="overflow-hidden rounded-card border border-line bg-stone-50 p-3">
            <m.div key={rodada} {...p} className="rounded-control bg-white p-3 shadow-e2">
              <p className="font-mono text-sm font-semibold text-ink">{nome}</p>
              <p className="text-xs text-stone-500">{uso} · {Math.round(p.transition.duration * 1000)} ms</p>
            </m.div>
          </div>
        ))}
      </div>
    </div>
  )
}
export const Padroes: Story = { name: 'Presets (repetir)', render: () => <Presets /> }

function NasPecas() {
  const [modal, setModal] = useState(false)
  const [gaveta, setGaveta] = useState(false)
  const [resposta, setResposta] = useState('')
  return (
    <div className="flex max-w-3xl flex-wrap items-start gap-2">
      <Button onClick={() => setModal(true)}>Abrir modal</Button>
      <Button variant="secondary" onClick={() => setGaveta(true)}>Abrir gaveta</Button>
      <Button variant="secondary" onClick={async () => setResposta((await confirmAction({ title: 'Excluir produto?', message: 'O produto de exemplo sai do cardápio.', confirmLabel: 'Excluir', tone: 'danger' })) ? 'confirmado' : 'cancelado')}>Confirmação</Button>
      <Menu label="Mais ações (exemplo)" items={[
        { label: 'Duplicar', icon: Copy, onSelect: () => notify.warning('Duplicar (exemplo)') },
        { label: 'Editar', icon: Pencil, onSelect: () => notify.warning('Editar (exemplo)') },
        { label: 'Excluir', icon: Trash2, danger: true, onSelect: () => notify.warning('Excluir (exemplo)') },
      ]} />
      {resposta && <Badge tone={resposta === 'confirmado' ? 'green' : 'stone'}>{resposta}</Badge>}
      <Modal open={modal} onClose={() => setModal(false)} title="Modal de exemplo" footer={<Button onClick={() => setModal(false)}>Fechar</Button>}>
        <p className="text-sm text-stone-600">No celular sobe de baixo (sheetUp); no computador cresce de leve (dialogIn). Esc, clique fora e "Fechar" fecham na hora.</p>
      </Modal>
      <Drawer open={gaveta} onClose={() => setGaveta(false)} title="Gaveta de exemplo">
        <p className="p-5 text-sm text-stone-600">Entra pela esquerda (drawerIn).</p>
      </Drawer>
    </div>
  )
}
export const Pecas: Story = { name: 'Modal, gaveta, confirmação e menu', render: () => <NasPecas /> }

type Pedido = { id: number; nome: string }
function Fila() {
  const [itens, setItens] = useState<Pedido[]>([{ id: 1, nome: 'Pedido #101 · Balcão' }, { id: 2, nome: 'Pedido #102 · Entrega' }])
  const [prox, setProx] = useState(103)
  return (
    <div className="grid max-w-md gap-3">
      <div className="flex gap-2">
        <Button onClick={() => { setItens((x) => [{ id: prox, nome: `Pedido #${prox} · Novo` }, ...x]); setProx((n) => n + 1) }}><Bell className="size-4" aria-hidden />Chegou pedido</Button>
        <Button variant="secondary" disabled={!itens.length} onClick={() => setItens((x) => x.slice(0, -1))}>Concluir o mais antigo</Button>
      </div>
      <ul className="grid gap-2">
        <Presence>
          {itens.map((p, i) => (
            <m.li key={p.id} {...stagger(i)} layout="position" className="rounded-card border border-line bg-white p-3 text-sm font-medium text-ink">{p.nome}</m.li>
          ))}
        </Presence>
      </ul>
      <p className="text-xs text-stone-500">Na fila real de Pedidos, só o pedido ainda não visto entra animado; os outros aparecem parados.</p>
    </div>
  )
}
export const Lista: Story = { name: 'Lista: entrada e saída (Presence)', render: () => <Fila /> }

function Revelar() {
  const [k, setK] = useState(0)
  return (
    <div className="grid max-w-md gap-3">
      <Button className="justify-self-start" onClick={() => setK((x) => x + 1)}>Mostrar de novo</Button>
      <Reveal key={k} className="rounded-card border border-success-200 bg-success-50 p-3 text-sm text-success-800">
        <strong>Funcionário adicionado.</strong> Confirmação da Equipe usa o <code>Reveal</code> (preset rise).
      </Reveal>
      <LoadError key={`e${k}`} title="Não foi possível carregar os pedidos" onRetry={() => new Promise((r) => setTimeout(r, 800))} />
    </div>
  )
}
export const RevealEErro: Story = { name: 'Reveal e erro de carga', render: () => <Revelar /> }

function Reduzido({ children }: { children: ReactNode }) {
  return <MotionConfig reducedMotion="always">{children}</MotionConfig>
}
export const MovimentoReduzido: Story = {
  name: 'Com movimento reduzido',
  render: () => (
    <div className="grid gap-3">
      <p className="max-w-2xl text-sm text-stone-600">Simula "reduzir movimento" ligado no sistema (no app isso vem do próprio aparelho, via reducedMotion="user"): os presets não deslizam nem crescem; só a opacidade muda.</p>
      <Reduzido><Presets /></Reduzido>
    </div>
  ),
}
