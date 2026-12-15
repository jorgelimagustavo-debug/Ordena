import { useEffect, useId, useState, type ComponentProps, type FormEvent, type ReactNode } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { supabase } from '@/lib/supabase'
import { clearPendingInvite, redirectErrorMessage, retryAfterSeconds, translateAuthError, useAuthRedirectError, useCooldown } from '@/lib/authFlow'
import { Eye, EyeOff } from 'lucide-react'
import { Alert as Box, Button, Field, Input, Spinner } from '@/components/ui'
import { Logo } from '@/components/Logo'

function AuthLayout({ title, children, footer }: { title: string; children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="flex min-h-dvh items-start justify-center bg-paper p-4 pt-[max(2.5rem,env(safe-area-inset-top))] sm:items-center sm:pt-4">
      <main className="w-full max-w-sm">
        <Link to="/" aria-label="ORDENA, página inicial" className="mx-auto flex min-h-11 w-fit items-center justify-center rounded-control"><Logo /></Link>
        <div className="mt-6 rounded-sheet border border-line bg-white p-6 shadow-e1">
          <h1 className="text-xl font-bold tracking-tight text-ink">{title}</h1>
          <div className="mt-5">{children}</div>
        </div>
        {footer && <div className="mt-4 text-center text-sm text-stone-600">{footer}</div>}
      </main>
    </div>
  )
}

// avisos com as peças do Design System (mesmos papéis de antes: erro anunciado como alerta, os demais como status)
const Alert = ({ children }: { children: ReactNode }) => <Box tone="danger">{children}</Box>
const Notice = ({ children }: { children: ReactNode }) => <Box tone="success">{children}</Box>
const Warn = ({ children }: { children: ReactNode }) => <Box tone="warning">{children}</Box>
const footLink = 'inline-flex min-h-11 items-center px-1 font-semibold text-ink underline underline-offset-2'

