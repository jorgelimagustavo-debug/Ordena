// Dados de exemplo do Storybook: isolados aqui, nunca usados pelo app nem gravados em banco.
// Nomes genéricos e marcados como exemplo, para não serem confundidos com lojas reais.
import type { PublicStore } from '@/lib/discovery'

export const lojasExemplo: PublicStore[] = [
  { slug: 'exemplo-pizzaria', name: 'Pizzaria Exemplo', segment: 'pizzaria', description: 'Loja de exemplo do Storybook.',
    logo_path: null, cover_path: null, neighborhood: 'Centro', city: 'Cidade Exemplo', state: 'SP',
    is_open: true, estimated_minutes: 40, accepts_delivery: true, accepts_pickup: true },
  { slug: 'exemplo-hamburgueria', name: 'Hamburgueria Exemplo', segment: 'hamburgueria', description: null,
    logo_path: null, cover_path: null, neighborhood: 'Jardim', city: 'Cidade Exemplo', state: 'SP',
    is_open: false, estimated_minutes: null, accepts_delivery: false, accepts_pickup: true },
]

export const pedidosExemplo = [
  { codigo: '#101', cliente: 'Cliente Exemplo A', total: 'R$ 58,90', status: 'Em preparo', tom: 'amber' },
  { codigo: '#102', cliente: 'Cliente Exemplo B', total: 'R$ 32,00', status: 'Pronto', tom: 'green' },
  { codigo: '#103', cliente: 'Cliente Exemplo C', total: 'R$ 71,50', status: 'Cancelado', tom: 'red' },
] as const

/** Simula a resposta do banco para o ActionProvider (mesmo formato do PostgREST), sem rede. */
export const respostaBanco = <T,>(result: { data?: T; error?: { message: string; code?: string; details?: string; hint?: string } }) =>
  () => Promise.resolve({ data: result.data ?? null, error: result.error ?? null })

/** Funções da equipe de exemplo (mesmas chaves e nomes dos papéis padrão criados pelo banco) e um papel personalizado. */
export const funcoesExemplo = [
  { id: 'f-owner', key: 'owner', name: 'Proprietário', description: 'Acesso total conforme o plano', base_role: 'owner', is_system: true },
  { id: 'f-manager', key: 'manager', name: 'Gerente', description: 'Gestão operacional e administrativa', base_role: 'manager', is_system: true },
  { id: 'f-attendant', key: 'attendant', name: 'Atendente', description: 'Pedidos, clientes e atendimento', base_role: 'attendant', is_system: true },
  { id: 'f-kitchen', key: 'kitchen', name: 'Cozinha', description: 'Fila de produção', base_role: 'kitchen', is_system: true },
  { id: 'f-courier', key: 'courier', name: 'Entregador', description: 'Somente as próprias entregas', base_role: 'courier', is_system: true },
  { id: 'f-caixa', key: 'caixa_exemplo', name: 'Caixa (exemplo)', description: 'Papel personalizado de exemplo: só pedidos e pagamentos.', base_role: 'custom', is_system: false },
]
