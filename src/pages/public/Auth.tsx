import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { supabase } from '@/lib/supabase'
import { redirectErrorMessage, retryAfterSeconds, translateAuthError, useAuthRedirectError, useCooldown } from '@/lib/authFlow'
import { Button, Field, Input, Spinner } from '@/components/ui'
import { Logo } from '@/components/Logo'

function AuthLayout({ title, children, footer }: { title: string; children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-stone-50 p-4">
      <div className="w-full max-w-sm">
        <Link to="/" className="flex justify-center"><Logo /></Link>
        <div className="mt-6 rounded-2xl border border-stone-200 bg-white p-6">
          <h1 className="text-lg font-semibold">{title}</h1>
          <div className="mt-4">{children}</div>
        </div>
        {footer && <div className="mt-4 text-center text-sm text-stone-600">{footer}</div>}
      </div>
    </div>
  )
}

const Alert = ({ children }: { children: ReactNode }) => <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{children}</p>
const Notice = ({ children }: { children: ReactNode }) => <p role="status" className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{children}</p>
const Warn = ({ children }: { children: ReactNode }) => <p role="status" className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">{children}</p>

const confirmRedirect = (plan?: string | null) => `${location.origin}/onboarding${plan ? `?plano=${encodeURIComponent(plan)}` : ''}`
const recoveryRedirect = () => `${location.origin}/redefinir-senha`
const validEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim())

/** Botão "Reenviar e-mail de confirmação" com intervalo mínimo entre envios. */
export function ResendConfirmation({ email, plan, startCooling }: { email: string; plan?: string | null; startCooling?: boolean }) {
  const { left, start } = useCooldown('signup', email)
  const [state, setState] = useState<{ ok?: string; error?: string }>({})
  const [loading, setLoading] = useState(false)
  // logo após o cadastro o Supabase já enviou um e-mail: começa contando
  useEffect(() => { if (startCooling && email && left === 0) start() }, [startCooling, email]) // eslint-disable-line react-hooks/exhaustive-deps

  async function resend() {
    if (!validEmail(email)) return setState({ error: 'Informe um e-mail válido para reenviar a confirmação.' })
    setLoading(true); setState({})
    const { error } = await supabase.auth.resend({ type: 'signup', email: email.trim(), options: { emailRedirectTo: confirmRedirect(plan) } })
    setLoading(false)
    if (error) {
      const wait = retryAfterSeconds(error.message)
      if (wait) start(wait)
      return setState({ error: translateAuthError(error) })
    }
    start()
    setState({ ok: `Enviamos um novo link para ${email.trim()}. Pode levar alguns minutos; confira também o spam e as promoções.` })
  }

  return (
    <div className="space-y-2">
      {state.ok && <Notice>{state.ok}</Notice>}
      {state.error && <Alert>{state.error}</Alert>}
      <Button type="button" variant="secondary" className="w-full" loading={loading} disabled={left > 0 || loading} onClick={resend}>
        {left > 0 ? `Reenviar e-mail em ${left}s` : 'Reenviar e-mail de confirmação'}
      </Button>
    </div>
  )
}

// O e-mail passa entre as telas pelo estado do roteador, nunca pela URL (não fica em histórico, logs ou Referer).
function emailFromState(state: unknown): string {
  const e = (state as { email?: unknown } | null)?.email
  return typeof e === 'string' ? e : ''
}

export function Login() {
  const nav = useNavigate()
  const [params] = useSearchParams()
  const linkError = useAuthRedirectError()
  const location = useLocation()
  const [email, setEmail] = useState(() => emailFromState(location.state))
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [unconfirmed, setUnconfirmed] = useState(false)
  const [loading, setLoading] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault(); setLoading(true); setError(''); setUnconfirmed(false)
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
    setLoading(false)
    if (error) {
      setUnconfirmed(error.code === 'email_not_confirmed' || /not confirmed/i.test(error.message))
      return setError(translateAuthError(error))
    }
    const next = params.get('next')
    nav(next && next.startsWith('/') && !next.startsWith('//') ? next : '/app')
  }

  return (
    <AuthLayout title="Entrar" footer={<>Ainda não tem conta? <Link to="/cadastro" className="font-medium text-stone-900 underline">Criar conta</Link></>}>
      <form onSubmit={submit} className="space-y-4">
        {linkError && <Warn>{redirectErrorMessage(linkError, 'signup')}</Warn>}
        <Field label="E-mail"><Input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
        <Field label="Senha"><Input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
        {error && <Alert>{error}</Alert>}
        <Button type="submit" loading={loading} className="w-full">Entrar</Button>
        {(unconfirmed || linkError) && <ResendConfirmation email={email} plan={params.get('plano')} />}
        <Link to="/recuperar-senha" state={{ email: email.trim() }}
          className="block w-full text-center text-sm text-stone-600 hover:underline">Esqueci minha senha</Link>
      </form>
    </AuthLayout>
  )
}

