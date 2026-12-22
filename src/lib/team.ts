// Equipe: textos das funções, ordem dos cartões e a mensagem de acesso enviada ao funcionário.
// Só apresentação: quem pode adicionar, o limite do plano e as permissões são decididos no banco
// (add_member, staff-invite e role_permissions). Nada aqui grava dados.
import { isValidWhatsapp, waText, whatsappDigits } from './whatsapp'

export interface TeamRole { id: string; key: string; name: string; description: string | null; base_role: string; is_system: boolean }

export interface RolePreset { audience: string; access: string }

/** Texto dos papéis padrão (modelos de 0004/0034/0042). O papel pode ter sido ajustado pela loja: a lista real fica no bloco "Ver permissões". */
export const ROLE_PRESETS: Record<string, RolePreset> = {
  attendant: { audience: 'Atendentes e caixas', access: 'Recebe e confirma pedidos, abre mesas, cadastra clientes e acompanha as entregas. Não vê financeiro nem configurações.' },
  waiter: { audience: 'Garçons e garçonetes', access: 'Só comandas e mesas: abre, lança rodadas, marca servida e pede a conta. Não fecha conta, não vê financeiro, clientes nem configurações.' },
  kitchen: { audience: 'Cozinheiros e auxiliares', access: 'Vê só a fila da cozinha e marca o preparo e o pronto. Não vê telefone nem endereço dos clientes.' },
  courier: { audience: 'Motoboys e entregadores', access: 'Vê só as próprias entregas no celular, com endereço, mapa e o botão de entregue.' },
  manager: { audience: 'Gerentes e encarregados', access: 'Cuida da operação, do cardápio, do financeiro e dos relatórios. Não muda plano, equipe nem permissões.' },
}

const ORDER = ['attendant', 'waiter', 'kitchen', 'courier', 'manager']

/** Papéis que podem ser atribuídos (nunca o de proprietário), na ordem dos cartões: padrões primeiro, depois os personalizados. */
export function pickerRoles<T extends TeamRole>(roles: T[]): T[] {
  const rank = (r: T) => (r.is_system && ORDER.includes(r.base_role) ? ORDER.indexOf(r.base_role) : ORDER.length)
  return roles.filter((r) => r.base_role !== 'owner')
    .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, 'pt-BR'))
}

/** Para quem é e o que acessa. Papel personalizado usa a descrição cadastrada pela loja. */
export function rolePreset(role: TeamRole): RolePreset {
  if (role.is_system && ROLE_PRESETS[role.base_role]) return ROLE_PRESETS[role.base_role]
  return { audience: 'Papel personalizado da loja', access: role.description?.trim() || 'Acessa o que foi marcado em "Papéis e permissões".' }
}

/** Função padrão ao abrir o cadastro: Atendente, se existir; senão a primeira da lista. */
export function defaultRoleId(roles: TeamRole[]): string {
  const list = pickerRoles(roles)
  return (list.find((r) => r.key === 'attendant') ?? list[0])?.id ?? ''
}

export const isValidEmail = (email: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())

/**
 * Resultado do cadastro:
 * - `added`: a pessoa já tinha conta no ORDENA e entra com a senha dela;
 * - `invited`: conta nova, convite enviado por e-mail (link para criar a senha).
 */
export type AccessKind = 'added' | 'invited'

export interface AccessInfo {
  kind: AccessKind
  name: string
  email: string
  roleName: string
  storeName: string
  /** Endereço do site, sem barra final (ex.: https://ordenaapp.com.br). */
  origin: string
}

/** Endereço de login enviado ao funcionário. */
export const loginUrl = (origin: string) => `${origin.replace(/\/+$/, '')}/entrar`

/** Mensagem pronta (texto simples, sem marcação do WhatsApp) com os 3 passos para o primeiro acesso. */
export function accessMessage(a: AccessInfo): string {
  const name = waText(a.name, 40)
  const store = waText(a.storeName, 60)
  const role = waText(a.roleName, 40)
  const email = a.email.trim().toLowerCase()
  const hello = name ? `Olá, ${name}!` : 'Olá!'
  const url = loginUrl(a.origin)
  if (a.kind === 'invited') {
    return [
      `${hello} A ${store} convidou você para a equipe no ORDENA, na função ${role}.`,
      '',
      `1. Abra o e-mail de convite que enviamos para ${email} (confira também o spam).`,
      '2. Toque no link do e-mail e crie a sua senha.',
      `3. Nas próximas vezes, entre em ${url} com esse e-mail e a senha.`,
    ].join('\n')
  }
  return [
    `${hello} Você agora faz parte da equipe da ${store} no ORDENA, na função ${role}.`,
    '',
    `1. Abra ${url}`,
    `2. Entre com o e-mail ${email} e a senha que você já usa no ORDENA.`,
    '3. Pronto: o painel mostra só o que a sua função permite.',
    '',
    'Esqueceu a senha? Toque em "Esqueci minha senha" na mesma tela.',
  ].join('\n')
}

/** Link wa.me com a mensagem. Sem telefone válido, abre o WhatsApp para escolher o contato. */
export function accessWhatsappUrl(phone: string | null | undefined, message: string): string {
  const to = phone && isValidWhatsapp(phone) ? whatsappDigits(phone) : ''
  return `https://wa.me/${to}?text=${encodeURIComponent(message)}`
}

/** Erro do convite por e-mail (função staff-invite) em linguagem simples, pelo status HTTP devolvido. */
/** Espera em texto curto ("5 minutos", "1 hora", "3 horas") a partir dos segundos do Retry-After. */
export function waitText(seconds: number): string {
  const min = Math.max(1, Math.ceil(seconds / 60))
  if (min < 60) return min === 1 ? '1 minuto' : `${min} minutos`
  const h = Math.ceil(min / 60)
  return h === 1 ? '1 hora' : `${h} horas`
}

export function inviteErrorText(status: number | null | undefined, retryAfter?: number | null): string {
  if (status === 429) {
    const when = retryAfter && retryAfter > 0 ? ` Tente de novo em ${waitText(retryAfter)}.` : ' Tente de novo mais tarde.'
    return `Esta loja atingiu o limite de convites por e-mail (10 por hora e 30 por dia).${when} Quem já tem conta no ORDENA pode ser adicionado agora mesmo.`
  }
  if (status === 402) return 'O plano atingiu o limite de funcionários. Revogue um acesso ou mude de plano para adicionar mais.'
  if (status === 403) return 'Sua conta não tem permissão para adicionar funcionários nesta loja.'
  if (status === 409) return 'Não foi possível enviar o convite para este e-mail agora. Confira o endereço e tente de novo em alguns minutos.'
  if (status === 400) return 'Confira o e-mail e a função escolhida e tente de novo.'
  return 'Não foi possível enviar o convite agora. Verifique a conexão e tente de novo.'
}
