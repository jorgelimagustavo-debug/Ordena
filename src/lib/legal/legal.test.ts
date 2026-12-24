import { readFileSync, readdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parseInline, parseMarkdown, slugify } from './markdown'
import { LEGAL_DOCS, legalByKind, legalBySlug, subjectRequestMailto, validateSubjectRequest, type SubjectRequest } from './catalog'

const dir = new URL('../../../docs/legal/', import.meta.url)
const read = (f: string) => readFileSync(new URL(f, dir), 'utf8')

describe('leitor de markdown', () => {
  it('títulos, parágrafos, listas e citação', () => {
    const b = parseMarkdown('# Título\n\n> **RASCUNHO** aviso\n\nTexto um\ncontinua.\n\n- item **forte**\n- outro\n\n1. um\n2. dois\n\n## 2. Seção é boa')
    expect(b.map((x) => x.type)).toEqual(['h1', 'quote', 'p', 'ul', 'ol', 'h2'])
    expect(b[2]).toEqual({ type: 'p', inlines: [{ kind: 'text', text: 'Texto um continua.' }] })
    expect(b[3]).toMatchObject({ items: [[{ kind: 'text', text: 'item ' }, { kind: 'strong', text: 'forte' }], [{ kind: 'text', text: 'outro' }]] })
    expect(b[5]).toMatchObject({ id: '2-secao-e-boa' })
  })
  it('HTML vira texto literal, nunca marcação', () => {
    const b = parseMarkdown('<script>alert(1)</script> e <b>x</b>')
    expect(b).toEqual([{ type: 'p', inlines: [{ kind: 'text', text: '<script>alert(1)</script> e <b>x</b>' }] }])
  })
  it('código e itálico simples', () => {
    expect(parseInline('use `wa.me` e *localStorage*')).toEqual([
      { kind: 'text', text: 'use ' }, { kind: 'code', text: 'wa.me' }, { kind: 'text', text: ' e localStorage' }])
  })
  it('tabelas são ignoradas', () => {
    expect(parseMarkdown('| a | b |\n|---|---|\n| 1 | 2 |')).toEqual([])
  })
  it('slugify remove acentos', () => expect(slugify('Política de Privacidade!')).toBe('politica-de-privacidade'))
})

describe('documentos legais', () => {
  it('catálogo cobre os 7 tipos, com slugs únicos e arquivo existente', () => {
    const files = readdirSync(dir).filter((f) => /^0\d-.*\.md$/.test(f))
    expect(LEGAL_DOCS).toHaveLength(7)
    expect(new Set(LEGAL_DOCS.map((d) => d.slug)).size).toBe(7)
    expect(new Set(LEGAL_DOCS.map((d) => d.kind))).toEqual(new Set(['terms', 'privacy', 'saas_license', 'cancellation', 'cookies', 'security', 'dpa']))
    for (const d of LEGAL_DOCS) expect(files).toContain(d.file)
    expect(legalBySlug('termos-de-uso')?.kind).toBe('terms')
    expect(legalByKind('dpa')?.slug).toBe('anexo-de-protecao-de-dados')
    expect(legalBySlug('nao-existe')).toBeNull()
  })
  it.each(LEGAL_DOCS.map((d) => d.file))('%s: marcado como rascunho e sem afirmações proibidas', (f) => {
    const md = read(f)
    expect(md).toMatch(/RASCUNHO v0\.1 — não vigente/)
    expect(parseMarkdown(md)[0].type).toBe('h1')
    expect(md).not.toMatch(/\b\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\b/) // nenhum CNPJ
    expect(md).not.toMatch(/\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/) // nenhum CPF
    expect(md).not.toMatch(/certificad[oa] (ISO|SOC)|em conformidade total|100% (conforme|LGPD)|isento de responsabilidade/i)
    expect(md).not.toMatch(/sk_live|service_role|eyJhbGci/i)
  })
  it('segurança nega certificação; contrato não isenta o estabelecimento', () => {
    expect(read('06-politica-de-seguranca.md')).toMatch(/não possui certificação/)
    expect(read('07-anexo-protecao-de-dados.md')).toMatch(/não transfere ao ORDENA as responsabilidades legais do Estabelecimento/)
    expect(read('01-termos-de-uso.md')).toMatch(/Nada nestes termos afasta a responsabilidade do estabelecimento/)
  })
})

describe('solicitação do titular', () => {
  const base: SubjectRequest = { type: 'delete', role: 'customer', name: 'Ana', contact: 'ana@exemplo.com', store: 'Pizzaria X' }
  it('valida o mínimo, sem pedir documento', () => {
    expect(validateSubjectRequest(base)).toBeNull()
    expect(validateSubjectRequest({ ...base, name: ' ' })).toMatch(/nome/)
    expect(validateSubjectRequest({ ...base, contact: 'abc' })).toMatch(/e-mail ou telefone/)
    expect(validateSubjectRequest({ ...base, contact: '(41) 99999-0000' })).toBeNull()
    expect(validateSubjectRequest({ ...base, store: '' })).toMatch(/loja/)
    expect(validateSubjectRequest({ ...base, role: 'merchant', store: '' })).toBeNull()
    expect(validateSubjectRequest({ ...base, type: 'x' as never })).toMatch(/pedir/)
  })
  it('monta o mailto com assunto e corpo codificados e sem quebra de cabeçalho', () => {
    const href = subjectRequestMailto({ ...base, name: 'Ana\r\nBcc: x@y.z', details: 'linha 1\nlinha 2' }, 'suporte@ex.com')
    expect(href.startsWith('mailto:suporte@ex.com?subject=')).toBe(true)
    const body = decodeURIComponent(href.split('&body=')[1])
    expect(decodeURIComponent(href.split('subject=')[1].split('&')[0])).toBe('[LGPD] Excluir ou anonimizar meus dados')
    expect(body).toContain('Nome: Ana Bcc: x@y.z')
    expect(body).toContain('Detalhes: linha 1 linha 2')
    expect(body).toContain('Loja: Pizzaria X')
    expect(href).not.toMatch(/[\r\n]/)
  })
})