export function Signup() {
  const nav = useNavigate()
  const [params] = useSearchParams()
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [accept, setAccept] = useState(false)
  const [error, setError] = useState('')
  const [exists, setExists] = useState(false)
  const [sent, setSent] = useState(false)
  const [loading, setLoading] = useState(false)
  const plan = params.get('plano') ?? ''

  async function submit(e: FormEvent) {
    e.preventDefault(); setExists(false)
    if (password.length < 8) return setError('A senha deve ter pelo menos 8 caracteres.')
    if (!accept) return setError('É necessário aceitar os termos e a política de privacidade.')
    setLoading(true); setError('')
    const { data, error } = await supabase.auth.signUp({
      email: email.trim(), password,
      options: { data: { full_name: name.trim() }, emailRedirectTo: confirmRedirect(plan) },
    })
    setLoading(false)
    if (error) {
      setExists(error.code === 'user_already_exists' || /already registered/i.test(error.message))
      return setError(translateAuthError(error))
    }
    // Com confirmação ativa, um e-mail já confirmado volta sem identidades (o Supabase não revela que existe).
    if (data.user && !data.session && data.user.identities?.length === 0) {
      setExists(true)
      return setError('Este e-mail já possui conta. Faça login ou recupere sua senha.')
    }
    if (data.session) {
      await supabase.from('profiles').upsert({ id: data.session.user.id, full_name: name.trim() })
      nav(`/onboarding${plan ? `?plano=${encodeURIComponent(plan)}` : ''}`)
    } else setSent(true)
  }

  if (sent) return (
    <AuthLayout title="Confirme seu e-mail" footer={<>Já confirmou? <Link to="/entrar" state={{ email: email.trim() }} className="font-medium text-stone-900 underline">Entrar</Link></>}>
      <div className="space-y-4 text-sm text-stone-600">
        <p>Enviamos um link de confirmação para <strong className="break-all text-stone-900">{email.trim()}</strong>.</p>
        <ol className="list-decimal space-y-1 pl-5">
          <li>Abra o e-mail da <strong>ORDENA</strong> (confira também o spam e as promoções).</li>
          <li>Toque em confirmar: você volta direto para o cadastro do seu estabelecimento.</li>
        </ol>
        <p>Não chegou em alguns minutos? Reenvie abaixo.</p>
        <ResendConfirmation email={email} plan={plan} startCooling />
        <button type="button" className="w-full text-center text-stone-600 hover:underline" onClick={() => { setSent(false); setPassword('') }}>
          Digitei o e-mail errado
        </button>
      </div>
    </AuthLayout>
  )

  return (
    <AuthLayout title="Criar conta" footer={<>Já tem conta? <Link to="/entrar" className="font-medium text-stone-900 underline">Entrar</Link></>}>
      <form onSubmit={submit} className="space-y-4">
        <Field label="Seu nome"><Input required autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="E-mail"><Input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
        <Field label="Senha" hint="Mínimo de 8 caracteres"><Input type="password" required minLength={8} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
        <label className="flex items-start gap-2 text-xs text-stone-600">
          <input type="checkbox" className="mt-0.5 accent-stone-900" checked={accept} onChange={(e) => setAccept(e.target.checked)} />
          <span>Li e aceito os <a href="/termos" target="_blank" rel="noopener" className="font-medium text-stone-900 underline">Termos de Uso</a> e a <a href="/privacidade" target="_blank" rel="noopener" className="font-medium text-stone-900 underline">Política de Privacidade</a> (LGPD).</span>
        </label>
        {error && <Alert>{error}</Alert>}
        {exists && (
          <p className="text-center text-sm">
            <Link to="/entrar" state={{ email: email.trim() }} className="font-medium underline">Entrar</Link>
            {' · '}
            <Link to="/recuperar-senha" state={{ email: email.trim() }} className="font-medium underline">Recuperar senha</Link>
          </p>
        )}
        <Button type="submit" loading={loading} className="w-full">Criar conta</Button>
      </form>
    </AuthLayout>
  )
}

