import { describe, expect, it } from 'vitest'
import { isInviteLink, readAuthRedirectError, redirectErrorMessage, retryAfterSeconds, translateAuthError } from './authFlow'

describe('readAuthRedirectError', () => {
  it('lê o erro do fragmento (fluxo implícito do Supabase)', () => {
    const e = readAuthRedirectError({ hash: '#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired', search: '' })
    expect(e).toEqual({ code: 'otp_expired', description: 'Email link is invalid or has expired' })
  })
  it('lê o erro da query', () => {
    expect(readAuthRedirectError({ hash: '', search: '?error=server_error&error_description=x' })?.code).toBe('server_error')
  })
  it('ignora URLs sem erro (inclusive token válido)', () => {
    expect(readAuthRedirectError({ hash: '#access_token=abc&type=recovery', search: '?plano=pro' })).toBeNull()
  })
})

describe('mensagens', () => {
  it('link expirado de confirmação e de recuperação', () => {
    const e = { code: 'otp_expired', description: '' }
    expect(redirectErrorMessage(e, 'signup')).toMatch(/confirmação expirou/)
    expect(redirectErrorMessage(e, 'recovery')).toMatch(/redefinição de senha expirou/)
  })
  it('extrai o tempo de espera', () => {
    expect(retryAfterSeconds('For security purposes, you can only request this after 42 seconds.')).toBe(42)
    expect(retryAfterSeconds('outra coisa')).toBeNull()
  })
  it('traduz os erros comuns do Supabase Auth', () => {
    expect(translateAuthError({ message: 'For security purposes, you can only request this after 42 seconds.' })).toMatch(/aguarde 42 segundos/)
    expect(translateAuthError({ message: 'Error sending confirmation email' })).toMatch(/Não conseguimos enviar o e-mail/)
    expect(translateAuthError({ message: 'Error sending recovery email' })).toMatch(/Não conseguimos enviar o e-mail/)
    expect(translateAuthError({ message: 'Invalid login credentials', code: 'invalid_credentials' })).toBe('E-mail ou senha incorretos.')
    expect(translateAuthError({ message: 'Email not confirmed', code: 'email_not_confirmed' })).toMatch(/não foi confirmado/)
    expect(translateAuthError({ message: 'New password should be different from the old password.', code: 'same_password' })).toMatch(/diferente/)
    expect(translateAuthError({ message: 'Auth session missing!' })).toMatch(/sessão expirou/)
    expect(translateAuthError({ message: 'Failed to fetch' })).toMatch(/Sem conexão/)
  })
})

describe('isInviteLink', () => {
  it('reconhece o retorno do e-mail de convite com sessão', () => {
    expect(isInviteLink({ hash: '#access_token=abc&expires_in=3600&refresh_token=r&token_type=bearer&type=invite' })).toBe(true)
  })
  it('ignora recuperação, cadastro, convite sem token e convite com erro', () => {
    expect(isInviteLink({ hash: '#access_token=abc&type=recovery' })).toBe(false)
    expect(isInviteLink({ hash: '#access_token=abc&type=signup' })).toBe(false)
    expect(isInviteLink({ hash: '#type=invite' })).toBe(false)
    expect(isInviteLink({ hash: '#error=access_denied&error_code=otp_expired&type=invite&access_token=x' })).toBe(false)
    expect(isInviteLink({ hash: '' })).toBe(false)
  })
})

describe('senha vazada (proteção do Supabase Auth, ainda desligada em produção)', () => {
  const PWNED = 'Esta senha já apareceu em vazamentos de dados de outros sites. Por segurança, escolha uma senha diferente.'
  it('weak_password com motivo "pwned" (formato do AuthWeakPasswordError do supabase-js)', () => {
    expect(translateAuthError({ code: 'weak_password', status: 422, reasons: ['pwned'],
      message: 'Password is known to be weak and easy to guess, please choose a different one.' })).toBe(PWNED)
  })
  it('mensagem citando vazamento, sem o código', () => {
    expect(translateAuthError('Password has been found in a data breach')).toBe(PWNED)
  })
  it('senha curta continua com a mensagem de senha fraca', () => {
    expect(translateAuthError({ code: 'weak_password', reasons: ['length'], message: 'Password should be at least 8 characters.' }))
      .toBe('Senha fraca ou muito comum. Use pelo menos 8 caracteres, misturando letras e números.')
  })
  it('motivo de caracteres também continua como senha fraca', () => {
    expect(translateAuthError({ code: 'weak_password', reasons: ['characters'], message: 'Password should contain at least one character of each' }))
      .toMatch(/^Senha fraca/)
  })
})
