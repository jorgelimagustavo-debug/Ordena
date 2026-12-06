import { useState, type FormEvent, type ReactNode } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { supabase } from '@/lib/supabase'
import { Button, Field, Input } from '@/components/ui'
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

function translate(msg: string) {
  if (/Invalid login/i.test(msg)) return 'E-mail ou senha incorretos.'
  if (/Email not confirmed/i.test(msg)) return 'Confirme seu e-mail antes de entrar (verifique sua caixa de entrada).'
  if (/already registered/i.test(msg)) return 'Este e-mail já possui conta. Faça login.'
  if (/Password should be/i.test(msg)) return 'A senha deve ter pelo menos 8 caracteres.'
  return msg
}

export function Login() {
  const nav = useNavigate()
  const [params] = useSearchParams()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [info, setInfo] = useState('')
  const [loading, setLoading] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault(); setLoading(true); setError('')
    const { error } = await supabase.auth.signInWithPassword({ email, password })
    setLoading(false)
    if (error) return setError(translate(error.message))
    const next = params.get('next')
    nav(next && next.startsWith('/') && !next.startsWith('//') ? next : '/app')
  }
  async function forgot() {
    if (!email) return setError('Informe seu e-mail para redefinir a senha.')
    const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: `${location.origin}/redefinir-senha` })
    if (error) setError(translate(error.message)); else setInfo('Enviamos um link de redefinição para o seu e-mail.')
  }

  return (
    <AuthLayout title="Entrar" footer={<>Ainda não tem conta? <Link to="/cadastro" className="font-medium text-stone-900 underline">Criar conta</Link></>}>
      <form onSubmit={submit} className="space-y-4">
        <Field label="E-mail"><Input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
        <Field label="Senha"><Input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        {info && <p className="text-sm text-emerald-700">{info}</p>}
        <Button type="submit" loading={loading} className="w-full">Entrar</Button>
        <button type="button" onClick={forgot} className="w-full text-center text-sm text-stone-600 hover:underline">Esqueci minha senha</button>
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
  const [sent, setSent] = useState(false)
  const [loading, setLoading] = useState(false)
  const plan = params.get('plano') ?? ''

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (password.length < 8) return setError('A senha deve ter pelo menos 8 caracteres.')
    if (!accept) return setError('É necessário aceitar os termos e a política de privacidade.')
    setLoading(true); setError('')
    const { data, error } = await supabase.auth.signUp({
      email, password,
      options: { data: { full_name: name }, emailRedirectTo: `${location.origin}/onboarding${plan ? `?plano=${plan}` : ''}` },
    })
    setLoading(false)
    if (error) return setError(translate(error.message))
    if (data.session) {
      await supabase.from('profiles').upsert({ id: data.session.user.id, full_name: name })
      nav(`/onboarding${plan ? `?plano=${plan}` : ''}`)
    } else setSent(true)
  }

  if (sent) return (
    <AuthLayout title="Confirme seu e-mail">
      <p className="text-sm text-stone-600">Enviamos um link de confirmação para <strong>{email}</strong>. Depois de confirmar, você poderá cadastrar seu estabelecimento.</p>
    </AuthLayout>
  )

  return (
    <AuthLayout title="Criar conta" footer={<>Já tem conta? <Link to="/entrar" className="font-medium text-stone-900 underline">Entrar</Link></>}>
      <form onSubmit={submit} className="space-y-4">
        <Field label="Seu nome"><Input required autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="E-mail"><Input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
        <Field label="Senha" hint="Mínimo de 8 caracteres"><Input type="password" required autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
        <label className="flex items-start gap-2 text-xs text-stone-600">
          <input type="checkbox" className="mt-0.5 accent-stone-900" checked={accept} onChange={(e) => setAccept(e.target.checked)} />
          Li e aceito os termos de uso e a política de privacidade (LGPD).
        </label>
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        <Button type="submit" loading={loading} className="w-full">Criar conta</Button>
      </form>
    </AuthLayout>
  )
}

export function ResetPassword() {
  const nav = useNavigate()
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (password.length < 8) return setError('A senha deve ter pelo menos 8 caracteres.')
    const { error } = await supabase.auth.updateUser({ password })
    if (error) setError(translate(error.message)); else nav('/app')
  }
  return (
    <AuthLayout title="Nova senha">
      <form onSubmit={submit} className="space-y-4">
        <Field label="Nova senha"><Input type="password" required autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        <Button type="submit" className="w-full">Salvar</Button>
      </form>
    </AuthLayout>
  )
}
