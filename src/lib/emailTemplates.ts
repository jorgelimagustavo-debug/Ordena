// E-mails do Supabase Auth em português do Brasil, com a logo oficial e a assinatura "Equipe Ordena".
// Fonte única: `node scripts/build-email-templates.mjs` grava os HTMLs em supabase/templates/, que são
// usados pelo Supabase local (config.toml) e colados no painel de produção (docs/EMAILS.md).
// Compatível com Gmail e Outlook: tabelas, estilos no próprio elemento, imagem PNG por HTTPS com
// largura/altura fixas e texto alternativo, botão com o link também escrito por extenso.
// As expressões {{ ... }} são variáveis do Supabase Auth (Go templates) e são preenchidas no envio.

export const LOGO_URL = 'https://ordenaapp.com.br/email/ordena-logo-email.png'
export const LOGO_WIDTH = 160
export const LOGO_HEIGHT = 35
export const SITE_URL = 'https://ordenaapp.com.br'
export const SUPPORT = 'suporte@ordenaapp.com.br'
export const SENDER_NAME = 'Ordena'

export type EmailKind = 'confirmation' | 'invite' | 'recovery' | 'magic_link' | 'email_change' | 'reauthentication'

type Spec = {
  /** nome do template no painel do Supabase */
  panel: string
  subject: string
  preheader: string
  title: string
  paragraphs: string[]
  button?: { label: string; url: string }
  code?: string
  note: string
}

export const EMAILS: Record<EmailKind, Spec> = {
  confirmation: {
    panel: 'Confirm signup',
    subject: 'Confirme seu cadastro no Ordena',
    preheader: 'Falta só um passo para ativar sua conta.',
    title: 'Confirme seu e-mail',
    paragraphs: [
      'Olá! Recebemos o cadastro da conta <strong>{{ .Email }}</strong> no Ordena.',
      'Para ativar a conta e começar a configurar a sua loja, confirme o seu e-mail:',
    ],
    button: { label: 'Confirmar e-mail', url: '{{ .ConfirmationURL }}' },
    note: 'Se você não criou uma conta no Ordena, ignore este e-mail. Nenhuma conta será ativada sem a confirmação.',
  },
  invite: {
    panel: 'Invite user',
    subject: 'Você foi convidado para uma equipe no Ordena',
    preheader: 'Aceite o convite para entrar no painel da loja.',
    title: 'Você foi convidado',
    paragraphs: [
      '{{ if .Data.full_name }}Olá, {{ .Data.full_name }}!{{ else }}Olá!{{ end }} Você foi convidado para fazer parte da equipe de uma loja no Ordena.',
      'Para aceitar o convite e entrar no painel, use o botão abaixo:',
    ],
    button: { label: 'Aceitar convite', url: '{{ .ConfirmationURL }}' },
    note: 'Se você não esperava este convite, ignore este e-mail. Você não terá acesso a nenhuma loja sem aceitar.',
  },
  recovery: {
    panel: 'Reset password',
    subject: 'Redefina sua senha do Ordena',
    preheader: 'Use o link para criar uma nova senha.',
    title: 'Redefina sua senha',
    paragraphs: [
      'Recebemos um pedido para redefinir a senha da conta <strong>{{ .Email }}</strong> no Ordena.',
      'Para criar uma nova senha, use o botão abaixo:',
    ],
    button: { label: 'Criar nova senha', url: '{{ .ConfirmationURL }}' },
    note: 'Se você não pediu a troca de senha, ignore este e-mail. A sua senha atual continua valendo.',
  },
  magic_link: {
    panel: 'Magic link',
    subject: 'Seu link de acesso ao Ordena',
    preheader: 'Entre na sua conta com um clique.',
    title: 'Seu link de acesso',
    paragraphs: [
      'Recebemos um pedido de acesso à conta <strong>{{ .Email }}</strong> no Ordena.',
      'Para entrar, use o botão abaixo:',
    ],
    button: { label: 'Entrar no Ordena', url: '{{ .ConfirmationURL }}' },
    note: 'Se você não pediu este acesso, ignore este e-mail. Ninguém entra na sua conta sem este link.',
  },
  email_change: {
    panel: 'Change email address',
    subject: 'Confirme seu novo e-mail no Ordena',
    preheader: 'Confirme a troca do e-mail da sua conta.',
    title: 'Confirme a troca de e-mail',
    paragraphs: [
      'Recebemos um pedido para trocar o e-mail da sua conta no Ordena de <strong>{{ .Email }}</strong> para <strong>{{ .NewEmail }}</strong>.',
      'Para confirmar a troca, use o botão abaixo:',
    ],
    button: { label: 'Confirmar novo e-mail', url: '{{ .ConfirmationURL }}' },
    note: `Se você não pediu esta troca, ignore este e-mail e escreva para ${SUPPORT}.`,
  },
  reauthentication: {
    panel: 'Reauthentication',
    subject: 'Seu código de confirmação do Ordena',
    preheader: 'Use o código para confirmar a operação.',
    title: 'Seu código de confirmação',
    paragraphs: ['Use o código abaixo para confirmar a operação na sua conta do Ordena:'],
    code: '{{ .Token }}',
    note: 'Se você não pediu este código, ignore este e-mail e troque a sua senha.',
  },
}

