import { Link, Navigate } from 'react-router-dom'
import { Building2, FlaskConical, Plus } from 'lucide-react'
import { useAuth } from '@/lib/auth'
import { Badge, Spinner } from '@/components/ui'

export default function TenantPicker() {
  const { ctx, signOut } = useAuth()
  if (!ctx) return <Spinner />
  const real = ctx.memberships.filter((m) => !m.is_test)
  if (ctx.memberships.length === 1 && !ctx.platform_role) return <Navigate to={`/app/${ctx.memberships[0].slug}`} replace />
  if (ctx.memberships.length === 0 && !ctx.platform_role) return <Navigate to="/onboarding" replace />
  return (
    <div className="mx-auto max-w-2xl p-5 py-10">
      <div className="flex items-center justify-between">
        <span className="text-sm font-bold tracking-[0.25em]">ORDENA</span>
        <button onClick={signOut} className="text-sm text-stone-600 hover:underline">Sair</button>
      </div>
      <h1 className="mt-8 text-2xl font-semibold">Escolha onde trabalhar</h1>
      <ul className="mt-6 space-y-2">
        {ctx.platform_role && (
          <li><Link to="/master" className="flex items-center gap-3 rounded-xl border border-stone-900 bg-stone-900 p-4 text-white">
            <FlaskConical className="size-5" /><span className="flex-1 font-medium">Painel MASTER da plataforma</span></Link></li>
        )}
        {[...real, ...ctx.memberships.filter((m) => m.is_test)].map((m) => (
          <li key={m.tenant_id}>
            <Link to={`/app/${m.slug}`} className="flex items-center gap-3 rounded-xl border border-stone-200 bg-white p-4 hover:border-stone-400">
              <Building2 className="size-5 text-stone-500" />
              <span className="flex-1"><span className="font-medium">{m.name}</span><span className="block text-xs text-stone-500">{m.role_name}</span></span>
              {m.is_test && <Badge tone="violet">teste</Badge>}
              {m.tenant_status !== 'active' && <Badge tone="red">{m.tenant_status}</Badge>}
            </Link>
          </li>
        ))}
        <li><Link to="/onboarding" className="flex items-center gap-3 rounded-xl border border-dashed border-stone-300 p-4 text-stone-600 hover:border-stone-400">
          <Plus className="size-5" /> Cadastrar novo estabelecimento</Link></li>
      </ul>
    </div>
  )
}
