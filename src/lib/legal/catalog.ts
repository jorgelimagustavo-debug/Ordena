// Catálogo dos documentos legais em preparação (docs/legal). Todos são RASCUNHO até o proprietário publicar.
import { SUPPORT_EMAIL } from '@/components/LegalLinks'

export type LegalKind = 'terms' | 'privacy' | 'saas_license' | 'cancellation' | 'cookies' | 'security' | 'dpa'
export interface LegalEntry { slug: string; kind: LegalKind; file: string; title: string; audience: string; summary: string }

export const LEGAL_VERSION = '0.1-rascunho'

export const LEGAL_DOCS: LegalEntry[] = [
  { slug: 'termos-de-uso', kind: 'terms', file: '01-termos-de-uso.md', title: 'Termos de Uso', audience: 'Todos', summary: 'Regras de uso do ORDENA por lojistas, equipes e clientes.' },
  { slug: 'politica-de-privacidade', kind: 'privacy', file: '02-politica-de-privacidade.md', title: 'Política de Privacidade', audience: 'Todos', summary: 'Quais dados tratamos, para quê, com quem e como exercer seus direitos.' },
  { slug: 'contrato-de-licenca', kind: 'saas_license', file: '03-contrato-de-licenca-saas.md', title: 'Contrato de Licença de Uso (SaaS)', audience: 'Lojistas', summary: 'Licença, planos, pagamento, suporte e responsabilidades.' },
  { slug: 'politica-de-cancelamento', kind: 'cancellation', file: '04-politica-de-cancelamento.md', title: 'Política de Cancelamento', audience: 'Lojistas', summary: 'Como cancelar, arrependimento, inadimplência e devoluções.' },
  { slug: 'politica-de-cookies', kind: 'cookies', file: '05-politica-de-cookies.md', title: 'Política de Cookies e Armazenamento', audience: 'Todos', summary: 'O que fica guardado no seu navegador e como apagar.' },
  { slug: 'politica-de-seguranca', kind: 'security', file: '06-politica-de-seguranca.md', title: 'Política de Segurança', audience: 'Todos', summary: 'Medidas de segurança e como relatar uma vulnerabilidade.' },
  { slug: 'anexo-de-protecao-de-dados', kind: 'dpa', file: '07-anexo-protecao-de-dados.md', title: 'Anexo de Proteção de Dados', audience: 'Lojistas', summary: 'Papéis de controlador e operador, suboperadores e incidentes.' },
]

export const legalBySlug = (slug: string | undefined) => LEGAL_DOCS.find((d) => d.slug === slug) ?? null
export const legalByKind = (kind: string) => LEGAL_DOCS.find((d) => d.kind === kind) ?? null

// ---- Solicitação do titular (LGPD, art. 18) -----------------------------------------------------
export const REQUEST_TYPES = [
  { key: 'confirm', label: 'Saber se vocês tratam meus dados' },
  { key: 'access', label: 'Receber uma cópia dos meus dados' },
  { key: 'correct', label: 'Corrigir dados incompletos ou errados' },
  { key: 'delete', label: 'Excluir ou anonimizar meus dados' },
  { key: 'portability', label: 'Portabilidade dos meus dados' },
  { key: 'sharing', label: 'Saber com quem meus dados foram compartilhados' },
  { key: 'revoke', label: 'Revogar consentimento (por exemplo, de marketing)' },
  { key: 'other', label: 'Outro pedido sobre privacidade' },
] as const
export type RequestType = (typeof REQUEST_TYPES)[number]['key']

export const REQUESTER_ROLES = [
  { key: 'customer', label: 'Sou cliente de uma loja que usa o ORDENA' },
  { key: 'merchant', label: 'Tenho conta no painel (lojista ou equipe)' },
  { key: 'other', label: 'Outro' },
] as const
export type RequesterRole = (typeof REQUESTER_ROLES)[number]['key']

export interface SubjectRequest { type: RequestType; role: RequesterRole; name: string; contact: string; store?: string; details?: string }

const clip = (s: string | undefined, n: number) => (s ?? '').replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n)

/** Valida o mínimo para atender: tipo, quem pede, nome e um contato. Não pede CPF nem documento. */
export function validateSubjectRequest(r: SubjectRequest): string | null {
  if (!REQUEST_TYPES.some((t) => t.key === r.type)) return 'Escolha o que você quer pedir.'
  if (!REQUESTER_ROLES.some((t) => t.key === r.role)) return 'Diga como você usa o ORDENA.'
  if (clip(r.name, 120).length < 2) return 'Informe seu nome.'
  const c = clip(r.contact, 120)
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(c) && c.replace(/\D/g, '').length < 10) return 'Informe um e-mail ou telefone com DDD para resposta.'
  if (r.role === 'customer' && clip(r.store, 120).length < 2) return 'Informe a loja em que você fez o pedido.'
  return null
}

/** Monta o e-mail (mailto:) que a pessoa envia pelo próprio aplicativo. Nada é gravado no ORDENA por esta tela. */
export function subjectRequestMailto(r: SubjectRequest, to = SUPPORT_EMAIL): string {
  const type = REQUEST_TYPES.find((t) => t.key === r.type)!.label
  const role = REQUESTER_ROLES.find((t) => t.key === r.role)!.label
  const subject = `[LGPD] ${type}`
  const body = [
    'Solicitação de titular de dados (LGPD, art. 18)',
    '',
    `Pedido: ${type}`,
    `Quem pede: ${role}`,
    `Nome: ${clip(r.name, 120)}`,
    `Contato para resposta: ${clip(r.contact, 120)}`,
    r.store ? `Loja: ${clip(r.store, 120)}` : null,
    r.details ? `Detalhes: ${clip(r.details, 1000)}` : null,
    '',
    'Não envie senhas, número de cartão nem documentos por este e-mail. Se for preciso confirmar sua identidade, responderemos com as instruções.',
  ].filter((l) => l !== null).join('\n')
  return `mailto:${to}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`
}
