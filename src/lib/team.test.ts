import { describe, expect, it } from 'vitest'
import { accessMessage, accessWhatsappUrl, defaultRoleId, inviteErrorText, isValidEmail, waitText, pickerRoles, rolePreset, type TeamRole } from './team'

const role = (key: string, name: string, extra: Partial<TeamRole> = {}): TeamRole =>
  ({ id: `id-${key}`, key, name, description: null, base_role: key, is_system: true, ...extra })
const roles: TeamRole[] = [
  role('owner', 'Proprietário'), role('manager', 'Gerente'), role('courier', 'Entregador'),
  role('caixa', 'Caixa da noite', { base_role: 'custom', is_system: false, description: 'Só o caixa' }),
  role('kitchen', 'Cozinha'), role('attendant', 'Atendente'),
]

describe('pickerRoles', () => {
  it('nunca oferece o papel de proprietário e põe os padrões na ordem dos cartões', () => {
    expect(pickerRoles(roles).map((r) => r.key)).toEqual(['attendant', 'kitchen', 'courier', 'manager', 'caixa'])
  })
  it('papel de acesso Garçom (0042) vem logo depois do Atendente, com texto próprio e sem financeiro', () => {
    const withWaiter = [...roles, role('waiter', 'Garçom')]
    expect(pickerRoles(withWaiter).map((r) => r.key)).toEqual(['attendant', 'waiter', 'kitchen', 'courier', 'manager', 'caixa'])
    expect(rolePreset(withWaiter.at(-1)!).audience).toMatch(/garçons/i)
    expect(rolePreset(withWaiter.at(-1)!).access).toMatch(/Não fecha conta, não vê financeiro/)
  })
  it('papel personalizado com chave de papel padrão não toma o lugar dele', () => {
    const fake = role('kitchen2', 'Cozinha B', { base_role: 'custom', is_system: false })
    expect(pickerRoles([fake, ...roles]).map((r) => r.key).slice(-2)).toEqual(['caixa', 'kitchen2'])
  })
})

describe('rolePreset e defaultRoleId', () => {
  it('papel padrão tem público e acesso; personalizado usa a descrição da loja', () => {
    expect(rolePreset(roles[2]).audience).toMatch(/entregadores/i)
    expect(rolePreset(roles[3]).access).toBe('Só o caixa')
    expect(rolePreset({ ...roles[3], description: '  ' }).access).toMatch(/Papéis e permissões/)
  })
  it('começa em Atendente; sem ele, na primeira função possível; sem nenhuma, vazio', () => {
    expect(defaultRoleId(roles)).toBe('id-attendant')
    expect(defaultRoleId(roles.filter((r) => r.key !== 'attendant'))).toBe('id-kitchen')
    expect(defaultRoleId([roles[0]])).toBe('')
  })
})

describe('mensagem de acesso', () => {
  const base = { name: 'Ana *Souza*', email: ' Ana@Exemplo.com ', roleName: 'Entregador', storeName: 'Pizzaria Exemplo', origin: 'https://ordenaapp.com.br/' }
  it('conta existente: link de login, e-mail normalizado, senha atual e sem marcação do WhatsApp', () => {
    const m = accessMessage({ ...base, kind: 'added' })
    expect(m).toContain('Olá, Ana Souza!')
    expect(m).toContain('1. Abra https://ordenaapp.com.br/entrar')
    expect(m).toContain('ana@exemplo.com')
    expect(m).toContain('senha que você já usa')
    expect(m).not.toMatch(/[*_~`]/)
  })
  it('convite: orienta abrir o e-mail e criar a senha', () => {
    const m = accessMessage({ ...base, name: '', kind: 'invited' })
    expect(m.startsWith('Olá! A Pizzaria Exemplo convidou você')).toBe(true)
    expect(m).toContain('crie a sua senha')
  })
  it('wa.me com número válido; sem número, deixa escolher o contato', () => {
    expect(accessWhatsappUrl('(41) 98888-7777', 'oi')).toBe('https://wa.me/5541988887777?text=oi')
    expect(accessWhatsappUrl('123', 'a b')).toBe('https://wa.me/?text=a%20b')
    expect(accessWhatsappUrl(null, 'x')).toBe('https://wa.me/?text=x')
  })
})

describe('validações e erros', () => {
  it('e-mail', () => {
    expect(isValidEmail('a@b.co')).toBe(true)
    expect(isValidEmail('a@b')).toBe(false)
  })
  it('erros do convite por status', () => {
    expect(inviteErrorText(402)).toMatch(/limite de funcionários/)
    expect(inviteErrorText(403)).toMatch(/permissão/)
    expect(inviteErrorText(409)).toMatch(/convite/)
    expect(inviteErrorText(undefined)).toMatch(/conexão/)
  })
  it('limite de convites (429): explica o limite, quando tentar e a alternativa', () => {
    expect(inviteErrorText(429, 300)).toBe('Esta loja atingiu o limite de convites por e-mail (10 por hora e 30 por dia). Tente de novo em 5 minutos. Quem já tem conta no ORDENA pode ser adicionado agora mesmo.')
    expect(inviteErrorText(429, 75_000)).toMatch(/Tente de novo em 21 horas\./)
    expect(inviteErrorText(429)).toMatch(/Tente de novo mais tarde\./)
    expect(inviteErrorText(429, Number.NaN)).toMatch(/mais tarde/)
  })
  it('waitText: minutos e horas arredondados para cima', () => {
    expect(waitText(1)).toBe('1 minuto')
    expect(waitText(61)).toBe('2 minutos')
    expect(waitText(3600)).toBe('1 hora')
    expect(waitText(3601)).toBe('2 horas')
  })
})