/** Pede o link de redefinição. A resposta é sempre a mesma, exista ou não a conta (não revela e-mails cadastrados). */
export function ForgotPassword({ notice }: { notice?: string }) {
  const location = useLocation()
  const [email, setEmail] = useState(() => emailFromState(location.state))
  const { left, start } = useCooldown('recovery', email)
  const [sentTo, setSentTo] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!validEmail(email)) return setError('Informe um e-mail válido.')
    setLoading(true); setError(''); setSentTo('')
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: recoveryRedirect() })
    setLoading(false)
    if (error) {
      const wait = retryAfterSeconds(error.message)
      if (wait) start(wait)
      return setError(translateAuthError(error))
    }
    start(); setSentTo(email.trim())
  }

  return (
    <AuthLayout title="Recuperar senha" footer={<>Lembrou a senha? <Link to="/entrar" state={{ email: email.trim() }} className="font-medium text-stone-900 underline">Entrar</Link></>}>
      <form onSubmit={submit} className="space-y-4">
        {notice && <Warn>{notice}</Warn>}
        {!notice && !sentTo && <p className="text-sm text-stone-600">Informe o e-mail da sua conta. Enviaremos um link para você criar uma nova senha.</p>}
        <Field label="E-mail"><Input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
        {sentTo && (
          <Notice>
            Se existir uma conta com <strong className="break-all">{sentTo}</strong>, você receberá um link em alguns minutos.
            Confira também o spam. O link vale por tempo limitado e só pode ser usado uma vez.
          </Notice>
        )}
        {error && <Alert>{error}</Alert>}
        <Button type="submit" loading={loading} disabled={left > 0 || loading} className="w-full">
          {left > 0 ? `Enviar de novo em ${left}s` : sentTo ? 'Enviar de novo' : 'Enviar link'}
        </Button>
      </form>
    </AuthLayout>
  )
}

/** Destino do link de recuperação: o cliente Supabase cria a sessão a partir da URL; aqui só definimos a nova senha. */
export function ResetPassword() {
  const nav = useNavigate()
  const linkError = useAuthRedirectError()
  const [status, setStatus] = useState<'checking' | 'ready' | 'invalid' | 'done'>(linkError ? 'invalid' : 'checking')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    if (linkError) return
    let alive = true
    // getSession aguarda o cliente terminar de ler o token do link
    supabase.auth.getSession().then(({ data }) => { if (alive) setStatus(data.session ? 'ready' : 'invalid') })
    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      if (alive && session && (event === 'PASSWORD_RECOVERY' || event === 'SIGNED_IN')) setStatus('ready')
    })
    return () => { alive = false; sub.subscription.unsubscribe() }
  }, [linkError])

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (password.length < 8) return setError('A senha deve ter pelo menos 8 caracteres.')
    if (password !== confirm) return setError('As senhas não coincidem.')
    setLoading(true); setError('')
    const { error } = await supabase.auth.updateUser({ password })
    setLoading(false)
    if (error) {
      if (error.name === 'AuthSessionMissingError' || error.code === 'session_not_found') return setStatus('invalid')
      return setError(translateAuthError(error))
    }
    setStatus('done')
  }

  if (status === 'checking') return <AuthLayout title="Nova senha"><div className="flex justify-center py-6"><Spinner /></div></AuthLayout>
  if (status === 'invalid') return (
    <ForgotPassword notice={linkError ? redirectErrorMessage(linkError, 'recovery')
      : 'Para criar uma nova senha, abra o link enviado ao seu e-mail. Se ele expirou, peça outro abaixo.'} />
  )
  if (status === 'done') return (
    <AuthLayout title="Senha alterada">
      <div className="space-y-4">
        <Notice>Sua senha foi alterada com sucesso. Use a nova senha nos próximos acessos.</Notice>
        <Button className="w-full" onClick={() => nav('/app', { replace: true })}>Continuar para o painel</Button>
      </div>
    </AuthLayout>
  )
  return (
    <AuthLayout title="Crie uma nova senha">
      <form onSubmit={submit} className="space-y-4">
        <Field label="Nova senha" hint="Mínimo de 8 caracteres"><Input type="password" required minLength={8} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
        <Field label="Repita a nova senha"><Input type="password" required autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} /></Field>
        {error && <Alert>{error}</Alert>}
        <Button type="submit" loading={loading} className="w-full">Salvar nova senha</Button>
      </form>
    </AuthLayout>
  )
}
