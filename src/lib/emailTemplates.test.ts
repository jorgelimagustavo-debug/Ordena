import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { EMAIL_KINDS, EMAILS, LOGO_URL, renderEmail, SENDER_NAME } from './emailTemplates'

const file = (k: string) => readFileSync(`supabase/templates/${k}.html`, 'utf8')
const config = readFileSync('supabase/config.toml', 'utf8')
// palavras dos e-mails padrão do Supabase (em inglês) que não podem sobrar
const ENGLISH = /\b(confirm your|follow this link|reset password|you have been invited|magic link|log ?in|sign ?up|your email|click here|change email|enter the code)\b/i
const textOf = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\{\{[^}]*\}\}/g, ' ')

describe('e-mails do Supabase Auth', () => {
  it('arquivos em supabase/templates iguais ao gerador (rode scripts/build-email-templates.mjs)', () => {
    for (const k of EMAIL_KINDS) expect(file(k)).toBe(renderEmail(k))
  })

  it('config.toml aponta para os 6 arquivos com o mesmo assunto', () => {
    for (const k of EMAIL_KINDS) {
      expect(config).toContain(`[auth.email.template.${k}]\nsubject = "${EMAILS[k].subject}"\ncontent_path = "./supabase/templates/${k}.html"`)
    }
  })

  it('português do Brasil, assinatura Equipe Ordena e nenhuma grafia antiga', () => {
    expect(SENDER_NAME).toBe('Ordena')
    for (const k of EMAIL_KINDS) {
      const h = file(k)
      expect(h).toContain('<html lang="pt-BR"')
      expect(h).toContain('Equipe Ordena')
      expect(textOf(h)).not.toMatch(ENGLISH)
      expect(h).not.toMatch(/odena\b|rezend/i)
      expect(EMAILS[k].subject).toMatch(/Ordena$/)
    }
  })

  it('logo PNG por HTTPS com tamanho fixo e texto alternativo', () => {
    expect(LOGO_URL).toMatch(/^https:\/\/ordenaapp\.com\.br\/.+\.png$/)
    for (const k of EMAIL_KINDS) {
      expect(file(k)).toContain(`<img src="${LOGO_URL}" width="160" height="35" alt="ORDENA" style="display:block;width:160px;height:35px;border:0;`)
      expect(file(k)).not.toMatch(/\.svg|<style|<script|url\(/i)
    }
    const png = readFileSync('public/email/ordena-logo-email.png')
    expect(png.subarray(1, 4).toString()).toBe('PNG')
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([320, 71])
  })

  it('cada e-mail tem a variável que o Supabase precisa', () => {
    for (const k of EMAIL_KINDS) {
      const h = file(k)
      if (k === 'reauthentication') expect(h).toContain('{{ .Token }}')
      else expect(h.match(/\{\{ \.ConfirmationURL \}\}/g)?.length).toBe(3) // botão + link por extenso (endereço e texto)
    }
    expect(file('email_change')).toContain('{{ .NewEmail }}')
    expect(file('invite')).toContain('{{ if .Data.full_name }}')
  })
})
