// Fluxo de autenticação: erros vindos dos links de e-mail, mensagens em português e intervalo entre reenvios.
import { useCallback, useEffect, useState } from 'react'

export interface AuthRedirectError { code: string; description: string }

const AUTH_PARAMS = ['error', 'error_code', 'error_description', 'sb']

// Os links do Supabase (confirmação, recuperação) voltam com o erro no fragmento (#error=...) ou na query.
// Lido uma única vez, antes de o cliente Supabase e o roteador mexerem na URL, e removido da barra de endereço.
export function readAuthRedirectError(loc: { hash: string; search: string } = window.location): AuthRedirectError | null {
  for (const raw of [loc.hash.replace(/^#/, ''), loc.search.replace(/^\?/, '')]) {
    const p = new URLSearchParams(raw)
    if (p.get('error') || p.get('error_code') || p.get('error_description')) {
      return { code: p.get('error_code') || p.get('error') || 'unknown', description: p.get('error_description') || '' }
    }
  }
  return null
}

function stripAuthParams() {
  const url = new URL(window.location.href)
  url.hash = ''
  for (const k of AUTH_PARAMS) url.searchParams.delete(k)
  window.history.replaceState(window.history.state, '', url.pathname + url.search)
}

let pending: AuthRedirectError | null = typeof window === 'undefined' ? null : readAuthRedirectError()

/**
 * O link do e-mail de convite da equipe (staff-invite) volta com `#access_token=...&type=invite`: a pessoa entra
 * com sessão, mas ainda sem senha. Lido na carga, antes de o cliente Supabase limpar o fragmento.
 */
export function isInviteLink(loc: { hash: string } = window.location): boolean {
  const p = new URLSearchParams(loc.hash.replace(/^#/, ''))
  return p.get('type') === 'invite' && !!p.get('access_token') && !p.get('error') && !p.get('error_code')
}

let invite = typeof window === 'undefined' ? false : isInviteLink()

/** Chegou por um link de convite e ainda não foi levado a criar a senha? (não consome) */
export function hasPendingInvite() { return invite }

/** Marca o convite como tratado (a tela de criar senha já abriu). */
export function clearPendingInvite() { invite = false }

/** Chamado na carga do app (antes de criar o cliente Supabase). */
export function captureAuthRedirect() { if (pending) stripAuthParams() }

/** Há um erro de link ainda não exibido? (não consome) */
export function hasPendingAuthRedirectError() { return pending !== null }

/** Lê o erro do link sem consumir (seguro mesmo que o React rode o inicializador de estado mais de uma vez). */
export function peekAuthRedirectError(): AuthRedirectError | null { return pending }

/** Marca o erro como exibido (chamar depois de montar a tela que o mostra). */
export function clearAuthRedirectError() { pending = null }

/** Hook: erro do link para esta tela; é descartado depois de exibido, para não reaparecer em outras telas. */
export function useAuthRedirectError(): AuthRedirectError | null {
  const [err] = useState(peekAuthRedirectError)
  useEffect(() => { if (err) clearAuthRedirectError() }, [err])
  return err
}

export function redirectErrorMessage(e: AuthRedirectError, context: 'signup' | 'recovery'): string {
  const expired = /otp_expired|expired|invalid/i.test(e.code + ' ' + e.description)
  if (context === 'recovery') {
    return expired
      ? 'Este link de redefinição de senha expirou ou já foi usado. Peça um novo abaixo.'
      : 'Não foi possível validar o link de redefinição de senha. Peça um novo abaixo.'
  }
  return expired
    ? 'Este link de confirmação expirou ou já foi usado. Se você já confirmou, basta entrar. Senão, informe seu e-mail e peça um novo link.'
    : 'Não foi possível confirmar seu e-mail por este link. Entre com seu e-mail e senha ou peça um novo link.'
}

/** Segundos de espera informados pelo Supabase ("...after 42 seconds"). */
export function retryAfterSeconds(msg: string): number | null {
  const m = /after (\d+) seconds?/i.exec(msg)
  return m ? Number(m[1]) : null
}

export function translateAuthError(err: { message?: string; code?: string; status?: number; reasons?: readonly string[] } | string | null | undefined): string {
  const msg = typeof err === 'string' ? err : err?.message ?? ''
  const code = typeof err === 'string' ? '' : err?.code ?? ''
  const reasons = typeof err === 'string' ? [] : err?.reasons ?? []
  const wait = retryAfterSeconds(msg)
  if (wait) return `Por segurança, aguarde ${wait} segundos antes de pedir outro e-mail.`
  if (code === 'over_email_send_rate_limit' || /email rate limit/i.test(msg))
    return 'Muitos e-mails enviados em pouco tempo. Aguarde alguns minutos e tente de novo.'
  if (code === 'over_request_rate_limit' || /rate limit/i.test(msg)) return 'Muitas tentativas seguidas. Aguarde um pouco e tente de novo.'
  if (/Error sending .*email/i.test(msg) || (code === 'unexpected_failure' && /mail/i.test(msg)))
    return 'Não conseguimos enviar o e-mail agora. Tente novamente em alguns minutos; se continuar, fale com o suporte.'
  if (code === 'invalid_credentials' || /Invalid login/i.test(msg)) return 'E-mail ou senha incorretos.'
  if (code === 'email_not_confirmed' || /Email not confirmed/i.test(msg)) return 'Seu e-mail ainda não foi confirmado. Abra o link que enviamos ou peça um novo abaixo.'
  if (code === 'user_already_exists' || /already registered/i.test(msg)) return 'Este e-mail já possui conta. Faça login ou recupere sua senha.'
  if (code === 'same_password' || /should be different from the old/i.test(msg)) return 'A nova senha precisa ser diferente da senha atual.'
  // Proteção contra senhas vazadas (Supabase Auth → Attack Protection, consulta o Have I Been Pwned): weak_password
  // com reasons ['pwned']. Mensagem própria, para a pessoa entender que a senha em si já circulou em vazamentos.
  if (reasons.includes('pwned') || /pwned|leaked|data breach/i.test(msg))
    return 'Esta senha já apareceu em vazamentos de dados de outros sites. Por segurança, escolha uma senha diferente.'
  if (code === 'weak_password' || /Password should be|weak|known to be/i.test(msg))
    return 'Senha fraca ou muito comum. Use pelo menos 8 caracteres, misturando letras e números.'
  if (code === 'email_address_invalid' || /invalid format|Unable to validate email/i.test(msg)) return 'Informe um e-mail válido.'
  if (code === 'signup_disabled' || /Signups not allowed/i.test(msg)) return 'Novos cadastros estão temporariamente desativados.'
  if (code === 'reauthentication_needed' || /reauthentic/i.test(msg)) return 'Por segurança, entre novamente antes de trocar a senha.'
  if (code === 'session_not_found' || /session missing|session_not_found|JWT expired/i.test(msg))
    return 'Sua sessão expirou. Peça um novo link de redefinição de senha.'
  if (/Failed to fetch|NetworkError|Load failed/i.test(msg)) return 'Sem conexão com o servidor. Verifique sua internet e tente de novo.'
  return msg || 'Não foi possível concluir. Tente novamente.'
}

export const RESEND_COOLDOWN = 60

const storeKey = (scope: string, email: string) => `ordena:cooldown:${scope}:${email.trim().toLowerCase()}`

/** Contagem regressiva por e-mail e tipo de envio, preservada se a página for recarregada. */
export function useCooldown(scope: string, email: string) {
  const read = useCallback(() => {
    if (!email) return 0
    const until = Number(localStorage.getItem(storeKey(scope, email)) || 0)
    return Math.max(0, Math.ceil((until - Date.now()) / 1000))
  }, [scope, email])
  const [left, setLeft] = useState(read)
  useEffect(() => { setLeft(read()) }, [read])
  useEffect(() => {
    if (left <= 0) return
    const t = setTimeout(() => setLeft(read()), 1000)
    return () => clearTimeout(t)
  }, [left, read])
  const start = useCallback((seconds = RESEND_COOLDOWN) => {
    if (!email) return
    localStorage.setItem(storeKey(scope, email), String(Date.now() + seconds * 1000))
    setLeft(seconds)
  }, [scope, email])
  return { left, start }
}