export const EMAIL_KINDS = Object.keys(EMAILS) as EmailKind[]

const FONT = "Arial, Helvetica, sans-serif"
const INK = '#1C1917'
const MUTED = '#57534E'
const PAPER = '#FAFAF9'
const LINE = '#E7E5E4'
const ACCENT = '#C2410C' // laranja da marca escurecido: texto branco com contraste AA

function button(label: string, url: string): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 24px 0;">
                <tr>
                  <td align="center" bgcolor="${ACCENT}" style="border-radius:8px;background-color:${ACCENT};">
                    <a href="${url}" target="_blank" style="display:inline-block;padding:14px 28px;font-family:${FONT};font-size:16px;font-weight:bold;line-height:20px;color:#FFFFFF;text-decoration:none;border-radius:8px;border:1px solid ${ACCENT};">${label}</a>
                  </td>
                </tr>
              </table>
              <p style="margin:0 0 8px 0;font-family:${FONT};font-size:13px;line-height:20px;color:${MUTED};">Se o botão não funcionar, copie e cole este endereço no navegador:</p>
              <p style="margin:0 0 24px 0;font-family:${FONT};font-size:13px;line-height:20px;word-break:break-all;"><a href="${url}" target="_blank" style="color:${ACCENT};text-decoration:underline;">${url}</a></p>`
}

function codeBlock(code: string): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 24px 0;">
                <tr>
                  <td bgcolor="${PAPER}" style="border:1px solid ${LINE};border-radius:8px;background-color:${PAPER};padding:14px 24px;font-family:'Courier New', Courier, monospace;font-size:28px;font-weight:bold;letter-spacing:6px;color:${INK};">${code}</td>
                </tr>
              </table>`
}

export function renderEmail(kind: EmailKind): string {
  const e = EMAILS[kind]
  const body = e.paragraphs
    .map((p) => `<p style="margin:0 0 16px 0;font-family:${FONT};font-size:16px;line-height:24px;color:${INK};">${p}</p>`)
    .join('\n              ')
  const action = e.button ? button(e.button.label, e.button.url) : e.code ? codeBlock(e.code) : ''
  return `<!DOCTYPE html>
<html lang="pt-BR" xmlns="http://www.w3.org/1999/xhtml">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="x-apple-disable-message-reformatting">
  <meta name="color-scheme" content="light">
  <meta name="supported-color-schemes" content="light">
  <title>${e.subject}</title>
</head>
<body style="margin:0;padding:0;background-color:${PAPER};">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:${PAPER};font-size:1px;line-height:1px;">${e.preheader}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${PAPER}" style="background-color:${PAPER};">
    <tr>
      <td align="center" style="padding:32px 16px;">
        <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;">
          <tr>
            <td style="padding:0 0 20px 0;">
              <a href="${SITE_URL}" target="_blank" style="text-decoration:none;"><img src="${LOGO_URL}" width="${LOGO_WIDTH}" height="${LOGO_HEIGHT}" alt="ORDENA" style="display:block;width:${LOGO_WIDTH}px;height:${LOGO_HEIGHT}px;border:0;outline:none;text-decoration:none;"></a>
            </td>
          </tr>
          <tr>
            <td bgcolor="#FFFFFF" style="background-color:#FFFFFF;border:1px solid ${LINE};border-radius:12px;padding:32px;">
              <h1 style="margin:0 0 16px 0;font-family:${FONT};font-size:22px;line-height:30px;font-weight:bold;color:${INK};">${e.title}</h1>
              ${body}
              ${action}
              <p style="margin:0 0 24px 0;font-family:${FONT};font-size:14px;line-height:22px;color:${MUTED};">${e.note}</p>
              <p style="margin:0;font-family:${FONT};font-size:16px;line-height:24px;color:${INK};">Abraços,<br><strong>Equipe Ordena</strong></p>
            </td>
          </tr>
          <tr>
            <td style="padding:20px 8px 0 8px;font-family:${FONT};font-size:12px;line-height:18px;color:${MUTED};">
              Este é um e-mail automático do Ordena. Para falar com a gente, escreva para <a href="mailto:${SUPPORT}" style="color:${MUTED};text-decoration:underline;">${SUPPORT}</a>.<br>
              <a href="${SITE_URL}" target="_blank" style="color:${MUTED};text-decoration:underline;">ordenaapp.com.br</a>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>
`
}