/** Senha com botão de mostrar/esconder. O botão fica fora do rótulo: o nome do campo continua só "Senha". */
function PasswordField({ label, hint, ...p }: { label: string; hint?: string } & ComponentProps<'input'>) {
  const id = useId()
  const [show, setShow] = useState(false)
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-sm font-medium text-stone-700">{label}</label>
      <div className="relative">
        <Input {...p} id={id} type={show ? 'text' : 'password'} aria-describedby={hint ? `${id}-h` : undefined} className="pr-12" />
        <button type="button" onClick={() => setShow((v) => !v)} aria-pressed={show} aria-controls={id}
          // sem a palavra "senha" no nome: getByLabel('Senha') e leitores de tela continuam achando só o campo
          aria-label={show ? 'Esconder o que foi digitado' : 'Mostrar o que foi digitado'} title={show ? 'Esconder senha' : 'Mostrar senha'}
          className="absolute inset-y-0 right-0 grid w-11 place-items-center rounded-r-control text-stone-500 hover:text-ink">
          {show ? <EyeOff className="size-5" aria-hidden /> : <Eye className="size-5" aria-hidden />}
        </button>
      </div>
      {hint && <span id={`${id}-h`} className="block text-xs text-stone-500">{hint}</span>}
    </div>
  )
}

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
      <Button type="button" variant="secondary" className="min-h-11 w-full" loading={loading} disabled={left > 0 || loading} onClick={resend}>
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
    <AuthLayout title="Entrar" footer={<>Ainda não tem conta? <Link to="/cadastro" className={footLink}>Criar conta</Link></>}>
      <form onSubmit={submit} className="space-y-4">
        {linkError && <Warn>{redirectErrorMessage(linkError, 'signup')}</Warn>}
        <Field label="E-mail"><Input type="email" autoComplete="email" autoCapitalize="none" spellCheck={false} required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
        <PasswordField label="Senha" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        {error && <Alert>{error}</Alert>}
        <Button type="submit" loading={loading} className="min-h-11 w-full">Entrar</Button>
        {(unconfirmed || linkError) && <ResendConfirmation email={email} plan={params.get('plano')} />}
        <Link to="/recuperar-senha" state={{ email: email.trim() }}
          className="flex min-h-11 w-full items-center justify-center rounded-control text-sm font-medium text-stone-700 underline-offset-2 hover:underline">Esqueci minha senha</Link>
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
    <AuthLayout title="Confirme seu e-mail" footer={<>Já confirmou? <Link to="/entrar" state={{ email: email.trim() }} className={footLink}>Entrar</Link></>}>
      <div className="space-y-4 text-sm text-stone-600">
        <p>Enviamos um link de confirmação para <strong className="break-all text-ink">{email.trim()}</strong>.</p>
        <ol className="list-decimal space-y-1 pl-5">
          <li>Abra o e-mail da <strong>ORDENA</strong> (confira também o spam e as promoções).</li>
          <li>Toque em confirmar: você volta direto para o cadastro do seu estabelecimento.</li>
        </ol>
        <p>Não chegou em alguns minutos? Reenvie abaixo.</p>
        <ResendConfirmation email={email} plan={plan} startCooling />
        <button type="button" className="min-h-11 w-full rounded-control text-center font-medium text-stone-700 underline-offset-2 hover:underline" onClick={() => { setSent(false); setPassword('') }}>
          Digitei o e-mail errado
        </button>
      </div>
    </AuthLayout>
  )

  return (
    <AuthLayout title="Criar conta" footer={<>Já tem conta? <Link to="/entrar" className={footLink}>Entrar</Link></>}>
      <form onSubmit={submit} className="space-y-4">
        <Field label="Seu nome"><Input required autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="E-mail"><Input type="email" autoCapitalize="none" spellCheck={false} required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
        <PasswordField label="Senha" hint="Mínimo de 8 caracteres" required minLength={8} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        <label className="flex min-h-11 cursor-pointer items-start gap-3 py-1 text-sm text-stone-600">
          <input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-ink" checked={accept} onChange={(e) => setAccept(e.target.checked)} />
          <span>Li e aceito os <a href="/termos" target="_blank" rel="noopener" className="font-semibold text-ink underline underline-offset-2">Termos de Uso</a> e a <a href="/privacidade" target="_blank" rel="noopener" className="font-semibold text-ink underline underline-offset-2">Política de Privacidade</a> (LGPD).</span>
        </label>
        {error && <Alert>{error}</Alert>}
        {exists && (
          <p className="text-center text-sm">
            <Link to="/entrar" state={{ email: email.trim() }} className={footLink}>Entrar</Link>
            {' · '}
            <Link to="/recuperar-senha" state={{ email: email.trim() }} className={footLink}>Recuperar senha</Link>
          </p>
        )}
        <Button type="submit" loading={loading} className="min-h-11 w-full">Criar conta</Button>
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
    <AuthLayout title="Recuperar senha" footer={<>Lembrou a senha? <Link to="/entrar" state={{ email: email.trim() }} className={footLink}>Entrar</Link></>}>
      <form onSubmit={submit} className="space-y-4">
        {notice && <Warn>{notice}</Warn>}
        {!notice && !sentTo && <p className="text-sm text-stone-600">Informe o e-mail da sua conta. Enviaremos um link para você criar uma nova senha.</p>}
        <Field label="E-mail"><Input type="email" autoComplete="email" autoCapitalize="none" spellCheck={false} required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
        {sentTo && (
          <Notice>
            Se existir uma conta com <strong className="break-all">{sentTo}</strong>, você receberá um link em alguns minutos.
            Confira também o spam. O link vale por tempo limitado e só pode ser usado uma vez.
          </Notice>
        )}
        {error && <Alert>{error}</Alert>}
        <Button type="submit" loading={loading} disabled={left > 0 || loading} className="min-h-11 w-full">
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
  // ?convite=1: veio do e-mail de convite da equipe; a pessoa cria a primeira senha (mesma troca de senha do Supabase)
  const [params] = useSearchParams()
  const invited = params.get('convite') === '1'
  useEffect(() => { if (invited) clearPendingInvite() }, [invited])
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

  if (status === 'checking') return <AuthLayout title={invited ? 'Crie sua senha de acesso' : 'Nova senha'}><div className="flex justify-center py-6"><Spinner /></div></AuthLayout>
  if (status === 'invalid') return (
    <ForgotPassword notice={invited
      ? 'O link do convite expirou ou já foi usado. Informe o e-mail em que recebeu o convite para receber um link de criar senha, ou peça ao responsável da loja para adicionar você de novo.'
      : linkError ? redirectErrorMessage(linkError, 'recovery')
      : 'Para criar uma nova senha, abra o link enviado ao seu e-mail. Se ele expirou, peça outro abaixo.'} />
  )
  if (status === 'done') return (
    <AuthLayout title={invited ? 'Senha criada' : 'Senha alterada'}>
      <div className="space-y-4">
        <Notice>{invited ? 'Pronto! Nas próximas vezes, entre com o seu e-mail e esta senha.' : 'Sua senha foi alterada com sucesso. Use a nova senha nos próximos acessos.'}</Notice>
        <Button className="min-h-11 w-full" onClick={() => nav('/app', { replace: true })}>Continuar para o painel</Button>
      </div>
    </AuthLayout>
  )
  return (
    <AuthLayout title={invited ? 'Crie sua senha de acesso' : 'Crie uma nova senha'}>
      <form onSubmit={submit} className="space-y-4">
        {invited && <Box tone="info">Você foi convidado para a equipe de uma loja no ORDENA. Crie uma senha para entrar no painel agora e nas próximas vezes.</Box>}
        <PasswordField label="Nova senha" hint="Mínimo de 8 caracteres" required minLength={8} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        <PasswordField label="Repita a nova senha" required autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        {error && <Alert>{error}</Alert>}
        <Button type="submit" loading={loading} className="min-h-11 w-full">Salvar nova senha</Button>
      </form>
    </AuthLayout>
  )
}
